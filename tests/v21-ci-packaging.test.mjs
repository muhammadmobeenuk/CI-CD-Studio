import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, mkdir, rm, readdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageCleanRelease } from '../tools/stage-release.mjs';
import { verifyRelease } from '../tools/verify-release.mjs';

const exec = promisify(execFile);
const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

test('ci.yml stages release ZIPs outside repo with unique temp dirs and cleanup on Linux and Windows', async () => {
  const ciYml = await readFile(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8');

  // Must never stage --zip inside dist-staging/ (inside source repo)
  assert.doesNotMatch(ciYml, /--zip=["']?dist-staging\//);

  // Linux job: mktemp -d with RUNNER_TEMP, trap cleanup, stage-release, unzip, verify-release
  assert.match(ciYml, /linux-quality-gates:/);
  assert.match(ciYml, /mktemp -d "\$\{RUNNER_TEMP:-\/tmp\}\/repx-release\.XXXXXX"/);
  assert.match(ciYml, /trap 'rm -rf "\$STAGE_ROOT"' EXIT/);
  assert.match(ciYml, /node tools\/stage-release\.mjs --zip="\$ZIP_PATH"/);
  assert.match(ciYml, /node tools\/verify-release\.mjs --dir="\$EXTRACT_DIR"/);

  // Windows job: RUNNER_TEMP/TEMP + Guid, try/finally cleanup, stage-release, Expand-Archive, verify-release
  assert.match(ciYml, /windows-lifecycle-gates:/);
  assert.match(ciYml, /\[guid\]::NewGuid\(\)\.ToString\('N'\)/);
  assert.match(ciYml, /finally\s*\{[\s\S]*Remove-Item -Recurse -Force \$stageRoot/);
  assert.match(ciYml, /node tools\/stage-release\.mjs "--zip=\$zipPath"/);
  assert.match(ciYml, /node tools\/verify-release\.mjs "--dir=\$extractDir"/);

  // Retain all mandatory gates
  assert.match(ciYml, /node tools\/build-frontend\.mjs --check/);
  assert.match(ciYml, /tools\/run-browser-suites\.py/);
  assert.match(ciYml, /tests\/studio-lifecycle\.test\.mjs/);
});

test('.gitattributes enforces deterministic LF and binary rules across tracked extensions', async () => {
  const gitattrs = await readFile(path.join(repoRoot, '.gitattributes'), 'utf8');

  const requiredLf = [
    '*.js', '*.mjs', '*.cjs', '*.ts', '*.tsx', '*.json', '*.css', '*.html',
    '*.svg', '*.py', '*.sh', '*.yml', '*.yaml', '*.md', '*.ipynb',
    '*.csv', '*.tsv', '*.txt', '*.sha256', '.gitignore', '.gitattributes',
  ];
  for (const pattern of requiredLf) {
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(gitattrs, new RegExp(`^${escaped}\\s+text\\s+eol=lf\\b`, 'm'), `Missing LF rule for ${pattern}`);
  }

  for (const pattern of ['*.cmd', '*.bat', '*.ps1']) {
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(gitattrs, new RegExp(`^${escaped}\\s+text\\s+eol=crlf\\b`, 'm'), `Missing CRLF rule for ${pattern}`);
  }

  const requiredBinary = [
    '*.png', '*.jpg', '*.jpeg', '*.gif', '*.ico', '*.webp',
    '*.woff', '*.woff2', '*.ttf', '*.eot', '*.zip', '*.tar', '*.tgz', '*.7z',
    '*.gz', '*.sqlite', '*.db', '*.pdf', '*.exe', '*.dll',
  ];
  for (const pattern of requiredBinary) {
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(gitattrs, new RegExp(`^${escaped}\\s+binary\\b`, 'm'), `Missing binary rule for ${pattern}`);
  }
});

test('external release staging, extraction, and verify-release succeed without repo contamination', async () => {
  const stageRoot = await mkdtemp(path.join(os.tmpdir(), 'repx-v21-ci-pkg-'));
  const zipPath = path.join(stageRoot, 'RepX-CI-Studio-test.zip');
  const extractDir = path.join(stageRoot, 'extracted');

  try {
    const result = await stageCleanRelease({ sourceDir: repoRoot, zipPath });
    assert.ok(result.files > 0, 'Expected staged files count > 0');

    await mkdir(extractDir, { recursive: true });
    if (process.platform === 'win32') {
      await exec('tar', ['-xf', zipPath, '-C', extractDir]);
    } else {
      await exec('unzip', ['-q', zipPath, '-d', extractDir]);
    }

    const topEntries = await readdir(extractDir);
    assert.ok(topEntries.includes('RELEASE-MANIFEST.json'), `Expected RELEASE-MANIFEST.json in ${topEntries.join(', ')}`);
    assert.ok(!topEntries.includes('.git'), 'Release must not include .git');
    assert.ok(!topEntries.includes('.env'), 'Release must not include .env');
    assert.ok(!topEntries.includes('dist-staging'), 'Release must not include dist-staging');

    const verified = await verifyRelease(extractDir);
    assert.equal(verified.files, result.files);
  } finally {
    await rm(stageRoot, { recursive: true, force: true });
  }
});

test('.gitattributes enforces deterministic checkout EOLs regardless of core.autocrlf', async () => {
  const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'repx-gitattrs-eol-'));
  const originDir = path.join(tmpRoot, 'origin');
  const gitattrs = await readFile(path.join(repoRoot, '.gitattributes'), 'utf8');

  try {
    await mkdir(path.join(originDir, 'frontend'), { recursive: true });
    await writeFile(path.join(originDir, '.gitattributes'), gitattrs, 'utf8');
    await writeFile(path.join(originDir, 'app.js'), 'line1\nline2\n', 'utf8');
    await writeFile(path.join(originDir, 'frontend/index.js'), 'a\nb\n', 'utf8');
    await writeFile(path.join(originDir, 'pkg.json'), '{\n  "ok": true\n}\n', 'utf8');
    await writeFile(path.join(originDir, 'start.cmd'), '@echo off\necho hi\n', 'utf8');

    await exec('git', ['init'], { cwd: originDir });
    await exec('git', ['config', 'user.email', 'ci@example.com'], { cwd: originDir });
    await exec('git', ['config', 'user.name', 'CI'], { cwd: originDir });
    await exec('git', ['add', '.'], { cwd: originDir });
    await exec('git', ['commit', '-m', 'init'], { cwd: originDir });

    for (const autocrlf of ['true', 'false']) {
      for (const f of ['app.js', 'frontend/index.js', 'pkg.json', 'start.cmd']) {
        await rm(path.join(originDir, f), { force: true });
      }
      await exec('git', ['-c', `core.autocrlf=${autocrlf}`, 'checkout', '--', '.'], { cwd: originDir });

      for (const lfFile of ['app.js', 'frontend/index.js', 'pkg.json']) {
        const bytes = await readFile(path.join(originDir, lfFile));
        assert.ok(!bytes.includes(0x0d), `Expected LF-only in ${lfFile} with core.autocrlf=${autocrlf}`);
      }
      const cmdBytes = await readFile(path.join(originDir, 'start.cmd'));
      assert.ok(cmdBytes.includes(Buffer.from('\r\n')), `Expected CRLF in start.cmd with core.autocrlf=${autocrlf}`);
    }
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
  }
});
