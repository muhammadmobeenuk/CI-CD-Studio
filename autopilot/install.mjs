import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, resolve, dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import {
  mkdirSync,
  existsSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
  rmdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { verifyRelease } from '../tools/verify-release.mjs';
import { RELEASE_VERSION } from '../release-info.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const CORE_BACKUP_FILES = ['release-info.mjs', 'local/server.mjs', 'autopilot/cli.mjs', 'autopilot/install.mjs'];
const BACKUP_RE = /^backup-.+-(\d{8}T\d{9}Z)(?:-(\d+))?$/;

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

const manifestFiles = base => [
  ...JSON.parse(readFileSync(join(base, 'RELEASE-MANIFEST.json'), 'utf8')).files.map(f => f.path),
  'RELEASE-MANIFEST.json',
];

function copyManifestFiles(source, destination) {
  const manifestRaw = readFileSync(join(source, 'RELEASE-MANIFEST.json'), 'utf8');
  const manifest = JSON.parse(manifestRaw);
  for (const entry of manifest.files) {
    const destPath = join(destination, entry.path);
    mkdirSync(dirname(destPath), { recursive: true });
    const bytes = readFileSync(join(source, entry.path));
    if (bytes.length !== entry.bytes || sha256(bytes) !== entry.sha256) {
      throw Error(`Manifest verification mismatch while staging ${entry.path}`);
    }
    writeFileSync(destPath, bytes);
  }
  writeFileSync(join(destination, 'RELEASE-MANIFEST.json'), manifestRaw, 'utf8');
}

function safeChdirOutside(target, fallbackDir) {
  try {
    const cwd = resolve(process.cwd()).toLowerCase();
    const t = resolve(target).toLowerCase();
    if (cwd === t || cwd.startsWith(t + '\\') || cwd.startsWith(t + '/')) {
      mkdirSync(fallbackDir, { recursive: true });
      process.chdir(fallbackDir);
    }
  } catch {
    // Best-effort cwd release before directory rename/removal.
  }
}

function parseReleaseVersionFile(dir) {
  const raw = readFileSync(join(dir, 'release-info.mjs'), 'utf8');
  const match = raw.match(/RELEASE_VERSION\s*=\s*['"]([A-Za-z0-9][A-Za-z0-9._-]{0,63})['"]/);
  if (!match) throw Error('Missing or invalid release-info.mjs version');
  return match[1];
}

export function parseInstallArgs(argv = process.argv.slice(2)) {
  const modes = [];
  let yes = false;
  let startup = null;
  for (const arg of argv) {
    if (arg === '--yes' || arg === '-y') yes = true;
    else if (arg === '--upgrade') modes.push('upgrade');
    else if (arg === '--rollback') modes.push('rollback');
    else if (arg === 'remove') modes.push('remove');
    else if (arg === '--startup') {
      if (startup === 'off') throw Error('Cannot specify both --startup and --no-startup.');
      startup = 'on';
    } else if (arg === '--no-startup') {
      if (startup === 'on') throw Error('Cannot specify both --startup and --no-startup.');
      startup = 'off';
    } else {
      throw Error(`Unknown installer option: ${arg}. Usage: node autopilot/install.mjs [--upgrade|--rollback|remove] [--yes] [--startup|--no-startup]`);
    }
  }
  if (modes.length > 1) {
    throw Error('Choose only one mode: install, --upgrade, --rollback, or remove.');
  }
  const mode = modes[0] || 'install';
  if (mode === 'remove' && startup === 'on') {
    throw Error('Cannot use --startup with remove.');
  }
  return { mode, yes, startup };
}

export function resolveInstallPaths(env = process.env, overrides = {}) {
  const localAppData = env.LOCALAPPDATA;
  if (!overrides.target && !localAppData) throw Error('LOCALAPPDATA is not defined.');
  const target = resolve(overrides.target || join(localAppData, 'Programs', 'RepX Studio Cloud'));
  const automationHome = resolve(overrides.automationHome || join(localAppData || dirname(target), 'RepX-Studio-Automation'));
  return {
    target,
    automationHome,
    backupsDir: join(automationHome, 'backups'),
    pidFile: join(automationHome, 'dashboard.pid'),
    runningLock: join(automationHome, 'running'),
  };
}

export async function installFiles(source, target) {
  await verifyRelease(source);
  if (existsSync(target)) throw Error('Studio is installed. Uninstall the old application from Settings or run --upgrade.');
  mkdirSync(dirname(target), { recursive: true });
  const temp = mkdtempSync(join(dirname(target), 'Studio-setup-'));
  try {
    copyManifestFiles(source, temp);
    await verifyRelease(temp);
    renameSync(temp, target);
  } finally {
    if (existsSync(temp)) rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
}

export function removeFiles(target) {
  // Caller verifies manifest and install location before removing only installed files.
  const names = manifestFiles(target);
  const dirs = new Set();
  for (const name of names) {
    const p = join(target, name);
    if (existsSync(p)) unlinkSync(p);
    for (let d = dirname(p); d !== target && d !== dirname(d); d = dirname(d)) dirs.add(d);
  }
  for (const d of [...dirs, target].sort((a, b) => b.length - a.length)) {
    try {
      rmdirSync(d);
    } catch {}
  }
}

export async function verifyBackupIntegrity(directory) {
  const base = await realpath(directory);
  const expectedVersion = parseReleaseVersionFile(base);
  const manifestPath = join(base, 'RELEASE-MANIFEST.json');
  const info = await lstat(manifestPath);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 2 * 1024 * 1024) {
    throw Error('Invalid backup manifest file');
  }
  const m = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (m.version !== expectedVersion || !Array.isArray(m.files) || !m.files.length || m.files.length > 1000) {
    throw Error('Invalid backup manifest');
  }
  const seen = new Set();
  const exact = new Set();
  const directories = new Set();
  for (const entry of m.files) {
    const name = entry?.path;
    if (
      typeof name !== 'string' ||
      !name.split('/').every(x => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(x)) ||
      name === 'RELEASE-MANIFEST.json' ||
      seen.has(name.toLowerCase()) ||
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes < 0 ||
      entry.bytes > 16 * 1024 * 1024 ||
      !/^[a-f0-9]{64}$/.test(entry.sha256 ?? '')
    ) {
      throw Error('Invalid or duplicate backup manifest entry');
    }
    seen.add(name.toLowerCase());
    exact.add(name);
    let target = base;
    const parts = name.split('/');
    for (let i = 1; i < parts.length; i++) directories.add(parts.slice(0, i).join('/'));
    for (let i = 0; i < parts.length; i++) {
      target = join(target, parts[i]);
      const st = await lstat(target);
      if (st.isSymbolicLink() || (i < parts.length - 1 ? !st.isDirectory() : !st.isFile())) {
        throw Error(`Redirected or invalid backup path: ${name}`);
      }
    }
    const st = await lstat(target);
    if (st.size !== entry.bytes || sha256(await readFile(target)) !== entry.sha256) {
      throw Error(`Backup integrity mismatch: ${name}`);
    }
  }
  for (const req of CORE_BACKUP_FILES) {
    if (!seen.has(req.toLowerCase())) throw Error(`Required backup file absent: ${req}`);
  }
  async function walk(dir, prefix = '') {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const name = prefix + item.name;
      if (name === 'RELEASE-MANIFEST.json') continue;
      if (item.isSymbolicLink()) throw Error(`Unexpected backup link: ${name}`);
      if (item.isDirectory()) {
        if (!directories.has(name)) throw Error(`Unexpected backup directory: ${name}`);
        await walk(join(dir, item.name), name + '/');
      } else if (!item.isFile() || !exact.has(name)) {
        throw Error(`Unexpected backup file: ${name}`);
      }
    }
  }
  await walk(base);
  if (m.version === RELEASE_VERSION) {
    await verifyRelease(base);
  }
  return { version: m.version, files: m.files.length };
}

export function createShellRunner(scriptPath = join(root, 'autopilot', 'shell.ps1')) {
  const psExe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const scriptSource = readFileSync(scriptPath, 'utf8');
  return (action, extra = {}) => {
    const env = {
      ...process.env,
      STUDIO_ACTION: action,
      STUDIO_TARGET: extra.target || '',
      STUDIO_VERSION: extra.version || RELEASE_VERSION,
      STUDIO_PREV_VERSION: extra.prevVersion || '',
      STUDIO_NODE: extra.node || process.execPath,
      STUDIO_STARTUP: extra.startup || '',
      STUDIO_PORT: extra.port ? String(extra.port) : '',
      STUDIO_PID: extra.pid ? String(extra.pid) : '',
      STUDIO_APP_DIR: extra.appDir || '',
      STUDIO_HTTP_VERIFIED: extra.httpVerified ? '1' : '0',
    };
    return execFileSync(psExe, ['-NoProfile', '-STA', '-Command', scriptSource], {
      encoding: 'utf8',
      windowsHide: true,
      env,
    }).trim();
  };
}

function readDashboardPid(pidFile) {
  if (!existsSync(pidFile)) return null;
  try {
    const raw = readFileSync(pidFile, 'utf8').trim();
    if (!raw) return null;
    if (/^\d+$/.test(raw)) return { pid: Number(raw), port: 8795, startedAt: '', appDir: '' };
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object') return null;
    const pid = Number.isSafeInteger(obj.pid) && obj.pid > 0 ? obj.pid : 0;
    const port = Number.isSafeInteger(obj.port) && obj.port > 0 && obj.port <= 65535 ? obj.port : 8795;
    return {
      pid,
      port,
      startedAt: typeof obj.startedAt === 'string' ? obj.startedAt : '',
      appDir: typeof obj.appDir === 'string' ? obj.appDir : '',
    };
  } catch {
    return null;
  }
}

export async function stopLocalDashboard({
  target,
  pidFile,
  defaultPort = 8795,
  fetchImpl = fetch,
  shellRunner,
} = {}) {
  const pidInfo = pidFile ? readDashboardPid(pidFile) : null;
  const port = pidInfo?.port || defaultPort;
  let httpVerified = false;
  let managedDashboard = false;
  try {
    const res = await fetchImpl(`http://127.0.0.1:${port}/api/package`, {
      headers: { 'X-RepX-Monitor': '1' },
      signal: AbortSignal.timeout(1500),
    });
    if (res.ok) {
      const pkg = await res.json();
      managedDashboard = typeof pkg?.instance === 'string' && /^[a-f0-9-]{36}$/.test(pkg.instance);
      httpVerified =
        typeof pkg?.version === 'string' &&
        /^[a-f0-9]{64}$/.test(pkg?.digest ?? '') &&
        Number.isSafeInteger(pkg?.expectedTests);
    }
  } catch {
    // Server may already be offline.
  }

  if (managedDashboard) throw Error('Stop the supervised dashboard using its current lifecycle manager before installation, upgrade or rollback.');
  const out = shellRunner('stopServer', {
    target,
    port,
    pid: pidInfo?.pid || '',
    appDir: pidInfo?.appDir || '',
    httpVerified,
  });
  const stoppedMatch = out.match(/STOPPED PID=(\d+)/);
  const stoppedPid = stoppedMatch ? Number(stoppedMatch[1]) : null;
  if (pidFile && existsSync(pidFile)) {
    const latest = readDashboardPid(pidFile);
    if (stoppedPid && (!latest || latest.pid === stoppedPid)) {
      rmSync(pidFile, { force: true });
    } else if (out.includes('NOT_RUNNING') && pidInfo?.pid && latest?.pid === pidInfo.pid) {
      rmSync(pidFile, { force: true });
    }
  }
  return { stopped: !!stoppedPid, pid: stoppedPid, port };
}

export async function createVerifiedBackup(target, backupsDir, { timestamp } = {}) {
  const info = await verifyBackupIntegrity(target);
  mkdirSync(backupsDir, { recursive: true });
  const ts = timestamp || new Date().toISOString().replace(/[-:.]/g, '');
  const safeVersion = info.version.replace(/[^A-Za-z0-9._-]/g, '_');
  let backupDir = join(backupsDir, `backup-${safeVersion}-${ts}`);
  let n = 2;
  while (existsSync(backupDir)) {
    backupDir = join(backupsDir, `backup-${safeVersion}-${ts}-${n++}`);
  }
  const temp = mkdtempSync(join(backupsDir, '.backup-tmp-'));
  try {
    copyManifestFiles(target, temp);
    const verified = await verifyBackupIntegrity(temp);
    renameSync(temp, backupDir);
    return { backupDir, version: verified.version, files: verified.files };
  } finally {
    if (existsSync(temp)) rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
}

function backupSortKey(name, fullPath) {
  const m = name.match(BACKUP_RE);
  if (m) {
    return `${m[1]}-${String(Number(m[2] || 1)).padStart(6, '0')}`;
  }
  try {
    const st = statSync(fullPath);
    return `${Math.trunc(st.mtimeMs).toString().padStart(16, '0')}-${name}`;
  } catch {
    return `0000000000000000-${name}`;
  }
}

export async function findLatestVerifiedBackup(backupsDir) {
  if (!existsSync(backupsDir)) return null;
  const entries = readdirSync(backupsDir, { withFileTypes: true }).filter(
    e => e.isDirectory() && !e.isSymbolicLink() && e.name.startsWith('backup-')
  );
  entries.sort((a, b) => {
    const ka = backupSortKey(a.name, join(backupsDir, a.name));
    const kb = backupSortKey(b.name, join(backupsDir, b.name));
    return kb.localeCompare(ka);
  });
  for (const entry of entries) {
    const full = join(backupsDir, entry.name);
    try {
      const info = await verifyBackupIntegrity(full);
      return { backupDir: full, version: info.version, files: info.files };
    } catch {
      // Skip incomplete or corrupted backup directory.
    }
  }
  return null;
}

export async function upgradeInstall({
  sourceRoot = root,
  target,
  automationHome,
  backupsDir,
  pidFile,
  runningLock,
  yes = false,
  startup = null,
  shellRunner,
  stopServer,
  confirm,
  verifySource = verifyRelease,
  verifyTarget = verifyRelease,
} = {}) {
  await verifySource(sourceRoot);
  if (!existsSync(target)) {
    throw Error('Studio is not installed. Run install without --upgrade first.');
  }
  if (resolve(sourceRoot) === resolve(target)) {
    throw Error('Run --upgrade from the extracted new release folder, not the installed directory.');
  }
  if (runningLock && existsSync(runningLock)) {
    throw Error('Wait for the active Studio verification job to finish before upgrading.');
  }
  const prevInfo = await verifyBackupIntegrity(target);
  if (!yes) {
    const answer = await confirm('confirmUpgrade', {
      target,
      prevVersion: prevInfo.version,
      version: RELEASE_VERSION,
    });
    if (answer !== 'Yes') return { ok: false, cancelled: true, action: 'upgrade' };
  }

  await stopServer({ target, pidFile, shellRunner });
  const backup = await createVerifiedBackup(target, backupsDir);

  mkdirSync(dirname(target), { recursive: true });
  const tempNew = mkdtempSync(join(dirname(target), 'Studio-upgrade-'));
  let prevHold = null;
  try {
    copyManifestFiles(sourceRoot, tempNew);
    await verifyTarget(tempNew);

    safeChdirOutside(target, automationHome);
    prevHold = join(dirname(target), 'Studio-prev-' + randomUUID());
    renameSync(target, prevHold);
    try {
      renameSync(tempNew, target);
      await shellRunner('upgrade', {
        target,
        version: RELEASE_VERSION,
        startup: startup || 'preserve',
      });
      await verifyTarget(target);
    } catch (err) {
      if (existsSync(target)) rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
      if (existsSync(prevHold)) renameSync(prevHold, target);
      try {
        await shellRunner('upgrade', {
          target,
          version: prevInfo.version,
          startup: 'preserve',
        });
      } catch {
        // Best-effort shortcut/registry restoration after rollback.
      }
      throw Error(`Upgrade failed and automatically rolled back to ${prevInfo.version}: ${err.message}`);
    }
    if (existsSync(prevHold)) rmSync(prevHold, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    return {
      ok: true,
      action: 'upgrade',
      fromVersion: prevInfo.version,
      toVersion: RELEASE_VERSION,
      backupDir: backup.backupDir,
      target,
    };
  } finally {
    if (existsSync(tempNew)) rmSync(tempNew, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
}

export async function rollbackInstall({
  target,
  automationHome,
  backupsDir,
  pidFile,
  runningLock,
  yes = false,
  startup = null,
  shellRunner,
  stopServer,
  confirm,
} = {}) {
  if (runningLock && existsSync(runningLock)) {
    throw Error('Wait for the active Studio verification job to finish before rolling back.');
  }
  const backup = await findLatestVerifiedBackup(backupsDir);
  if (!backup) {
    throw Error(`No verified backup found in ${backupsDir}.`);
  }
  if (!yes) {
    const answer = await confirm('confirmRollback', {
      target,
      version: backup.version,
    });
    if (answer !== 'Yes') return { ok: false, cancelled: true, action: 'rollback' };
  }

  await stopServer({ target, pidFile, shellRunner });

  mkdirSync(dirname(target), { recursive: true });
  const tempRestore = mkdtempSync(join(dirname(target), 'Studio-rollback-'));
  let prevHold = null;
  let hadTarget = false;
  try {
    copyManifestFiles(backup.backupDir, tempRestore);
    await verifyBackupIntegrity(tempRestore);

    safeChdirOutside(target, automationHome);
    hadTarget = existsSync(target);
    if (hadTarget) {
      prevHold = join(dirname(target), 'Studio-prev-' + randomUUID());
      renameSync(target, prevHold);
    }
    try {
      renameSync(tempRestore, target);
      await shellRunner('upgrade', {
        target,
        version: backup.version,
        startup: startup || 'preserve',
      });
      await verifyBackupIntegrity(target);
    } catch (err) {
      if (existsSync(target)) rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
      if (hadTarget && prevHold && existsSync(prevHold)) renameSync(prevHold, target);
      throw Error(`Rollback failed and preserved previous state: ${err.message}`);
    }
    if (prevHold && existsSync(prevHold)) rmSync(prevHold, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    return {
      ok: true,
      action: 'rollback',
      restoredVersion: backup.version,
      backupDir: backup.backupDir,
      target,
    };
  } finally {
    if (existsSync(tempRestore)) rmSync(tempRestore, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
}

export async function setStartupPreference({ target, startup, shellRunner } = {}) {
  if (!existsSync(target) || !existsSync(join(target, 'local', 'server.mjs'))) {
    throw Error('Studio is not installed.');
  }
  const action = startup === 'on' ? 'startup' : 'no-startup';
  const out = await shellRunner(action, { target, version: parseReleaseVersionFile(target) });
  return { ok: true, action, startup: startup === 'on', output: out, target };
}

export async function runCli(argv = process.argv.slice(2)) {
  if (process.platform !== 'win32' || Number(process.versions.node.split('.')[0]) < 24) {
    throw Error('Requires Windows with Node.js 24 or later.');
  }
  const { mode, yes, startup } = parseInstallArgs(argv);
  const paths = resolveInstallPaths();
  const shell = createShellRunner();
  const confirm = (action, extra) => shell(action, extra);
  const stopServer = opts => stopLocalDashboard({ ...opts, shellRunner: shell });

  if (mode === 'remove') {
    if (resolve(root) !== paths.target) throw Error('Run uninstall from Windows Settings.');
    await verifyRelease(root);
    if (!yes && shell('confirmRemove', { target: paths.target }) !== 'Yes') return;
    await stopServer({ target: paths.target, pidFile: paths.pidFile });
    execFileSync(process.execPath, [join(paths.target, 'autopilot', 'cli.mjs'), 'disconnect'], { stdio: 'inherit' });
    shell('remove', { target: paths.target });
    safeChdirOutside(paths.target, paths.automationHome);
    removeFiles(paths.target);
    console.log('RepX Studio Cloud uninstalled. Local reports and backups in RepX-Studio-Automation were kept.');
    return;
  }

  if (mode === 'upgrade') {
    execFileSync('git', ['--version'], { windowsHide: true });
    const res = await upgradeInstall({
      ...paths,
      yes,
      startup,
      shellRunner: shell,
      stopServer,
      confirm,
    });
    if (res.cancelled) return;
    console.log(`RepX Studio Cloud upgraded (${res.fromVersion} -> ${res.toVersion}). Backup saved to ${res.backupDir}`);
    return;
  }

  if (mode === 'rollback') {
    const res = await rollbackInstall({
      ...paths,
      yes,
      startup,
      shellRunner: shell,
      stopServer,
      confirm,
    });
    if (res.cancelled) return;
    console.log(`RepX Studio Cloud rolled back to ${res.restoredVersion} from ${res.backupDir}`);
    return;
  }

  if (mode === 'install' && startup !== null && existsSync(paths.target)) {
    const res = await setStartupPreference({ target: paths.target, startup, shellRunner: shell });
    console.log(`RepX Studio Cloud startup ${res.startup ? 'enabled' : 'disabled'}.`);
    return;
  }

  await verifyRelease(root);
  if (yes) {
    shell('checkFresh', { target: paths.target });
  } else if (shell('confirm', { target: paths.target }) !== 'Yes') {
    return;
  }
  execFileSync('git', ['--version'], { windowsHide: true });
  await installFiles(root, paths.target);
  try {
    shell('install', { target: paths.target, startup: startup || 'off' });
  } catch (e) {
    try {
      shell('remove', { target: paths.target });
    } catch {}
    removeFiles(paths.target);
    throw e;
  }
  console.log(`RepX Studio Cloud ${RELEASE_VERSION} installed to ${paths.target}. Use Start > RepX Studio Cloud > Connect.`);
  if (!yes) shell('finish', { target: paths.target });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli().catch(e => {
    console.error('Setup stopped:', e.message.split('\n')[0]);
    process.exitCode = 1;
  });
}
