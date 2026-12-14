import {randomUUID} from 'node:crypto';
import nodeTest from 'node:test';
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { RELEASE_VERSION } from '../release-info.mjs';

const exec = promisify(execFile);
const studioRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const winDir = path.join(studioRoot, 'windows');
const scripts = [
  'Studio-Common.ps1',
  'Start-Studio.ps1',
  'Stop-Studio.ps1',
  'Restart-Studio.ps1',
  'Get-StudioStatus.ps1',
  'Install-StudioStartup.ps1',
  'Uninstall-StudioStartup.ps1',
  'CI-Tray.ps1',
];

async function isElevatedAdmin() {
  const { stdout } = await ps([
    '-Command',
    '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
  ]);
  return stdout.trim().toLowerCase() === 'true';
}

async function ps(args) {
  const program = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    return await exec(program, ['-NoLogo','-NoProfile','-NonInteractive',...args], {
      timeout: 60000, windowsHide: true, cwd: studioRoot
    });
  } catch (cause) {
    const script = args[0] === '-File' ? path.basename(args[1]) : 'PowerShell probe';
    const text = (String(cause.stderr || '') + '\n' + String(cause.stdout || '')).replace(/\s+/g, ' ');
    const reason = /PSSecurityException|running scripts is disabled|not digitally signed/i.test(text)
      ? 'SCRIPT_POLICY' : /PORT_CONFLICT|REFUSED_STOP|Refusing to register Studio startup task as Administrator|Refusing to run Studio as Administrator|Failed to spawn detached Studio supervisor|Studio failed to become ready|node.exe was not found|Access is denied|UnauthorizedAccessException|CommandNotFoundException|ParameterBindingException|PropertyNotFoundStrict/i.exec(text)?.[0] || (cause.killed ? 'TIMEOUT' : 'POWERSHELL_ERROR');
    const detail = reason === 'POWERSHELL_ERROR' ? ' :: ' + text.trim().slice(0, 400) : '';
    const failure = new Error('STUDIO_LIFECYCLE ' + script + ' ' + reason + ' (exit ' + cause.code + ')' + detail);
    failure.reason = reason;
    failure.exitCode = cause.code;
    throw failure;
  }
}

async function listenLocal(server) {
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  return server.address().port;
}

test('all lifecycle PowerShell scripts parse cleanly and enforce least-privilege & canonical identity rules', async () => {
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
  const commonSrc = readFileSync(path.join(winDir, 'Studio-Common.ps1'), 'utf8');
  assert.match(commonSrc, /Test-IsOwnedStudioProcess/);
  assert.match(commonSrc, /CreationDateUtc/);
  assert.doesNotMatch(commonSrc, /\*server\.mjs\*|\*createMonitor\*/);
  const startSrc = readFileSync(path.join(winDir, 'Start-Studio.ps1'), 'utf8');
  assert.match(startSrc, /WindowsBuiltInRole\]::Administrator/);
  assert.match(startSrc, /127\.0\.0\.1/);
  assert.match(startSrc, /Rotate-StudioLog/);
  assert.match(startSrc, /\[switch\]\$Open/);
  const traySrc = readFileSync(path.join(winDir, 'CI-Tray.ps1'), 'utf8');
  assert.match(traySrc, /Restart-Studio\.ps1/);
  assert.match(traySrc, /Stop-Studio\.ps1/);
  const stopSrc = readFileSync(path.join(winDir, 'Stop-Studio.ps1'), 'utf8');
  assert.match(stopSrc, /Test-IsOwnedStudioProcess/);
  assert.doesNotMatch(stopSrc, /\*server\.mjs\*|\*createMonitor\*/);
  const installSrc = readFileSync(path.join(winDir, 'Install-StudioStartup.ps1'), 'utf8');
  assert.match(installSrc, /RunLevel Limited/);
  assert.match(installSrc, /WindowsBuiltInRole\]::Administrator/);
});

test('Install-StudioStartup.ps1 -WhatIf and Uninstall-StudioStartup.ps1 -WhatIf do not register Scheduled Task', async () => {
  const task = 'RepX-Studio-WhatIf-' + randomUUID();
  const install = ['-File',path.join(winDir,'Install-StudioStartup.ps1'),'-TaskName',task,'-WhatIf'];
  if (await isElevatedAdmin()) {
    await assert.rejects(ps(install), /Refusing to register Studio startup task as Administrator/);
    return;
  }
  const check = async () => {
    const {stdout} = await ps(['-Command', `$ErrorActionPreference='Stop'; if (@(Get-ScheduledTask | Where-Object { $_.TaskName -eq '${task}' }).Count) { 'REGISTERED' } else { 'ABSENT' }`]);
    assert.equal(stdout.trim(),'ABSENT');
  };
  await check();
  const {stdout:s1} = await ps(install);
  assert.match(s1,/WHATIF: Register-ScheduledTask/);
  assert.match(s1,/RunLevel=Limited/);
  assert.ok(s1.includes(task));
  await check();
  const {stdout:s2} = await ps(['-File',path.join(winDir,'Uninstall-StudioStartup.ps1'),'-TaskName',task,'-WhatIf']);
  assert.match(s2,/WHATIF: Unregister-ScheduledTask/);
  assert.ok(s2.includes(task));
  await check();
});

test('isolated detached Start -> Status -> duplicate-Start no-op -> Restart -> Stop lifecycle', async () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-studio-life-'));
  const probe = http.createServer();
  const port = await listenLocal(probe);
  await new Promise(resolve=>probe.close(resolve));
  try {
    if (await isElevatedAdmin()) {
      await assert.rejects(ps(['-File',path.join(winDir,'Start-Studio.ps1'),'-Port',String(port),'-DataDir',dataDir]), /Refusing to run Studio as Administrator/);
      return;
    }
    const { stdout: startOut } = await ps([
      '-File', path.join(winDir, 'Start-Studio.ps1'), '-NoBackground',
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
      '-Json', '-SkipTelemetry',
    ]);
    const st = JSON.parse(statusJson.trim());
    assert.equal(st.running, true);
    assert.equal(st.lifecycleState, 'running');
    assert.equal(st.pid, pid1);
    assert.equal(st.ownedByThisStudio, true);
    assert.equal(st.releaseVersion, RELEASE_VERSION);
    assert.equal(path.resolve(st.studioDir).toLowerCase(), path.resolve(studioRoot).toLowerCase());
    assert.equal(existsSync(path.join(dataDir, 'history.sqlite')), true);

    // Duplicate-instance guard: second Start returns ALREADY_RUNNING with same PID
    const { stdout: dupOut } = await ps([
      '-File', path.join(winDir, 'Start-Studio.ps1'), '-NoBackground',
      '-Port', String(port),
      '-DataDir', dataDir,
    ]);
    assert.match(dupOut, new RegExp(`ALREADY_RUNNING PID=${pid1}`));

    // Restart yields healthy new PID
    const { stdout: restartOut } = await ps([
      '-File', path.join(winDir, 'Restart-Studio.ps1'), '-NoBackground',
      '-Port', String(port),
      '-DataDir', dataDir,
    ]);
    assert.match(restartOut, /STARTED PID=\d+/);

    // Stop marks intentional stop in state file
    const { stdout: stopOut } = await ps([
      '-File', path.join(winDir, 'Stop-Studio.ps1'),
      '-Port', String(port),
      '-DataDir', dataDir,
    ]);
    assert.match(stopOut, new RegExp(`STOPPED PORT=${port}`));

    const { stdout: stoppedJson } = await ps([
      '-File', path.join(winDir, 'Get-StudioStatus.ps1'),
      '-Port', String(port),
      '-DataDir', dataDir,
      '-Json', '-SkipTelemetry',
    ]);
    const stopped = JSON.parse(stoppedJson.trim());
    assert.equal(stopped.running, false);
    assert.equal(stopped.lifecycleState, 'stopped_intentionally');
    assert.ok(stopped.stoppedAt);
  } finally {
    if (existsSync(path.join(dataDir,'studio-runtime-'+port+'.json'))) {
      await ps(['-File',path.join(winDir,'Stop-Studio.ps1'),'-Port',String(port),'-DataDir',dataDir]);
    }
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Start-Studio.ps1 and Stop-Studio.ps1 detect port conflict without terminating unrelated node process', async () => {
  if (await isElevatedAdmin()) return;
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-studio-conflict-'));

  const dummy = http.createServer((_req, res) => { res.writeHead(200); res.end('unrelated'); });
  const port = await listenLocal(dummy);
  try {
    await assert.rejects(ps(['-File',path.join(winDir,'Start-Studio.ps1'),'-Port',String(port),'-DataDir',dataDir]), /PORT_CONFLICT/);
    await assert.rejects(ps(['-File',path.join(winDir,'Stop-Studio.ps1'),'-Port',String(port),'-DataDir',dataDir]), /REFUSED_STOP/);

    const { stdout: conflictJson } = await ps([
      '-File', path.join(winDir, 'Get-StudioStatus.ps1'),
      '-Port', String(port),
      '-DataDir', dataDir,
      '-Json', '-SkipTelemetry',
    ]);
    const st = JSON.parse(conflictJson.trim());
    assert.equal(st.running, false);
    assert.equal(st.portConflict, true);
    assert.equal(st.lifecycleState, 'port_conflict');

    const res = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'unrelated');
  } finally {
    dummy.closeAllConnections();
    await new Promise((r) => dummy.close(r));
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('PowerShell stderr line-wrap normalization matches Administrator refusal message with non-zero exit', async () => {
  const err = await ps([
    '-Command',
    "Write-Error \"Refusing to register Studio startup task as `r`nAdministrator. Run as the standard non-administrator user.\"; exit 1",
  ]).then(() => null, e => e);
  assert.ok(err, 'Expected non-zero exit error');
  assert.equal(err.exitCode, 1);
  assert.match(err.message, /Refusing to register Studio startup task as Administrator/);
});
