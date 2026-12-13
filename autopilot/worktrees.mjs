import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { load, save } from './account.mjs';
import { ERROR_CODES, StudioError } from './diagnostics.mjs';
import { git, isTrustedOrigin } from './source.mjs';

function samePath(a, b) {
  if (!a || !b) return false;
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function parsePorcelainWorktrees(output) {
  const blocks = String(output || '').split(/\r?\n\r?\n/).filter(Boolean);
  const items = [];
  for (const block of blocks) {
    const entry = {
      path: null,
      head: null,
      branch: null,
      detached: false,
      bare: false,
      locked: false,
      prunable: false,
    };
    for (const rawLine of block.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('worktree ')) entry.path = line.slice(9).trim();
      else if (line.startsWith('HEAD ')) entry.head = line.slice(5).trim();
      else if (line.startsWith('branch ')) entry.branch = line.slice(7).replace(/^refs\/heads\//, '').trim();
      else if (line === 'detached') entry.detached = true;
      else if (line === 'bare') entry.bare = true;
      else if (line === 'locked' || line.startsWith('locked ')) entry.locked = true;
      else if (line === 'prunable' || line.startsWith('prunable ')) entry.prunable = true;
    }
    if (entry.path) {
      items.push(entry);
    }
  }
  return items;
}

function fastCheckWorktreeStatus(wtPath, allowDetached, detached) {
  if (!existsSync(wtPath)) {
    return { clean: false, readyForCheck: false, readyForBaseline: false, changedCount: 0 };
  }
  try {
    const raw = git(wtPath, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
    let changedCount = 0;
    if (raw) {
      const tokens = raw.split('\0');
      for (let i = 0; i < tokens.length; i++) {
        const rec = tokens[i];
        if (!rec || rec.length < 3) continue;
        changedCount++;
        if (rec[0] === 'R' || rec[0] === 'C') i++;
      }
    }
    const clean = changedCount === 0;
    let isRepx = false;
    try {
      const pkgPath = join(wtPath, 'package.json');
      if (existsSync(pkgPath) && existsSync(join(wtPath, 'package-lock.json'))) {
        isRepx = JSON.parse(readFileSync(pkgPath, 'utf8'))?.name === 'repx-ai';
      }
    } catch {
      isRepx = false;
    }
    return {
      clean,
      readyForBaseline: clean && isRepx,
      readyForCheck: clean && isRepx && (!detached || allowDetached),
      changedCount,
    };
  } catch {
    return { clean: false, readyForCheck: false, readyForBaseline: false, changedCount: 0 };
  }
}

/**
 * Verifies a linked (or primary) RepX-AI worktree against realpath, toplevel,
 * matching --git-common-dir, git worktree list --porcelain, origin, and package.json.
 */
export function verifyLinkedWorktree(primaryRepo, worktreePath, options = {}) {
  if (!primaryRepo || typeof primaryRepo !== 'string' || !existsSync(primaryRepo)) {
    throw new StudioError(ERROR_CODES.MISSING_REPO, 'Primary RepX-AI repository path does not exist.');
  }
  if (!worktreePath || typeof worktreePath !== 'string' || !existsSync(worktreePath)) {
    throw new StudioError(ERROR_CODES.MISSING_REPO, 'Target worktree path does not exist.');
  }

  const realPrimary = realpathSync(primaryRepo);
  const realWt = realpathSync(worktreePath);

  let primaryCommonDir;
  let wtToplevel;
  let wtCommonDir;
  let wtGitDir;
  let wtOrigin;
  let wtBranch;
  let wtHead;
  let porcelainList;

  try {
    primaryCommonDir = realpathSync(resolve(realPrimary, git(realPrimary, ['rev-parse', '--git-common-dir'])));
    wtToplevel = realpathSync(git(realWt, ['rev-parse', '--show-toplevel']));
    wtCommonDir = realpathSync(resolve(realWt, git(realWt, ['rev-parse', '--git-common-dir'])));
    wtGitDir = realpathSync(resolve(realWt, git(realWt, ['rev-parse', '--git-dir'])));
    wtOrigin = git(realWt, ['remote', 'get-url', 'origin']);
    wtBranch = git(realWt, ['branch', '--show-current']);
    wtHead = git(realWt, ['rev-parse', 'HEAD']);
    porcelainList = parsePorcelainWorktrees(git(realPrimary, ['worktree', 'list', '--porcelain']));
  } catch (err) {
    if (err instanceof StudioError) throw err;
    throw new StudioError(ERROR_CODES.UNTRUSTED_REPO, 'Target path is not a valid Git worktree for RepX-AI.', { cause: err });
  }

  if (!samePath(wtToplevel, realWt)) {
    throw new StudioError(ERROR_CODES.UNTRUSTED_REPO, 'Worktree path must match git rev-parse --show-toplevel.');
  }
  if (!samePath(primaryCommonDir, wtCommonDir)) {
    throw new StudioError(ERROR_CODES.UNTRUSTED_REPO, 'Worktree does not share --git-common-dir with the configured RepX-AI repository.');
  }

  const listed = porcelainList.find(w => {
    try {
      return samePath(realpathSync(w.path), realWt);
    } catch {
      return samePath(w.path, realWt);
    }
  });
  if (!listed || listed.prunable || listed.bare) {
    throw new StudioError(ERROR_CODES.UNTRUSTED_REPO, 'Worktree is not registered cleanly in git worktree list --porcelain.');
  }
  if (!isTrustedOrigin(wtOrigin)) {
    throw new StudioError(ERROR_CODES.UNTRUSTED_REPO, 'Worktree origin remote does not match muhammadmobeenuk/RepX-AI.');
  }

  let pkgName = null;
  let hasLockfile = false;
  try {
    pkgName = JSON.parse(git(realWt, ['show', `${wtHead}:package.json`]))?.name || null;
    const entries = git(realWt, ['ls-tree', '--name-only', wtHead]).split(/\r?\n/);
    hasLockfile = entries.includes('package-lock.json');
  } catch {
    pkgName = null;
  }
  if (pkgName !== 'repx-ai' || !hasLockfile) {
    throw new StudioError(ERROR_CODES.UNTRUSTED_REPO, 'Worktree HEAD must contain RepX-AI package.json and package-lock.json.');
  }

  const detached = !wtBranch;
  if (detached && !options.allowDetached) {
    throw new StudioError(
      ERROR_CODES.UNTRUSTED_REPO,
      'Detached HEAD worktrees are only allowed when allowDetached=true (report-only baseline).'
    );
  }

  return {
    valid: true,
    path: realWt,
    primaryRepo: realPrimary,
    commonDir: wtCommonDir,
    isMain: samePath(wtGitDir, wtCommonDir),
    branch: wtBranch || null,
    head: wtHead,
    detached,
    origin: wtOrigin,
  };
}

function normalizeTrustedList(config) {
  const list = Array.isArray(config?.trustedWorktrees) ? config.trustedWorktrees : [];
  const out = [];
  for (const item of list) {
    const raw = typeof item === 'string' ? item : item?.path;
    if (!raw) continue;
    let resolved = raw;
    try {
      if (existsSync(raw)) resolved = realpathSync(raw);
    } catch {
      resolved = raw;
    }
    if (!out.some(existing => samePath(existing, resolved))) {
      out.push(resolved);
    }
  }
  return out;
}

/**
 * Lists all git worktrees for config.repo (or repo string), enriching primary and trusted
 * worktrees with cleanliness status while keeping untrusted linked worktrees metadata-only
 * unless `{ includeUntrustedStatus: true }` is passed. Pass `{ fast: true }` to skip
 * `screenRepository` across all entries (e.g. lightweight polling).
 */
export function listRepoWorktrees(repoOrConfig = null, options = {}) {
  const config = typeof repoOrConfig === 'string'
    ? { repo: repoOrConfig, trustedWorktrees: [] }
    : (repoOrConfig || load('config.json') || {});

  if (!config?.repo || !existsSync(config.repo)) {
    return { repo: config?.repo || null, worktrees: [], trustedWorktrees: normalizeTrustedList(config), error: 'Primary repository not configured or missing.' };
  }

  const realPrimary = realpathSync(config.repo);
  const trusted = normalizeTrustedList(config);
  let rawList;
  try {
    rawList = parsePorcelainWorktrees(git(realPrimary, ['worktree', 'list', '--porcelain']));
  } catch (err) {
    return { repo: realPrimary, worktrees: [], trustedWorktrees: trusted, error: err.message };
  }

  const fast = options.fast === true;
  const includeUntrustedStatus = options.includeUntrustedStatus === true;

  const worktrees = rawList.map((entry, idx) => {
    let realEntry = entry.path;
    try {
      if (existsSync(entry.path)) realEntry = realpathSync(entry.path);
    } catch {
      realEntry = entry.path;
    }
    const isPrimary = idx === 0 || samePath(realEntry, realPrimary);
    const isTrusted = isPrimary || trusted.some(t => samePath(t, realEntry));
    const configuredItem = (Array.isArray(config.trustedWorktrees) ? config.trustedWorktrees : [])
      .find(x => typeof x === 'object' && samePath(x?.path, realEntry));
    const allowDetached = Boolean(configuredItem?.allowDetached || entry.detached);
    const shouldScreen = !fast && (isPrimary || isTrusted || includeUntrustedStatus);

    if (!shouldScreen) {
      return {
        path: realEntry,
        branch: entry.branch,
        head: entry.head,
        detached: entry.detached,
        isPrimary,
        trusted: isTrusted,
        allowDetached: Boolean(configuredItem?.allowDetached),
        locked: entry.locked,
        prunable: entry.prunable,
        clean: null,
        readyForCheck: false,
        readyForBaseline: false,
        changedCount: null,
      };
    }

    const screen = fastCheckWorktreeStatus(realEntry, allowDetached, entry.detached);
    return {
      path: realEntry,
      branch: entry.branch,
      head: entry.head,
      detached: entry.detached,
      isPrimary,
      trusted: isTrusted,
      allowDetached: Boolean(configuredItem?.allowDetached),
      locked: entry.locked,
      prunable: entry.prunable,
      clean: screen.clean,
      readyForCheck: screen.readyForCheck,
      readyForBaseline: screen.readyForBaseline,
      changedCount: screen.changedCount,
    };
  });

  return { repo: realPrimary, worktrees, trustedWorktrees: trusted };
}

/**
 * Resolves the target repository path (primary config.repo or a trusted linked worktree).
 */
export function resolveTargetRepo(config, targetPath = null, options = {}) {
  if (!config?.repo || !existsSync(config.repo)) {
    throw new StudioError(ERROR_CODES.MISSING_REPO, 'Configured RepX-AI repository does not exist.');
  }
  const realPrimary = realpathSync(config.repo);
  if (!targetPath) {
    return {
      repo: realPrimary,
      isWorktree: false,
      allowDetached: Boolean(options.allowDetached),
    };
  }
  if (!existsSync(targetPath)) {
    throw new StudioError(ERROR_CODES.MISSING_REPO, 'Target worktree path does not exist.');
  }
  const realTarget = realpathSync(targetPath);
  if (samePath(realTarget, realPrimary)) {
    return {
      repo: realPrimary,
      isWorktree: false,
      allowDetached: Boolean(options.allowDetached),
    };
  }

  const trustedEntries = Array.isArray(config.trustedWorktrees) ? config.trustedWorktrees : [];
  const matched = trustedEntries.find(item => {
    const p = typeof item === 'string' ? item : item?.path;
    if (!p) return false;
    try {
      return samePath(existsSync(p) ? realpathSync(p) : p, realTarget);
    } catch {
      return samePath(p, realTarget);
    }
  });

  if (options.requireTrusted !== false && !matched) {
    throw new StudioError(
      ERROR_CODES.UNTRUSTED_REPO,
      'Worktree is not in trustedWorktrees. Add it explicitly before running verification.'
    );
  }

  const allowDetached = Boolean(
    options.allowDetached ||
    (typeof matched === 'object' && matched?.allowDetached)
  );
  const verified = verifyLinkedWorktree(realPrimary, realTarget, { allowDetached });
  return {
    repo: verified.path,
    isWorktree: true,
    allowDetached,
    worktree: verified,
  };
}

/**
 * Adds a linked RepX-AI worktree to config.trustedWorktrees after strict verification.
 * Accepts either (configObj, worktreePath, options) or (worktreePath, options) using persisted config.json.
 */
export function addTrustedWorktree(configOrPath, pathOrOptions = {}, maybeOptions = {}) {
  const directConfig = typeof configOrPath === 'object' && configOrPath !== null;
  const config = directConfig ? { ...configOrPath } : load('config.json');
  const worktreePath = directConfig ? pathOrOptions : configOrPath;
  const options = directConfig ? maybeOptions : (pathOrOptions || {});

  if (!config?.repo) {
    throw new StudioError(ERROR_CODES.MISSING_REPO, 'Configure primary RepX-AI repository first (setup).');
  }
  const allowDetached = options.allowDetached ?? true;
  const verified = verifyLinkedWorktree(config.repo, worktreePath, { allowDetached });
  const existing = Array.isArray(config.trustedWorktrees) ? [...config.trustedWorktrees] : [];
  const idx = existing.findIndex(item => samePath(typeof item === 'string' ? item : item?.path, verified.path));
  const record = options.allowDetached
    ? { path: verified.path, allowDetached: true, addedAt: new Date().toISOString() }
    : verified.path;
  if (idx >= 0) existing[idx] = record;
  else existing.push(record);
  config.trustedWorktrees = existing;

  if (!directConfig) save('config.json', config);
  return {
    added: verified.path,
    worktree: verified,
    trustedWorktrees: normalizeTrustedList(config),
    config,
  };
}

/**
 * Removes a worktree path from config.trustedWorktrees (never removes primary repo).
 * Accepts either (configObj, worktreePath) or (worktreePath) using persisted config.json.
 */
export function removeTrustedWorktree(configOrPath, maybePath = null) {
  const directConfig = typeof configOrPath === 'object' && configOrPath !== null;
  const config = directConfig ? { ...configOrPath } : load('config.json');
  const worktreePath = directConfig ? maybePath : configOrPath;

  if (!config?.repo) {
    throw new StudioError(ERROR_CODES.MISSING_REPO, 'Configure primary RepX-AI repository first.');
  }
  const realTarget = existsSync(worktreePath) ? realpathSync(worktreePath) : resolve(worktreePath);
  if (existsSync(config.repo) && samePath(realpathSync(config.repo), realTarget)) {
    throw new StudioError(ERROR_CODES.UNTRUSTED_REPO, 'Cannot remove the primary RepX-AI repository from trusted roots.');
  }
  const before = Array.isArray(config.trustedWorktrees) ? config.trustedWorktrees : [];
  const next = before.filter(item => {
    const p = typeof item === 'string' ? item : item?.path;
    if (!p) return false;
    try {
      return !samePath(existsSync(p) ? realpathSync(p) : p, realTarget);
    } catch {
      return !samePath(p, realTarget);
    }
  });
  const removed = next.length !== before.length;
  config.trustedWorktrees = next;
  if (!directConfig) save('config.json', config);
  return {
    removed,
    path: realTarget,
    trustedWorktrees: normalizeTrustedList(config),
    config,
  };
}
