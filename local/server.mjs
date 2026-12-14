import {readProgress} from '../tools/installation.mjs';
import {reader} from '../centre/snapshot.mjs';
import {accounts} from '../autopilot/health.mjs';
import {lifecycleStatus} from './lifecycle.mjs';
import {profileLayout} from '../autopilot/profile-layout.mjs';
import { status as automationStatus } from '../autopilot/engine.mjs';
import { home as automationHome } from '../autopilot/account.mjs';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { sample, snapshot } from '../scheduler/engine.mjs';
import { RELEASE_VERSION } from '../release-info.mjs';
import { verifyRelease } from '../tools/verify-release.mjs';
import { ALLOWED_AUTOPILOT_POST_PATHS, createDashboardApiHandler, sanitizePayload } from './dashboard-api.mjs';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const appRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));

export function identity() {
  return {
    version: RELEASE_VERSION,
    expectedTests: 443,
    profile: process.env.REPX_STUDIO_PROFILE || 'primary',
    instance: process.env.REPX_DASHBOARD_INSTANCE || null,
    digest: createHash('sha256').update(readFileSync(new URL('../RELEASE-MANIFEST.json', import.meta.url))).digest('hex'),
  };
}

export function assets() {
  const profile=['secondary','third'].includes(process.env.REPX_STUDIO_PROFILE)?process.env.REPX_STUDIO_PROFILE:'primary';
  const personalize=text=>text.replaceAll('PROFILE192',profile).replaceAll('node autopilot/cli.mjs',profile==='primary'?'node autopilot/cli.mjs':'node autopilot/profiles.mjs '+profile)
    .replaceAll('127.0.0.1:8795','127.0.0.1:'+({primary:8795,secondary:8796,third:8797})[profile]);
  const location = appRoot.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const html = read('index.html').replace('value="STUDIO_INSTALL_PATH"', () => 'value="' + location + '"');
  const panels = ['<section class="card sched" id="sched">', '<section class="card" id="cloudPilot">']
    .map(marker => {
      const a = html.indexOf(marker);
      const b = html.indexOf('</section>', a);
      if (a < 0 || b < a) throw Error('Missing orchestration panel');
      return html.slice(a, b + 10);
    })
    .join('\n')
    .replace('<span data-icon="refresh"></span>', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10a8 8 0 1 0-1 6M20 4v6h-6"/></svg>')
    .replace(' style="display:block;overflow-wrap:anywhere"', '');
  const start = html.indexOf('#cloudPilot{');
  const end = html.indexOf('</style>', start);
  if (start < 0 || end < start) throw Error('Missing workspace styles');
  return new Map([
    ['/centre',['text/html; charset=utf-8',read('centre/index.html')]],
    ['/centre.css',['text/css; charset=utf-8',read('centre/style.css')]],
    ['/centre.js',['text/javascript; charset=utf-8',read('centre/ui.js')]],
    ['/', ['text/html; charset=utf-8', personalize(read('local/shell.html')).replace('<!--panels-->', panels)]],
    ['/local.css', ['text/css; charset=utf-8', read('local/shell.css') + '\n' + html.slice(start, end) + '\n' + read('local/premium.css') + '\n' + read('local/operations.css')]],
    ['/local.js', ['text/javascript; charset=utf-8', [personalize(read('local/main.js')), read('frontend/24-colab.js'), read('frontend/25-scheduler.js'), read('local/premium.js'),read('local/operations.js'), 'navigate();'].join('\n;\n')]],
    ['/readiness.mjs', ['text/javascript; charset=utf-8', read('local/readiness.mjs')]],
    ['/favicon.svg', ['image/svg+xml', read('favicon.svg')]],
    ['/RepX-Colab.ipynb', ['application/octet-stream', read('colab/RepX-Colab.ipynb')]],
  ]);
}

export function localServer({ queue = snapshot, load = sample, apiDeps = {} } = {}) {
  const files = assets();
  const centreSnapshot=reader(automationHome);
  const pkg = identity();
  const csrfToken = randomBytes(32).toString('hex');
  const handleApi = createDashboardApiHandler({
    ...apiDeps,
    csrfToken,
    queueSnapshot: queue,
    sampleLoad: load,
    identity: () => pkg,
  });

  const server = createServer(async (req, res) => {
    const boundPort = server.address()?.port;
    const origin = 'http://127.0.0.1:' + boundPort;
    const send = (code, value) => {
      if (res.headersSent) return;
      const headers = { 'Content-Type': 'application/json; charset=utf-8' };
      if (code === 413) headers.Connection = 'close';
      res.writeHead(code, headers);
      res.end(JSON.stringify(value));
    };

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'"
    );

    if (
      'http://' + req.headers.host !== origin ||
      (req.headers.origin && req.headers.origin !== origin) ||
      ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])
    ) {
      return send(403, { error: 'Local only' });
    }

    let urlObj;
    try {
      urlObj = new URL(req.url, origin);
    } catch {
      return send(400, { error: 'Invalid URL' });
    }
    const pathname = urlObj.pathname;

    if (req.method !== 'GET' && !(req.method === 'POST' && ALLOWED_AUTOPILOT_POST_PATHS.has(pathname))) {
      return send(405, { error: 'Read only' });
    }

    if (req.method === 'GET') {
      const asset = files.get(pathname);
      if (asset) {
        if (pathname === '/RepX-Colab.ipynb') {
          res.setHeader('Content-Disposition', 'attachment; filename="RepX-Colab.ipynb"');
        }
        res.writeHead(200, { 'Content-Type': asset[0] });
        return res.end(asset[1]);
      }
    }

    if (req.headers['x-repx-monitor'] !== '1') {
      return send(403, { error: 'Monitor header required' });
    }

    if(req.method==='GET'&&pathname==='/api/centre'){
      try{
        const supervisor=boundPort===profileLayout(pkg.profile).port?await lifecycleStatus({...profileLayout(pkg.profile),home:automationHome}):null;
        let installation=null;
        try{installation=readProgress(automationHome)}catch{installation={step:'Unreadable',checks:[]}}
        return send(200,{...await centreSnapshot(),version:pkg.version,profile:pkg.profile,supervisor,installation});
      }
      catch{return send(503,{error:'Inspect local state and run the offline doctor.'})}
    }
    if (req.method === 'GET' && pathname === '/api/automation') {
      try {
        return send(200, sanitizePayload(automationStatus()));
      } catch {
        return send(503, { error: 'Automation state unavailable' });
      }
    }
    if(req.method==='GET'&&pathname==='/api/studio/profiles'){
      try { const rows=await Promise.all(accounts().map(async a=>({...a,desktop:await lifecycleStatus(profileLayout(a.name))}))); return send(200,{accounts:rows}); } catch { return send(503,{error:'Profile observations unavailable'}); }
    }
    if (req.method === 'GET' && pathname === '/api/package') {
      return send(200, pkg);
    }
    if (req.method === 'GET' && pathname === '/api/local-queue') {
      try {
        const resource = await load();
        return send(200, { ...queue(), resource });
      } catch {
        return send(503, { error: 'Local readings unavailable' });
      }
    }

    if (await handleApi(req, res, urlObj, send)) return;
    return send(404, { error: 'Unknown resource' });
  });

  server.maxConnections = 24;
  server.setTimeout(35000, s => s.destroy());
  return server;
}

function isPidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function isOwnDashboardPidWindows(pid) {
  if (process.platform !== 'win32') return true;
  try {
    const ps = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const out = execFileSync(
      ps,
      ['-NoProfile', '-NonInteractive', '-Command', `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue; if ($p) { "$($p.Name)|$($p.CommandLine)" }`],
      { encoding: 'utf8', windowsHide: true, timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    if (!out) return false;
    return /^node\.exe\|/i.test(out) && /local[\\/]server\.mjs/i.test(out);
  } catch {
    return false;
  }
}

async function probeRunningDashboard(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/package`, {
      headers: { 'X-RepX-Monitor': '1' },
      redirect: 'error',
      signal: AbortSignal.timeout(1200),
    });
    if (!r.ok) return false;
    const data = await r.json();
    return data && typeof data.version === 'string' ? data : null;
  } catch {
    return false;
  }
}

function readPidFile(pidFile) {
  if (!existsSync(pidFile)) return null;
  try {
    const raw = readFileSync(pidFile, 'utf8').trim();
    if (!raw) return null;
    if (/^\d+$/.test(raw)) return { pid: Number(raw), port: 8795 };
    const parsed = JSON.parse(raw);
    if (Number.isSafeInteger(parsed?.pid) && parsed.pid > 0) {
      return {
        pid: parsed.pid,
        port: Number.isSafeInteger(parsed?.port) ? parsed.port : 8795,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function acquirePidLock(pidFile, port) {
  const existing = readPidFile(pidFile);
  const detected=await probeRunningDashboard(existing?.port||port);
  if(detected){
    const wanted=identity();
    if(detected.version!==wanted.version||detected.digest!==wanted.digest||detected.profile!==wanted.profile){
      throw Error('Port '+(existing?.port||port)+' serves Studio '+detected.version+' from another build. This folder is '+wanted.version+'. Let active jobs finish, close the old Studio and reopen START.cmd. No processes were stopped.');
    }
    if(!existing||!isPidAlive(existing.pid))throw Error('A different dashboard already owns this port. Check the profile and installation.');
  }
  if (existing && existing.pid !== process.pid) {
    if (isPidAlive(existing.pid)) {
      if (detected) {
        return { alreadyRunning: true, pid: existing.pid, port: existing.port };
      }
      if (isOwnDashboardPidWindows(existing.pid)) {
        await new Promise(r => setTimeout(r, 400));
        const second=await probeRunningDashboard(existing.port);
        if(second&&second.digest===identity().digest&&second.version===RELEASE_VERSION&&second.profile===identity().profile){
          return { alreadyRunning: true, pid: existing.pid, port: existing.port };
        }
        throw Error(`Dashboard process PID ${existing.pid} is running but not responding on port ${existing.port}.`);
      }
    }
    try {
      unlinkSync(pidFile);
    } catch {
      // Stale lock removed or raced
    }
  }
  return { alreadyRunning: false };
}

export function writePidLock(pidFile, port) {
  mkdirSync(resolve(pidFile, '..'), { recursive: true, mode: 0o700 });
  const temp = `${pidFile}.${randomUUID()}.tmp`;
  const payload = {
    pid: process.pid,
    port,
    startedAt: new Date().toISOString(),
    appDir: appRoot,
  };
  writeFileSync(temp, JSON.stringify(payload, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  renameSync(temp, pidFile);
}

export function releasePidLock(pidFile) {
  const current = readPidFile(pidFile);
  if (current && current.pid === process.pid) {
    try {
      unlinkSync(pidFile);
    } catch {
      // Ignore if already removed
    }
  }
}

function openUrlInBrowser(url) {
  if (process.platform === 'win32') {
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true }, e => {
      if (e) console.log('Open', url);
    });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await verifyRelease();
    if(existsSync(join(profileLayout('primary').home,'checkout-upgrade.json')))throw Error('Checkout upgrade is incomplete. Recover it before launching Studio.');
  } catch (error) {
    console.error('Studio startup stopped:', error.code ? 'Missing or unreadable release file.' : error.message);
    console.error('Keep your files intact. Extract a fresh release into an empty folder or update your clean checkout.');
    process.exit(1);
  }

  const portArg = process.argv.find(a => a.startsWith('--port='));
  const selected=profileLayout(process.env.REPX_STUDIO_PROFILE||'primary');
  const port = portArg ? Number(portArg.slice(7)) : selected.port;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('Invalid port specified.');
    process.exit(1);
  }

  const pidFile = join(automationHome, 'dashboard.pid');
  try {
    const lock = await acquirePidLock(pidFile, port);
    if (lock.alreadyRunning) {
      const runningUrl = `http://127.0.0.1:${lock.port}/`;
      console.log(`RepX Studio ${RELEASE_VERSION} is already running (PID ${lock.pid}) at ${runningUrl}`);
      if (process.argv.includes('--open')) openUrlInBrowser(runningUrl);
      process.exit(0);
    }
  } catch (err) {
    console.error('Could not acquire dashboard lock:', err.message);
    process.exit(1);
  }

  if(existsSync(join(automationHome,'latest.json'))){
    try{const {capture}=await import('../centre/control.mjs');capture(automationHome)}
    catch{console.warn('Startup recovery review unavailable. Inspect diagnostics before running checks.')}
  }
  const server = localServer();
  let shuttingDown = false;
  const shutdown = signal => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\nStopping RepX Studio (${signal})...`);
    releasePidLock(pidFile);
    server.close(() => process.exit(0));
    server.closeIdleConnections?.();
    setTimeout(() => {
      server.closeAllConnections?.();
      process.exit(0);
    }, 2500).unref();
  };

  if(process.argv.includes('--supervised')){
    if(!process.send){console.error('Supervisor IPC required.');process.exit(1)}
    process.on('message', m=>{if(m?.type==='studio-dashboard-stop')shutdown('supervisor')});
    process.on('disconnect',()=>shutdown('supervisor disconnected'));
  }
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('exit', () => releasePidLock(pidFile));

  server.on('error', e => {
    releasePidLock(pidFile);
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is occupied. Close the earlier preview before starting RepX Studio.` : 'Could not start the local dashboard.');
    process.exitCode = 1;
  });

  server.listen(port, '127.0.0.1', () => {
    writePidLock(pidFile, port);
    const url = `http://127.0.0.1:${port}/`;
    console.log('RepX Studio', RELEASE_VERSION, url, '· Ctrl+C to stop');
    if (process.argv.includes('--open')) openUrlInBrowser(url);
  });
}
