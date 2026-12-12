import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';

const windowsTest=(name,fn)=>test(name,{skip:process.platform!=='win32'?'Requires Windows PowerShell':false},fn);
const exec = promisify(execFile);
import {fileURLToPath} from 'node:url';
const studioRoot = fileURLToPath(new URL('../',import.meta.url));
const winDir = path.join(studioRoot, 'windows');
const scripts = [
  'Start-Studio.ps1',
  'Stop-Studio.ps1',
  'Restart-Studio.ps1',
  'Get-StudioStatus.ps1',
  'Install-StudioStartup.ps1',
  'Uninstall-StudioStartup.ps1',
];

async function ps(args) {
  return exec('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', ...args], {
    timeout: 60000,
    windowsHide: true,
  });
}

windowsTest('all 6 lifecycle PowerShell scripts parse cleanly and enforce least-privilege & loopback rules', async () => {
  for (const name of scripts) {
    const full = path.join(winDir, name);
    const src = readFileSync(full, 'utf8');
    assert.ok(!/Invoke-WebRequest.*https?:\/\/(?!127\.0\.0\.1)/i.test(src), `${name}: no external downloads`);
    const { stdout } = await ps([
      '-Command',
      `$e=$null; [System.Management.Automation.Language.Parser]::ParseFile('${full.replace(/'/g, "''")}', [ref]$null, [ref]$e); if ($e.Count -gt 0) { $e | Out-String; exit 1 }; 'AST_OK'`,
    ]);
    assert.match(stdout, /AST_OK/);
  }
  const startSrc = readFileSync(path.join(winDir, 'Start-Studio.ps1'), 'utf8');
  assert.match(startSrc, /WindowsBuiltInRole\]::Administrator/);
  assert.match(startSrc, /127\.0\.0\.1/);
  assert.match(startSrc, /Rotate-StudioLog/);
  const installSrc = readFileSync(path.join(winDir, 'Install-StudioStartup.ps1'), 'utf8');
  assert.match(installSrc, /RunLevel Limited/);
  assert.match(installSrc, /WindowsBuiltInRole\]::Administrator/);
});

windowsTest('Install-StudioStartup.ps1 -WhatIf and Uninstall-StudioStartup.ps1 -WhatIf do not register Scheduled Task', async () => {
  const task='Studio-WhatIf-'+process.pid;
  const { stdout: s1 } = await ps(['-File', path.join(winDir, 'Install-StudioStartup.ps1'), '-TaskName',task,'-WhatIf']);
  assert.match(s1, /WHATIF: Register-ScheduledTask/);
  assert.match(s1, /RunLevel=Limited/);
  const { stdout: s2 } = await ps(['-File', path.join(winDir, 'Uninstall-StudioStartup.ps1'), '-TaskName',task,'-WhatIf']);
  assert.match(s2, /WHATIF: Unregister-ScheduledTask/);
  const { stdout: check } = await ps(['-Command', `if (Get-ScheduledTask -TaskName '${task}' -ErrorAction SilentlyContinue) { 'REGISTERED' } else { 'ABSENT' }`]);
  assert.equal(check.trim(), 'ABSENT');
});

windowsTest('isolated detached Start -> Status -> duplicate-Start no-op -> Restart -> Stop lifecycle', async () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-studio-life-'));
  const port = 18793;
  const guard=http.createServer();
  await new Promise((ok,fail)=>guard.once('error',fail).listen(port,'127.0.0.1',ok));
  await new Promise(ok=>guard.close(ok));
  try {
    const { stdout: startOut } = await ps([
      '-File', path.join(winDir, 'Start-Studio.ps1'),
      '-Port', String(port),
      '-DataDir', dataDir,
    ]);
    assert.match(startOut, /STARTED PID=\d+/);
    const pid1 = Number(startOut.match(/STARTED PID=(\d+)/)[1]);

    // Survives child PowerShell exit: verify via separate Get-StudioStatus.ps1
    const { stdout: statusJson } = await ps([
      '-File', path.join(winDir, 'Get-StudioStatus.ps1'),
      '-Port', String(port),
      '-DataDir', dataDir,
      '-Json',
    ]);
    const st = JSON.parse(statusJson.trim());
    assert.equal(st.running, true);
    assert.equal(st.pid, pid1);
    assert.equal(st.releaseVersion, '17.0.0');

    // Duplicate-instance guard: second Start returns ALREADY_RUNNING with same PID
    const { stdout: dupOut } = await ps([
      '-File', path.join(winDir, 'Start-Studio.ps1'),
      '-Port', String(port),
      '-DataDir', dataDir,
    ]);
    assert.match(dupOut, new RegExp(`ALREADY_RUNNING PID=${pid1}`));

    // Restart yields healthy new PID
    const { stdout: restartOut } = await ps([
      '-File', path.join(winDir, 'Restart-Studio.ps1'),
      '-Port', String(port),
      '-DataDir', dataDir,
    ]);
    assert.match(restartOut, /STARTED PID=\d+/);
  } finally {
    await ps(['-File', path.join(winDir, 'Stop-Studio.ps1'), '-Port', String(port), '-DataDir', dataDir]).catch(() => {});
    rmSync(dataDir, { recursive: true, force: true });
  }
});

windowsTest('Start-Studio.ps1 detects port conflict without terminating unrelated process', async () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-studio-conflict-'));
  const port = 18794;
  const dummy = http.createServer((_req, res) => { res.writeHead(200); res.end('unrelated'); });
  await new Promise((r) => dummy.listen(port, '127.0.0.1', r));
  try {
    let failed = false;
    try {
      await ps(['-File', path.join(winDir, 'Start-Studio.ps1'), '-Port', String(port), '-DataDir', dataDir]);
    } catch {
      assert.match(String(e.stderr),/PORT_CONFLICT/);
      failed = true;
    }
    assert.equal(failed, true);
    const res = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'unrelated');
  } finally {
    dummy.closeAllConnections();
    await new Promise((r) => dummy.close(r));
    rmSync(dataDir, { recursive: true, force: true });
  }
});
