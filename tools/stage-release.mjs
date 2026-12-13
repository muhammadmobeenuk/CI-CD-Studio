import { mkdir, readdir, lstat, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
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
  if (parts.some(p => EXCLUDED_TOP_DIRS.has(p))) return false;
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
      const segs = rel.split('/');
      if (segs.some(s => EXCLUDED_TOP_DIRS.has(s))) continue;
      out.push(...await collectShippableFiles(sourceRoot, full, rel));
    } else if (st.isFile() && isShippableRelativePath(rel)) {
      out.push(rel);
    }
  }
  return out;
}

function isInsideOrEqual(targetPath, parentPath) {
  const a = path.resolve(targetPath);
  const b = path.resolve(parentPath);
  if (process.platform === 'win32') {
    return a.toLowerCase() === b.toLowerCase() || a.toLowerCase().startsWith(b.toLowerCase() + path.sep);
  }
  return a === b || a.startsWith(b + path.sep);
}

export async function stageCleanRelease({
  sourceDir = repoRoot,
  outDir = null,
  writeManifestToSource = false,
  zipPath = null,
} = {}) {
  const absSource = path.resolve(sourceDir);
  const absOut = outDir ? path.resolve(outDir) : null;
  const absZip = zipPath ? path.resolve(zipPath) : null;

  if (absOut && isInsideOrEqual(absOut, absSource)) {
    throw new Error('Staging --out-dir must be outside the source repository.');
  }
  if (absZip && isInsideOrEqual(absZip, absSource)) {
    throw new Error('Release --zip must be outside the source repository.');
  }
  if (absOut && absZip && isInsideOrEqual(absZip, absOut)) {
    throw new Error('Release --zip must not be placed inside --out-dir.');
  }

  const compiled = await compileFrontend();
  const currentApp = await readFile(path.join(absSource, 'app.js'), 'utf8');
  if (compiled !== currentApp) {
    throw new Error('app.js does not match frontend/ sources. Run node tools/build-frontend.mjs first.');
  }

  const workDir = await mkdtemp(path.join(os.tmpdir(), 'repx-stage-'));
  try {
    const relFiles = await collectShippableFiles(absSource);
    const manifestEntries = [];
    for (const rel of relFiles) {
      const src = path.join(absSource, rel);
      const dst = path.join(workDir, rel);
      await mkdir(path.dirname(dst), { recursive: true });
      // Read/write bytes cleanly so NTFS Zone.Identifier ADS is never copied into staged artifacts.
      const bytes = await readFile(src);
      await writeFile(dst, bytes);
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
    await writeFile(path.join(workDir, 'RELEASE-MANIFEST.json'), manifestText, 'utf8');

    const verified = await verifyRelease(workDir);
    if (writeManifestToSource) {
      await writeFile(path.join(absSource, 'RELEASE-MANIFEST.json'), manifestText, 'utf8');
    }

    if (absOut) {
      await rm(absOut, { recursive: true, force: true });
      await mkdir(absOut, { recursive: true });
      for (const entry of manifestEntries) {
        const dst = path.join(absOut, entry.path);
        await mkdir(path.dirname(dst), { recursive: true });
        await writeFile(dst, await readFile(path.join(workDir, entry.path)));
      }
      await writeFile(path.join(absOut, 'RELEASE-MANIFEST.json'), manifestText, 'utf8');
      await verifyRelease(absOut);
    }

    let zipResult = null;
    if (absZip) {
      await mkdir(path.dirname(absZip), { recursive: true });
      await rm(absZip, { force: true });
      if (process.platform === 'win32') {
        const psStage = workDir.replace(/'/g, "''");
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
        await exec('zip', ['-rq', absZip, '.'], { cwd: workDir, timeout: 120000 });
      }
      const zipBytes = await readFile(absZip);
      const zipSha = createHash('sha256').update(zipBytes).digest('hex');
      const shaFile = `${absZip}.sha256`;
      await writeFile(shaFile, `${zipSha}  ${path.basename(absZip)}\n`, 'utf8');
      let manifestFile = absOut ? path.join(absOut, 'RELEASE-MANIFEST.json') : null;
      if (path.dirname(absZip) !== absOut) {
        manifestFile = path.join(path.dirname(absZip), 'RELEASE-MANIFEST.json');
        await writeFile(manifestFile, manifestText, 'utf8');
      }
      zipResult = { zipPath: absZip, sha256: zipSha, bytes: zipBytes.length, shaFile, manifestFile };
    }

    return {
      version: verified.version,
      files: verified.files,
      stagingDir: absOut,
      zip: zipResult,
      manifestEntries,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

export function parseStageArgs(argv = process.argv.slice(2)) {
  let outDir = null;
  let zipPath = null;
  let writeManifestToSource = false;
  let verifyOnly = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--out-dir=')) outDir = a.slice(10) || null;
    else if (a === '--out-dir' && i + 1 < argv.length) outDir = argv[++i];
    else if (a.startsWith('--zip=')) zipPath = a.slice(6) || null;
    else if (a === '--zip' && i + 1 < argv.length) zipPath = argv[++i];
    else if (a === '--write-manifest') writeManifestToSource = true;
    else if (a === '--verify-only') verifyOnly = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return { outDir, zipPath, writeManifestToSource, verifyOnly };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { outDir, zipPath, writeManifestToSource } = parseStageArgs();
    const res = await stageCleanRelease({ outDir, writeManifestToSource, zipPath });
    console.log(JSON.stringify({ ok: true, version: res.version, files: res.files, stagingDir: res.stagingDir, zip: res.zip }, null, 2));
  } catch (e) {
    console.error('Stage release failed:', e.message);
    process.exitCode = 1;
  }
}
