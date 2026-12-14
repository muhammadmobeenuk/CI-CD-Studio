import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { verifyRelease } from '../tools/verify-release.mjs';
import { RELEASE_VERSION } from '../release-info.mjs';
import {
  parseInstallArgs,
  upgradeInstall,
  rollbackInstall,
  verifyBackupIntegrity,
  stopLocalDashboard,
} from '../autopilot/install.mjs';
import { stageCleanRelease } from '../tools/stage-release.mjs';

const REQUIRED_FIXTURE_FILES = [
  'app.js',
  'index.html',
  'server.mjs',
  'Start-CI-Monitor.cmd',
  'tools/build-frontend.mjs',
  'tools/stage-release.mjs',
  'acceptance/check.mjs',
  'V15-START-HERE.md',
  'release-info.mjs',
  'redact.mjs',
  'orchestration-store.mjs',
  'state-machine.mjs',
  'antigravity-adapter.mjs',
  'validation-engine.mjs',
  'antigravity/hook-relay.mjs',
  'START-HERE.md',
  'START.cmd',
  'Verify-V17.cmd',
  'Verify-V18.cmd',
  'INSTALL.cmd',
  'Studio.cmd',
  'autopilot/engine.mjs',
  'autopilot/cli.mjs',
  'autopilot/account.mjs',
  'autopilot/source.mjs',
  'autopilot/install.mjs',
  'autopilot/shell.ps1',
  'autopilot/diagnostics.mjs',
  'autopilot/worktrees.mjs',
  'autopilot/budget.mjs',
  'colab/cloud.mjs',
  'colab/discover.mjs',
  'colab/report.mjs',
  'local/server.mjs',
  'local/dashboard-api.mjs',
  'local/main.js',
  'local/shell.html',
  'local/shell.css',
  'local/readiness.mjs',
  'scheduler/engine.mjs',
  'studio.mjs',
  'colab/RepX-Colab.ipynb',
  'acceptance/workstation.mjs',
  'docs/V18.5-INSTALL-AND-UPGRADE.md',
  'docs/V18.5-COLAB-CONNECTION.md',
  'docs/V18.5-ANTIGRAVITY-INTEGRATION.md',
  'docs/V18.5-LIMITATIONS-AND-RISKS.md',
    'tools/browser-environment.mjs','tools/supervisor-migration.mjs','tools/studio-agent.mjs','centre/execution-router.mjs','centre/recovery-plan.mjs','centre/index.html','centre/ui.js','centre/style.css','centre/snapshot.mjs','tools/centre.mjs',
];

async function writeBundle(root, version, names = REQUIRED_FIXTURE_FILES) {
  const files = [];
  for (const name of names) {
    const content = name === 'release-info.mjs'
      ? `export const RELEASE_VERSION='${version}';\nexport const API_PROTOCOL_VERSION=12;\n`
      : name;
    const b = Buffer.from(content);
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), b);
    files.push({
      path: name,
      bytes: b.length,
      sha256: createHash('sha256').update(b).digest('hex'),
    });
  }
  const save = async (entries = files) =>
    writeFile(
      path.join(root, 'RELEASE-MANIFEST.json'),
      JSON.stringify({ version, files: entries })
    );
  await save();
  return { files, save };
}

async function fixture(fn) {
  const root = await mkdtemp(path.join(tmpdir(), 'repx-manifest-'));
  try {
    const { files, save } = await writeBundle(root, RELEASE_VERSION);
    await fn(root, files, save);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('release manifest verifies required files and rejects changed bytes', () =>
  fixture(async root => {
    assert.equal((await verifyRelease(root)).files, REQUIRED_FIXTURE_FILES.length);
    await writeFile(path.join(root, 'app.js'), 'altered');
    await assert.rejects(verifyRelease(root), /integrity mismatch/);
  }));

test('manifest refuses traversal, case-folded duplicates and omitted core files', () =>
  fixture(async (root, files, save) => {
    await save([...files, { ...files[0], path: '../escape' }]);
    await assert.rejects(verifyRelease(root), /Invalid or duplicate/);
    await save([...files, { ...files[0], path: 'APP.js' }]);
    await assert.rejects(verifyRelease(root), /Invalid or duplicate/);
    await save(files.slice(1));
    await assert.rejects(verifyRelease(root), /Required release file absent/);
  }));

test('manifest refuses missing files', () =>
  fixture(async root => {
    await rm(path.join(root, 'app.js'));
    await assert.rejects(verifyRelease(root));
  }));

test('strict release inventory rejects extra files, directories and links', () =>
  fixture(async root => {
    const extra = path.join(root, 'extra.js');
    await writeFile(extra, 'unexpected');
    await assert.rejects(verifyRelease(root), /Unexpected release file/);
    await rm(extra);
    await mkdir(path.join(root, 'extra'));
    await assert.rejects(verifyRelease(root), /Unexpected release directory/);
    await rm(path.join(root, 'extra'), { recursive: true });
    if (process.platform !== 'win32') {
      await symlink(path.join(root, 'app.js'), extra);
      await assert.rejects(verifyRelease(root), /Unexpected release link/);
    }
  }));

for (const folder of ['dist-staging', 'local-delivery', 'logs', '.studio-runtime', '.playwright-mcp']) {
  test('only checkout root permits a real ' + folder + ' directory', () =>
    fixture(async (root, files, save) => {
      const { pathToFileURL } = await import('node:url');
      for (const name of ['tools/verify-release.mjs', 'release-info.mjs']) {
        const bytes = await readFile(new URL('../' + name, import.meta.url));
        await writeFile(path.join(root, name), bytes);
        const entry = {
          path: name,
          bytes: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        };
        const index = files.findIndex(f => f.path === name);
        if (index < 0) files.push(entry);
        else files[index] = entry;
      }
      await save();
      const { verifyRelease: check } = await import(
        pathToFileURL(path.join(root, 'tools/verify-release.mjs')).href
      );
      const staging = path.join(root, folder);
      await mkdir(staging);
      await writeFile(path.join(staging, 'previous.zip'), 'preserve');
      await assert.rejects(check(), { message: 'Unexpected release directory: ' + folder });
      await mkdir(path.join(root, '.git'));
      await check();
      assert.equal(await readFile(path.join(staging, 'previous.zip'), 'utf8'), 'preserve');
      await assert.rejects(verifyRelease(root), /Unexpected release directory/);
      await mkdir(path.join(root, 'local', folder));
      await assert.rejects(check(), { message: 'Unexpected release directory: local/' + folder });
      await rm(path.join(root, 'local', folder), { recursive: true });
      await rm(staging, { recursive: true });
      await writeFile(staging, 'unexpected');
      await assert.rejects(check(), { message: 'Unexpected release file: ' + folder });
      if (process.platform !== 'win32') {
        await rm(staging);
        await symlink(path.join(root, 'local'), staging);
        await assert.rejects(check(), { message: 'Unexpected release link: ' + folder });
      }
    }));
}

test('installer CLI parser validates modes and startup flags', () => {
  assert.deepEqual(parseInstallArgs([]), { mode: 'install', yes: false, startup: null });
  assert.deepEqual(parseInstallArgs(['--upgrade', '--yes', '--startup']), {
    mode: 'upgrade',
    yes: true,
    startup: 'on',
  });
  assert.deepEqual(parseInstallArgs(['--rollback', '--yes']), {
    mode: 'rollback',
    yes: true,
    startup: null,
  });
  assert.deepEqual(parseInstallArgs(['remove', '--yes']), {
    mode: 'remove',
    yes: true,
    startup: null,
  });
  assert.throws(() => parseInstallArgs(['--startup', '--no-startup']));
  assert.throws(() => parseInstallArgs(['--upgrade', '--rollback']));
  assert.throws(() => parseInstallArgs(['remove', '--startup']));
  assert.throws(() => parseInstallArgs(['--unknown-flag']));
});

test('upgrade creates verified backup, preserves user state, auto-rolls back on failure, and supports --rollback', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'repx-upgrade-test-'));
  try {
    const sourceRoot = path.join(base, 'new-release');
    const target = path.join(base, 'Programs', 'RepX Studio Cloud');
    const automationHome = path.join(base, 'RepX-Studio-Automation');
    const backupsDir = path.join(automationHome, 'backups');
    const pidFile = path.join(automationHome, 'dashboard.pid');

    await writeBundle(sourceRoot, RELEASE_VERSION);
    await writeBundle(target, '18.0.0-preview.4', [
      'release-info.mjs',
      'local/server.mjs',
      'autopilot/cli.mjs',
      'autopilot/install.mjs',
    ]);

    await mkdir(automationHome, { recursive: true });
    await writeFile(path.join(automationHome, 'config.json'), '{"enabled":true,"repo":"D:\\\\WorkStation\\\\RepX-AI"}');
    await writeFile(path.join(automationHome, 'account.json'), '"protected-dpapi-blob"');
    await writeFile(path.join(automationHome, 'budget.json'), '{"schema":2}');

    const shellCalls = [];
    const shellRunner = async (action, extra) => {
      shellCalls.push({ action, version: extra.version, startup: extra.startup });
      if (shellCalls.failOnUpgrade) throw Error('simulated shortcut failure');
      return 'OK';
    };
    const stopServer = async () => ({ stopped: true, pid: 1234, port: 8795 });

    // 1. Failure during shortcut/registry update triggers automatic rollback to 18.0.0-preview.4
    shellCalls.failOnUpgrade = true;
    await assert.rejects(
      upgradeInstall({
        sourceRoot,
        target,
        automationHome,
        backupsDir,
        pidFile,
        yes: true,
        shellRunner,
        stopServer,
      }),
      /automatically rolled back to 18\.0\.0-preview\.4/
    );
    assert.equal((await verifyBackupIntegrity(target)).version, '18.0.0-preview.4');

    // 2. Clean upgrade succeeds, preserves user data, and records verified backup
    shellCalls.failOnUpgrade = false;
    const upgraded = await upgradeInstall({
      sourceRoot,
      target,
      automationHome,
      backupsDir,
      pidFile,
      yes: true,
      startup: 'off',
      shellRunner,
      stopServer,
    });
    assert.equal(upgraded.ok, true);
    assert.equal(upgraded.fromVersion, '18.0.0-preview.4');
    assert.equal(upgraded.toVersion, RELEASE_VERSION);
    assert.equal((await verifyRelease(target)).version, RELEASE_VERSION);
    assert.equal(await readFile(path.join(automationHome, 'config.json'), 'utf8'), '{"enabled":true,"repo":"D:\\\\WorkStation\\\\RepX-AI"}');
    assert.equal(await readFile(path.join(automationHome, 'account.json'), 'utf8'), '"protected-dpapi-blob"');
    assert.equal(await readFile(path.join(automationHome, 'budget.json'), 'utf8'), '{"schema":2}');

    // 3. Explicit rollback restores verified 18.0.0-preview.4 backup cleanly
    const rolled = await rollbackInstall({
      target,
      automationHome,
      backupsDir,
      pidFile,
      yes: true,
      shellRunner,
      stopServer,
    });
    assert.equal(rolled.ok, true);
    assert.equal(rolled.restoredVersion, '18.0.0-preview.4');
    assert.equal((await verifyBackupIntegrity(target)).version, '18.0.0-preview.4');
    assert.equal(await readFile(path.join(automationHome, 'account.json'), 'utf8'), '"protected-dpapi-blob"');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('stopLocalDashboard verifies HTTP package identity and cleans matching dashboard.pid', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'repx-stop-test-'));
  try {
    const pidFile = path.join(base, 'dashboard.pid');
    const target = path.join(base, 'RepX Studio Cloud');
    await writeFile(
      pidFile,
      JSON.stringify({ pid: 4321, port: 8795, startedAt: '2026-12-12T00:00:00.000Z', appDir: target })
    );
    const seen = [];
    const res = await stopLocalDashboard({
      target,
      pidFile,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ version: RELEASE_VERSION, expectedTests: 265, digest: 'a'.repeat(64) }),
      }),
      shellRunner: (action, extra) => {
        seen.push({ action, ...extra });
        return 'STOPPED PID=4321';
      },
    });
    assert.deepEqual(res, { stopped: true, pid: 4321, port: 8795 });
    assert.equal(seen[0].action, 'stopServer');
    assert.equal(seen[0].httpVerified, true);
    assert.equal(seen[0].pid, 4321);
    await assert.rejects(readFile(pidFile, 'utf8'));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('stageCleanRelease refuses staging inside source repo or placing zip inside outDir', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'repx-stage-guard-'));
  try {
    const sourceDir = path.join(base, 'repo');
    const outDir = path.join(base, 'out');
    await mkdir(sourceDir, { recursive: true });
    await assert.rejects(
      stageCleanRelease({ sourceDir, outDir: path.join(sourceDir, 'dist-staging') }),
      /outside the source repository/
    );
    await assert.rejects(
      stageCleanRelease({ sourceDir, zipPath: path.join(sourceDir, 'release.zip') }),
      /outside the source repository/
    );
    await assert.rejects(
      stageCleanRelease({ sourceDir, outDir, zipPath: path.join(outDir, 'release.zip') }),
      /not be placed inside --out-dir/
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
