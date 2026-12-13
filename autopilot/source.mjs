import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { openArchive } from './archive-reader.mjs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { planJob } from '../colab/cloud.mjs';
import { Blocked, ERROR_CODES, StudioError } from './diagnostics.mjs';

export { Blocked };

export function requireOk(ok, message, code) {
  if (!ok) {
    if (code) throw new StudioError(code, message);
    throw new Blocked(message);
  }
}

export const remote = 'muhammadmobeenuk/RepX-AI';
const trusted = /^(https:\/\/github\.com\/|git@github\.com:)muhammadmobeenuk\/RepX-AI(\.git)?$/i;
const sensitive = /(^|\/)(\.env(\..*)?|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials\.json|client_secret[^/]*\.json|application_default_credentials\.json|repx\.db|\.ssh|secrets)(\/|$)|\.(pem|pfx|key|jks|keystore|p12|sqlite3?|db|dump|bak)$/i;
const safeEnvExample = /(^|\/)\.env\.(example|sample|template)$/i;

function samePath(a, b) {
  if (!a || !b) return false;
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

export function isTrustedOrigin(url) {
  return typeof url === 'string' && trusted.test(url.trim());
}

export function git(repo, args, extra = {}) {
  if (!repo || !existsSync(repo)) {
    throw new StudioError(ERROR_CODES.MISSING_REPO, 'Repository directory does not exist.');
  }
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' };
  for (const key of Object.keys(env)) {
    if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$/i.test(key)) {
      delete env[key];
    }
  }
  return execFileSync('git', args, {
    cwd: repo,
    env: { ...env, ...extra },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 120000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}

export function identify(repo, options = {}) {
  if (!repo || typeof repo !== 'string' || !existsSync(repo)) {
    throw new StudioError(ERROR_CODES.MISSING_REPO, 'RepX AI repository directory does not exist.');
  }
  const g = (...a) => git(repo, a);
  let toplevel;
  let origin;
  try {
    toplevel = g('rev-parse', '--show-toplevel');
    origin = g('remote', 'get-url', 'origin');
  } catch (err) {
    throw new StudioError(ERROR_CODES.MISSING_REPO, 'Select a valid Git checkout of RepX AI.', { cause: err });
  }
  requireOk(
    samePath(realpathSync(toplevel), realpathSync(repo)) && isTrustedOrigin(origin),
    'Select the RepX AI repository root.',
    ERROR_CODES.UNTRUSTED_REPO
  );
  const branch = g('branch', '--show-current');
  const head = g('rev-parse', 'HEAD');
  const status = g('status', '--porcelain=v1', '-z', '--untracked-files=all');
  const detached = !branch;
  if (options.requireBranch && detached) {
    throw new StudioError(
      ERROR_CODES.UNTRUSTED_REPO,
      'Detached HEAD is only allowed for report-only baseline worktrees (allowDetached=true).'
    );
  }
  const commonDir = realpathSync(resolve(repo, g('rev-parse', '--git-common-dir')));
  const gitDir = realpathSync(resolve(repo, g('rev-parse', '--git-dir')));
  return { branch, head, status, detached, origin, commonDir, gitDir };
}

export function snapshot(repo, options = {}) {
  const { branch, head, status, detached } = identify(repo);
  if (detached && !options.allowDetached) {
    throw new StudioError(
      ERROR_CODES.UNTRUSTED_REPO,
      'Detached HEAD is only permitted for report-only baseline worktrees (allowDetached=true).'
    );
  }
  requireOk(
    !status,
    'Commit all intended files and resolve untracked changes before verification.',
    ERROR_CODES.DIRTY_TREE
  );
  const g = (...a) => git(repo, a);
  const entries = g('ls-tree', '-rz', head).split('\0').filter(Boolean);
  for (const row of entries) {
    const name = row.slice(row.indexOf('\t') + 1);
    requireOk(
      /^100(644|755) blob /.test(row) && !(sensitive.test(name) && !safeEnvExample.test(name)),
      'Blocked sensitive filename, link or submodule. Review the export.',
      ERROR_CODES.UNTRUSTED_REPO
    );
  }
  let pkg;
  try {
    pkg = JSON.parse(g('show', head + ':package.json'));
  } catch {
    pkg = null;
  }
  requireOk(
    pkg?.name === 'repx-ai' && entries.some(x => x.endsWith('\tpackage-lock.json')),
    'Expected RepX AI with npm lockfile.',
    ERROR_CODES.UNTRUSTED_REPO
  );
  const label = branch || 'DETACHED';
  return { head, branch, sha: head, dirty: false, detached, key: [label, head].join(':') };
}

function parsePorcelainStatus(rawZ) {
  if (!rawZ) return { changedFiles: [], untrackedFiles: [] };
  const tokens = rawZ.split('\0');
  const changedFiles = [];
  const untrackedFiles = [];
  for (let i = 0; i < tokens.length; i++) {
    const rec = tokens[i];
    if (!rec || rec.length < 3) continue;
    const code = rec.slice(0, 2);
    const path = rec.slice(3);
    if (code === '??') {
      untrackedFiles.push(path);
    } else {
      changedFiles.push({
        code,
        path,
        staged: code[0] !== ' ' && code[0] !== '?',
        unstaged: code[1] !== ' ' && code[1] !== '?',
      });
    }
    if (code[0] === 'R' || code[0] === 'C') i++;
  }
  return { changedFiles, untrackedFiles };
}

/**
 * Non-destructive repository screening for UI, doctor, and pre-flight inspections.
 */
export function screenRepository(repo, options = {}) {
  const issues = [];
  if (!repo || typeof repo !== 'string' || !existsSync(repo)) {
    return {
      repo: repo || null,
      exists: false,
      isGitRepo: false,
      originTrusted: false,
      clean: false,
      readyForCheck: false,
      readyForBaseline: false,
      issues: [{ code: ERROR_CODES.MISSING_REPO, severity: 'error', message: 'Repository path does not exist.' }],
    };
  }

  let realPath;
  try {
    realPath = realpathSync(repo);
  } catch {
    realPath = repo;
  }

  const g = (...a) => git(realPath, a);
  let toplevel;
  let originUrl = null;
  let branch = '';
  let head = '';
  let statusRaw = '';
  let commonDir = null;
  let gitDir = null;
  try {
    toplevel = realpathSync(g('rev-parse', '--show-toplevel'));
    originUrl = g('remote', 'get-url', 'origin');
    branch = g('branch', '--show-current');
    head = g('rev-parse', 'HEAD');
    statusRaw = g('status', '--porcelain=v1', '-z', '--untracked-files=all');
    commonDir = realpathSync(resolve(realPath, g('rev-parse', '--git-common-dir')));
    gitDir = realpathSync(resolve(realPath, g('rev-parse', '--git-dir')));
  } catch (err) {
    return {
      repo: realPath,
      exists: true,
      isGitRepo: false,
      originTrusted: false,
      clean: false,
      readyForCheck: false,
      readyForBaseline: false,
      issues: [{ code: ERROR_CODES.MISSING_REPO, severity: 'error', message: err.message || 'Not a valid Git repository.' }],
    };
  }

  const toplevelMatch = samePath(toplevel, realPath);
  if (!toplevelMatch) {
    issues.push({ code: ERROR_CODES.UNTRUSTED_REPO, severity: 'error', message: 'Path is not the repository or worktree root.' });
  }
  const originTrusted = isTrustedOrigin(originUrl);
  if (!originTrusted) {
    issues.push({ code: ERROR_CODES.UNTRUSTED_REPO, severity: 'error', message: 'Origin remote does not match RepX-AI.' });
  }

  const detached = !branch;
  const isLinkedWorktree = commonDir !== gitDir;
  const { changedFiles, untrackedFiles } = parsePorcelainStatus(statusRaw);
  const clean = changedFiles.length === 0 && untrackedFiles.length === 0;
  if (!clean) {
    issues.push({
      code: ERROR_CODES.DIRTY_TREE,
      severity: 'error',
      message: `${changedFiles.length} modified and ${untrackedFiles.length} untracked file(s) present.`,
    });
  }

  const sensitiveFiles = [];
  const unsafeEntries = [];
  let hasLockfile = false;
  let packageName = null;
  let estimatedTrackedBytes = 0;

  try {
    const entries = g('ls-tree', '-rz', '-l', head).split('\0').filter(Boolean);
    for (const row of entries) {
      const tab = row.indexOf('\t');
      const meta = row.slice(0, tab).trim().split(/\s+/);
      const name = row.slice(tab + 1);
      const mode = meta[0];
      const type = meta[1];
      const size = Number(meta[3]);
      if (Number.isFinite(size) && size > 0) estimatedTrackedBytes += size;
      if (name === 'package-lock.json') hasLockfile = true;
      if (!/^100(644|755)$/.test(mode) || type !== 'blob') {
        unsafeEntries.push(name);
      } else if (sensitive.test(name) && !safeEnvExample.test(name)) {
        sensitiveFiles.push(name);
      }
    }
    packageName = JSON.parse(g('show', head + ':package.json'))?.name || null;
  } catch {
    issues.push({ code: ERROR_CODES.UNTRUSTED_REPO, severity: 'error', message: 'Failed to inspect HEAD tree or package.json.' });
  }

  const isRepxAi = packageName === 'repx-ai';
  if (!isRepxAi || !hasLockfile) {
    issues.push({ code: ERROR_CODES.UNTRUSTED_REPO, severity: 'error', message: 'Expected package.json name "repx-ai" and package-lock.json.' });
  }
  if (sensitiveFiles.length || unsafeEntries.length) {
    issues.push({
      code: ERROR_CODES.UNTRUSTED_REPO,
      severity: 'error',
      message: 'Blocked sensitive filenames, symlinks, or submodules in HEAD.',
    });
  }
  if (detached && !options.allowDetached) {
    issues.push({
      code: ERROR_CODES.UNTRUSTED_REPO,
      severity: 'warning',
      message: 'Detached HEAD is restricted to report-only baseline worktrees.',
    });
  }

  const coreOk = toplevelMatch && originTrusted && isRepxAi && hasLockfile && clean && !sensitiveFiles.length && !unsafeEntries.length;
  return {
    repo: realPath,
    exists: true,
    isGitRepo: true,
    toplevelMatch,
    originUrl,
    originTrusted,
    branch: branch || null,
    head,
    detached,
    isLinkedWorktree,
    commonDir,
    clean,
    changedFiles,
    untrackedFiles,
    packageName,
    isRepxAi,
    hasLockfile,
    sensitiveFiles,
    unsafeEntries,
    estimatedTrackedBytes,
    estimatedArchiveBytes: Math.round(estimatedTrackedBytes * 0.45),
    readyForCheck: coreOk && (!detached || !!options.allowDetached),
    readyForBaseline: coreOk,
    issues,
  };
}

export function quickChanges(repo,sha) {
  requireOk(/^[a-f0-9]{40}$/.test(sha),'Quick requires a commit.');
  let base;
  try {base=git(repo,['merge-base','refs/remotes/origin/expert',sha])}catch{}
  if(!base||base===sha){
    try {base=git(repo,['rev-parse','--verify',sha+'^'])}catch{throw new Blocked('Quick needs a comparison commit. Use Full.')}
  }
  const paths=git(repo,['diff','--no-renames','--name-only','-z',base,sha,'--']).split('\0').filter(Boolean);
  requireOk(paths.length>0&&paths.length<=120&&Buffer.byteLength(JSON.stringify(paths))<=24000&&paths.every(p=>!/[\u0000-\u001f\ufffd]/.test(p)),
    'Quick needs 1–120 ordinary changed paths. Use Full for this checkout.');
  return {base,paths};
}

export function computeChangedFiles(repo, baseRef) {
  if (!baseRef || typeof baseRef !== 'string') return [];
  try {
    git(repo, ['rev-parse', '--verify', baseRef]);
    const out = git(repo, ['diff', '--name-only', `${baseRef}...HEAD`]);
    return out ? out.split(/\r?\n/).map(s => s.trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function pack(repo, s, c, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'repx-export-'));
  let reader, handedOff=false;
  const dispose = () => {
    reader?.close();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    const zip = join(dir, 'source.zip');
    git(repo, ['archive', '--format=zip', options.stream ? '-6' : '-1', '-o', zip, s.sha]);
    requireOk(statSync(zip).size <= 512 * 1024 ** 2, 'Archive exceeds 512 MiB.', ERROR_CODES.UPLOAD_FAILED);
    const bytes = options.stream ? (reader=openArchive(zip)) : readFileSync(zip);
    const receipt = {
      schema: 1,
      repository: remote,
      commit: s.sha,
      digest: reader ? reader.digest() : createHash('sha256').update(bytes).digest('hex'),
    };
    const minutes = options.minutes ?? 9;
    const planOptions = {
      target: options.target || 'build',
      minutes,
      rate: c.rate,
      units: c.units,
      ...(options.maxMinutes !== undefined ? { maxMinutes: options.maxMinutes } : {}),
    };
    const plan = planJob(receipt, planOptions, 0);
    handedOff=Boolean(reader);
    return { bytes, receipt, plan, ...(reader ? {dispose} : {}) };
  } finally {
    if (!handedOff) dispose();
  }
}

export function actionsOff() {
  const value = execFileSync('gh', ['api', 'repos/' + remote + '/actions/permissions', '--hostname', 'github.com'], {
    encoding: 'utf8',
    timeout: 20000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(value).enabled === false;
}

export function pushChecked(repo, s, complete, policy, disabled = actionsOff, run = git) {
  requireOk(
    complete === true && !s.dirty && !s.detached && s.head === s.sha && /^[a-f0-9]{40}$/.test(s.sha),
    'Only a fully tested clean commit can be pushed.'
  );
  requireOk(policy === 'feature', 'Automatic push is off.');
  const dest = s.branch;
  requireOk(
    /^(feat|feature|fix|bugfix|chore|docs|test|refactor|perf|hotfix|studio)\/[A-Za-z0-9._/-]+$/.test(dest),
    'Push blocked on protected, detached or unapproved branch.'
  );
  requireOk(trusted.test(run(repo, ['remote', 'get-url', '--push', '--all', 'origin'])), 'Unexpected push destination.');
  requireOk(disabled() === true, 'GitHub Actions must be disabled for automatic push.');
  requireOk(snapshot(repo).key === s.key, 'Checkout changed. Recheck before push.');
  run(repo, ['-c', 'push.followTags=false', 'push', '--recurse-submodules=no', 'origin', s.head + ':refs/heads/' + dest]);
  return dest;
}
