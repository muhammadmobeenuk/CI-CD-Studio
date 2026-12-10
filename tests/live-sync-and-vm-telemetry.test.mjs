import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { createMonitor } from '../server.mjs';
import { createInfrastructure } from '../infrastructure.mjs';

test('server allows localhost Host, ?refresh=1 with 3s cooldown, and recovers after 502 API failure', async () => {
  let overviewCalls = 0;
  let shouldFail = false;
  let clock = 1_700_000_000_000;
  const server = createMonitor({
    port: 0,
    repository: 'muhammadmobeenuk/RepX-AI',
    historyPath: ':memory:',
    background: false,
    now: () => clock,
    request: async (endpoint) => {
      if (endpoint.includes('/actions/runs?')) {
        overviewCalls++;
        if (shouldFail) throw new Error('GitHub 502');
        return {
          workflow_runs: [
            {
              id: 48127828081,
              run_attempt: 2,
              display_title: 'CI',
              name: 'CI',
              head_branch: 'expert',
              head_sha: '70f756a8f44eb043edf4e97005135129f14f0963',
              status: 'in_progress',
              conclusion: null,
              created_at: new Date(clock - 60000).toISOString(),
              updated_at: new Date(clock).toISOString(),
              event: 'push',
              pull_requests: []
            }
          ]
        };
      }
      if (endpoint.includes('/actions/runners')) {
        return { runners: [{ id: 21, name: 'repx-ci-vm', status: 'online', busy: true, os: 'Linux', labels: [] }] };
      }
      return {};
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const res1 = await fetch(`http://localhost:${port}/api/overview`, {
      headers: { Host: `localhost:${port}`, 'X-RepX-Monitor': '1' }
    });
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.runs[0].id, 48127828081);
    assert.equal(body1.runs[0].run_attempt, 2);
    assert.equal(overviewCalls, 1);

    // First ?refresh=1 triggers refresh; within 3s cooldown, second ?refresh=1 uses cache
    clock += 1000;
    const resFirstRefresh = await fetch(`http://localhost:${port}/api/overview?refresh=1`, {
      headers: { Host: `localhost:${port}`, 'X-RepX-Monitor': '1' }
    });
    assert.equal(resFirstRefresh.status, 200);
    assert.equal(overviewCalls, 2);

    clock += 1000;
    const resCooldown = await fetch(`http://localhost:${port}/api/overview?refresh=1`, {
      headers: { Host: `localhost:${port}`, 'X-RepX-Monitor': '1' }
    });
    assert.equal(resCooldown.status, 200);
    assert.equal(overviewCalls, 2);

    // After 3s cooldown, ?refresh=1 bypasses cache; simulate upstream failure -> 502
    clock += 3000;
    shouldFail = true;
    const resFail = await fetch(`http://localhost:${port}/api/overview?refresh=1`, {
      headers: { Host: `localhost:${port}`, 'X-RepX-Monitor': '1' }
    });
    assert.equal(resFail.status, 502);
    assert.equal(overviewCalls, 3);

    // Next poll recovers cleanly
    shouldFail = false;
    clock += 4000;
    const resRecover = await fetch(`http://localhost:${port}/api/overview?refresh=1`, {
      headers: { Host: `localhost:${port}`, 'X-RepX-Monitor': '1' }
    });
    assert.equal(resRecover.status, 200);
    assert.equal(overviewCalls, 4);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('run-attempt reconciliation and restart recovery preserve distinct attempts without duplicates', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'repx-studio-restart-'));
  const historyPath = path.join(dir, 'history.sqlite');
  let clock = 1_700_000_000_000;
  let phase = 1;

  const makeServer = () =>
    createMonitor({
      port: 0,
      repository: 'muhammadmobeenuk/RepX-AI',
      historyPath,
      background: false,
      now: () => clock,
      request: async (endpoint) => {
        if (endpoint.includes('/actions/runs?')) {
          return {
            workflow_runs: [
              {
                id: 48127828081,
                workflow_id: 417104074,
                run_attempt: phase === 1 ? 1 : 2,
                display_title: 'Backend CI',
                name: 'Backend CI',
                head_branch: 'expert',
                head_sha: '70f756a8f44eb043edf4e97005135129f14f0963',
                status: phase === 1 ? 'completed' : phase === 2 ? 'in_progress' : 'completed',
                conclusion: phase === 1 ? 'cancelled' : phase === 2 ? null : 'success',
                created_at: new Date(clock - 120000).toISOString(),
                updated_at: new Date(clock).toISOString(),
                event: 'push',
                pull_requests: []
              }
            ]
          };
        }
        return { runners: [] };
      }
    });

  try {
    const s1 = makeServer();
    await new Promise((r) => s1.listen(0, '127.0.0.1', r));
    const p1 = s1.address().port;
    await fetch(`http://localhost:${p1}/api/overview`, { headers: { Host: `localhost:${p1}`, 'X-RepX-Monitor': '1' } });
    phase = 2;
    clock += 5000;
    await fetch(`http://localhost:${p1}/api/overview?refresh=1`, { headers: { Host: `localhost:${p1}`, 'X-RepX-Monitor': '1' } });
    phase = 3;
    clock += 5000;
    await fetch(`http://localhost:${p1}/api/overview?refresh=1`, { headers: { Host: `localhost:${p1}`, 'X-RepX-Monitor': '1' } });
    s1.closeAllConnections();
    await new Promise((r) => s1.close(r));

    // Reopen on same SQLite file (restart recovery)
    const s2 = makeServer();
    await new Promise((r) => s2.listen(0, '127.0.0.1', r));
    const p2 = s2.address().port;
    const arc = await fetch(`http://localhost:${p2}/api/archive`, {
      headers: { Host: `localhost:${p2}`, 'X-RepX-Monitor': '1' }
    }).then((r) => r.json());
    s2.closeAllConnections();
    await new Promise((r) => s2.close(r));

    const matching = arc.attempts.filter((a) => a.id === 48127828081);
    assert.equal(matching.length, 2);
    assert.equal(matching.find((a) => a.attempt === 1)?.conclusion, 'cancelled');
    assert.equal(matching.find((a) => a.attempt === 2)?.conclusion, 'success');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('infrastructure computes guestTelemetry and admission states (ready, constrained, unknown)', async () => {
  const readyInfra = createInfrastructure({
    readGuest: async () => ({ vm: null, drive: null, switchTraffic: null }),
    readVmGuest: async () => ({
      state: 'available',
      source: 'ssh-local-vm',
      target: 'ciadmin@172.23.163.46',
      ramTotalBytes: 4 * 1024 ** 3,
      ramAvailableBytes: 2 * 1024 ** 3,
      ramUsedBytes: 2 * 1024 ** 3,
      swapTotalBytes: 4 * 1024 ** 3,
      swapUsedBytes: 128 * 1024 ** 2,
      cpuLoad1: 0.5,
      cpuCount: 2,
      cpuPercent: 25,
      diskTotalBytes: 60 * 1024 ** 3,
      diskFreeBytes: 30 * 1024 ** 3,
      runnerService: 'active',
      oomEvents: 0
    })
  });
  const sReady = await readyInfra.sample({ force: true });
  assert.equal(sReady.guestTelemetry.state, 'available');
  assert.equal(sReady.admission.status, 'ready');

  const constrainedInfra = createInfrastructure({
    readGuest: async () => ({ vm: null, drive: null, switchTraffic: null }),
    readVmGuest: async () => ({
      state: 'available',
      runnerService: 'inactive',
      oomEvents: 1,
      ramTotalBytes: 4 * 1024 ** 3,
      ramAvailableBytes: 2 * 1024 ** 3,
      diskTotalBytes: 60 * 1024 ** 3,
      diskFreeBytes: 30 * 1024 ** 3
    })
  });
  const sConstrained = await constrainedInfra.sample({ force: true });
  assert.equal(sConstrained.admission.status, 'constrained');
  assert.ok(sConstrained.admission.reasons.length >= 2);

  const unknownInfra = createInfrastructure({
    readGuest: async () => ({ vm: null, drive: null, switchTraffic: null }),
    readVmGuest: async () => ({ state: 'unavailable', error: 'SSH down' })
  });
  const sUnknown = await unknownInfra.sample({ force: true });
  assert.equal(sUnknown.guestTelemetry.state, 'unavailable');
  assert.equal(sUnknown.admission.status, 'unknown');
});

test('Host/Origin validation: localhost and 127.0.0.1 allowed; rebinding, cross-origin and mismatches rejected', async () => {
  const server = createMonitor({ port: 0, repository: 'muhammadmobeenuk/RepX-AI', historyPath: ':memory:', background: false, request: async () => ({}) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const { port } = server.address();
    const { request } = await import('node:http');
    const call = (headers) => new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: '/api/session', headers: { 'X-RepX-Monitor': '1', ...headers } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject); req.end();
    });
    assert.equal(await call({ Host: `localhost:${port}`, Origin: `http://localhost:${port}` }), 200);
    assert.equal(await call({ Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}` }), 200);
    assert.equal(await call({ Host: `localhost:${port}` }), 200);
    assert.equal(await call({ Host: `evil.localhost:${port}` }), 403);
    assert.equal(await call({ Host: `127.0.0.1.nip.io:${port}` }), 403);
    assert.equal(await call({ Host: `localhost:${port}`, Origin: 'http://evil.com' }), 403);
    assert.equal(await call({ Host: `localhost:${port}`, Origin: `http://localhost.evil.com:${port}` }), 403);
    assert.equal(await call({ Host: `localhost:${port}`, Origin: `http://127.0.0.1:${port}` }), 403);
    assert.equal(await call({ Host: `localhost:${port}`, 'Sec-Fetch-Site': 'cross-site' }), 403);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});

test('SSH telemetry command is fixed, read-only, strictly host-keyed and time-bounded', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../infrastructure.mjs', import.meta.url), 'utf8');
  const cmdMatch = src.match(/const cmd='([^']*)'/);
  assert.ok(cmdMatch, 'fixed command literal present');
  assert.ok(!cmdMatch[1].includes('${'), 'no interpolation in remote command');
  assert.ok(!/\b(rm|mv|cp|dd|chmod|chown|kill|reboot|shutdown|systemctl (start|stop|restart|enable|disable)|tee|sudo|>\s*[A-Za-z/])/.test(cmdMatch[1].replace(/2>\/dev\/null/g, '')), 'read-only commands only');
  for (const token of ["'StrictHostKeyChecking=yes'", "'BatchMode=yes'", "'ConnectTimeout=3'", 'timeout:6000']) assert.ok(src.includes(token), token);
});
