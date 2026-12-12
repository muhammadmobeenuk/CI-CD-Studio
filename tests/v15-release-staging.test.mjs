import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stageCleanRelease, isShippableRelativePath } from '../tools/stage-release.mjs';
import { verifyRelease } from '../tools/verify-release.mjs';

test('isShippableRelativePath excludes git, runtime sqlite, playwright logs, env, and staging zips', () => {
  assert.equal(isShippableRelativePath('server.mjs'), true);
  assert.equal(isShippableRelativePath('frontend/01-shell-and-live-core.js'), true);
  assert.equal(isShippableRelativePath('.git/config'), false);
  assert.equal(isShippableRelativePath('local-delivery/release-ledger.sqlite'), false);
  assert.equal(isShippableRelativePath('.playwright-mcp/console.log'), false);
  assert.equal(isShippableRelativePath('acceptance/reports/acceptance-2026-12-10T18-48-23-942Z.json'), false);
  assert.equal(isShippableRelativePath('acceptance/reports/V14.1-WORKSTATION-ACCEPTANCE-REPORT.md'), true);
  assert.equal(isShippableRelativePath('.env'), false);
  assert.equal(isShippableRelativePath('dist-staging/out.zip'), false);
  assert.equal(isShippableRelativePath('foo.sqlite-wal'), false);
});

test('stageCleanRelease creates verified staging directory and clean installable ZIP without runtime artifacts', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'repx-stage-test-'));
  const stageDir = path.join(tmp, 'staged');
  const zipPath = path.join(tmp, 'studio-clean.zip');
  const extractDir = path.join(tmp, 'extracted');

  try {
    const res = await stageCleanRelease({ outDir: stageDir, zipPath });
    assert.ok(res.files >= 20);
    assert.ok(existsSync(zipPath));
    assert.ok(existsSync(`${zipPath}.sha256`));
    assert.equal(existsSync(path.join(stageDir, 'local-delivery')), false);
    assert.equal(existsSync(path.join(stageDir, '.git')), false);
    assert.equal(existsSync(path.join(stageDir, '.playwright-mcp')), false);

    // Extract ZIP on Windows and verify strict manifest integrity inside extracted copy
    if (process.platform === 'win32') {
      execFileSync(
        'powershell.exe',
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${zipPath.replace(/'/g, "''")}', '${extractDir.replace(/'/g, "''")}')`],
        { windowsHide: true }
      );
      const verified = await verifyRelease(extractDir);
      assert.equal(verified.files, res.files);
      const shaContent = readFileSync(`${zipPath}.sha256`, 'utf8');
      assert.ok(shaContent.includes(res.zip.sha256));
    } else {
      execFileSync('unzip', ['-q', zipPath, '-d', extractDir], { timeout: 60000 });
      const verified = await verifyRelease(extractDir);
      assert.equal(verified.files, res.files);
      const shaContent = readFileSync(`${zipPath}.sha256`, 'utf8');
      assert.ok(shaContent.includes(res.zip.sha256));
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
