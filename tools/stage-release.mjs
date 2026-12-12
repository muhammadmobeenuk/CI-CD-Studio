import { mkdir, readdir, lstat, copyFile, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { RELEASE_VERSION } from '../release-info.mjs';
import { compileFrontend } from './build-frontend.mjs';
import { verifyRelease } from './verify-release.mjs';

const exec = promisify(execFile);
const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export const EXCLUDED_TOP_DIRS = new Set([
  '.git',
  '.github',
  '.playwright-mcp',
  'local-delivery',
  'dist-staging',
  'node_modules',
  '.studio-runtime',
  'logs',
]);

export function isShippableRelativePath(relPath) {
  const norm = relPath.replace(/\\/g, '/');
  if (!norm || norm === 'RELEASE-MANIFEST.json' || norm === '.gitignore') return false;
  const parts = norm.split('/');
  if (parts.some(p => !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(p))) return false;
  if (EXCLUDED_TOP_DIRS.has(parts[0])) return false;
  if (norm.startsWith('acceptance/reports/acceptance-') && norm.endsWith('.json')) return false;
  if (/\.(sqlite|sqlite-wal|sqlite-shm|sqlite-journal|zip|sha256|log)$/i.test(norm)) return false;
  if (/^\.env(?:\.|$)/i.test(parts.at(-1))) return false;
  if (/^client_secret.*\.json$/i.test(parts.at(-1))) return false;
  if (parts.at(-1) === 'agent-bridge-token') return false;
  return true;
}

async function collectShippableFiles(sourceRoot, dir = sourceRoot, prefix = '') {
  const out = [];
  const entries = await readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    const st = await lstat(full);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      const top = rel.split('/')[0];
      if (EXCLUDED_TOP_DIRS.has(top)) continue;
      out.push(...await collectShippableFiles(sourceRoot, full, rel));
    } else if (st.isFile() && isShippableRelativePath(rel)) {
      out.push(rel);
    }
  }
  return out;
}

export async function stageCleanRelease({
  sourceDir = repoRoot,
  outDir = null,
  writeManifestToSource = false,
  zipPath = null,
} = {}) {
  const compiled = await compileFrontend();
  const currentApp = await readFile(path.join(sourceDir, 'app.js'), 'utf8');
  if (compiled !== currentApp) {
    throw new Error('app.js does not match frontend/ sources. Run node tools/build-frontend.mjs first.');
  }

  const cleanupTemp = !outDir;
  const stagingDir = outDir ? path.resolve(outDir) : await mkdtemp(path.join(os.tmpdir(), 'repx-stage-'));
  try {
    await mkdir(stagingDir, { recursive: true });
    const relFiles = await collectShippableFiles(sourceDir);
    const manifestEntries = [];
    for (const rel of relFiles) {
      const src = path.join(sourceDir, rel);
      const dst = path.join(stagingDir, rel);
      await mkdir(path.dirname(dst), { recursive: true });
      await copyFile(src, dst);
      const bytes = await readFile(dst);
      manifestEntries.push({
        path: rel,
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
    }
    const manifestObj = {
      version: RELEASE_VERSION,
      generatedFrom: 'clean-staging',
      files: manifestEntries,
    };
    const manifestText = JSON.stringify(manifestObj, null, 2) + '\n';
    await writeFile(path.join(stagingDir, 'RELEASE-MANIFEST.json'), manifestText, 'utf8');

    const verified = await verifyRelease(stagingDir);
    if (writeManifestToSource) {
      await writeFile(path.join(sourceDir, 'RELEASE-MANIFEST.json'), manifestText, 'utf8');
    }

    let zipResult = null;
    if (zipPath) {
      const absZip = path.resolve(zipPath);
      await mkdir(path.dirname(absZip), { recursive: true });
      await rm(absZip, { force: true });
      if (process.platform === 'win32') {
        const psStage = stagingDir.replace(/'/g, "''");
        const psZip = absZip.replace(/'/g, "''");
        await exec(
          'powershell.exe',
          [
            '-NoLogo',
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${psStage}', '${psZip}', [System.IO.Compression.CompressionLevel]::Optimal, $false)`,
          ],
          { timeout: 120000, windowsHide: true }
        );
      } else {
        await exec('zip', ['-rq', absZip, '.'], { cwd: stagingDir, timeout: 120000 });
      }
      const zipBytes = await readFile(absZip);
      const zipSha = createHash('sha256').update(zipBytes).digest('hex');
      const shaFile = `${absZip}.sha256`;
      await writeFile(shaFile, `${zipSha}  ${path.basename(absZip)}\n`, 'utf8');
      zipResult = { zipPath: absZip, sha256: zipSha, bytes: zipBytes.length, shaFile };
    }

    return {
      version: verified.version,
      files: verified.files,
      stagingDir: cleanupTemp ? null : stagingDir,
      zip: zipResult,
      manifestEntries,
    };
  } finally {
    if (cleanupTemp) {
      await rm(stagingDir, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = prefix => process.argv.find(x => x.startsWith(prefix))?.slice(prefix.length) || null;
  const outDir = arg('--out-dir=');
  const zipPath = arg('--zip=');
  const writeManifestToSource = process.argv.includes('--write-manifest');
  try {
    const res = await stageCleanRelease({ outDir, writeManifestToSource, zipPath });
    console.log(JSON.stringify({ ok: true, version: res.version, files: res.files, zip: res.zip }, null, 2));
  } catch (e) {
    console.error('Stage release failed:', e.message);
    process.exitCode = 1;
  }
}
