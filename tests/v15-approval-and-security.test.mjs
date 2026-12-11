import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMonitor, sanitizeLog } from '../server.mjs';

function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' },
  }).trim();
}

function initRepo() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'repx-sec-repo-'));
  git(dir, 'init', '-b', 'main');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.com');
  writeFileSync(path.join(dir, 'app.mjs'), 'export const x = 1;\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-m', 'init');
  git(dir, 'remote', 'add', 'origin', 'https://github.com/muhammadmobeenuk/RepX-AI.git');
  return { dir, sha: git(dir, 'rev-parse', 'HEAD') };
}

test('strengthened sanitizeLog masks Antigravity CSRF, JWT, API keys, and headers', () => {
  const out = sanitizeLog([
    'ANTIGRAVITY_CSRF_TOKEN=tok-123456',
    'x-antigravity-csrf-token: abcdef-header',
    'x-repx-bridge-token: bridge-abc',
    'OPENAI_API_KEY="sk-abcdefghijklmnop123456"',
    'token: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
    'postgresql://admin:supersecret@db.local:5432/app',
  ].join('\n'));
  assert.doesNotMatch(out, /tok-123456|abcdef-header|bridge-abc|abcdefghijklmnop123456|supersecret|dozjgNryP4J3/);
  assert.match(out, /\[REDACTED JWT\]/);
});

test('localhost origin parity works for local controls and secondary repo rejects orchestration', async () => {
  const port = 19111;
  const server = createMonitor({ port, controls: true, historyPath: ':memory:', request: async () => ({ workflow_runs: [], runners: [] }) });
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  try {
    const sess = await (await fetch(`http://localhost:${port}/api/session`, { headers: { Host: `localhost:${port}`, 'X-RepX-Monitor': '1' } })).json();
    assert.ok(sess.nonce);
    // Cancel with localhost origin reaches JSON/param validation (400), NOT 403 origin rejection!
    const res = await fetch(`http://localhost:${port}/api/cancel`, {
      method: 'POST',
      headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'X-RepX-Monitor': '1', 'X-RepX-Session': sess.nonce, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 400);
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
  }

  const port2 = 19112;
  const sec = createMonitor({ port: port2, repository: 'other/repo', historyPath: ':memory:', request: async () => ({ workflow_runs: [], runners: [] }) });
  await new Promise(r => sec.listen(port2, '127.0.0.1', r));
  try {
    const r = await fetch(`http://127.0.0.1:${port2}/api/orchestration/state`, { headers: { 'X-RepX-Monitor': '1' } });
    assert.equal(r.status, 403);
  } finally {
    sec.closeAllConnections();
    await new Promise(r => sec.close(r));
  }
});

test('approval centre enforces token, separates local approval from delivery authorization, and supports emergency stop', async () => {
  const { dir: repoDir, sha } = initRepo();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-appr-data-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  writeFileSync(
    path.join(dataDir, 'gate-profiles', 'fast.json'),
    JSON.stringify({
      id: 'fast',
      name: 'Fast Release Policy Test',
      version: '1.0.0',
      releaseEligible: true,
      gates: [
        { id: 'id', name: 'Identity', category: 'identity', required: true, kind: 'internal_revision_fence' },
        { id: 'deps', name: 'Deps', category: 'dependency', required: true, command: 'node', args: ['-e', 'process.exit(0)'] },
        { id: 'chk', name: 'Syntax', category: 'static', required: true, command: 'node', args: ['--check', 'app.mjs'], commandLabel: 'node --check app.mjs' },
        { id: 'bld', name: 'Build', category: 'build', required: true, command: 'node', args: ['-e', 'process.exit(0)'] },
        { id: 'tst', name: 'Tests', category: 'tests', required: true, command: 'node', args: ['-e', 'process.exit(0)'] },
        { id: 'sec', name: 'Security', category: 'security', required: true, command: 'node', args: ['-e', 'process.exit(0)'] },
      ],
    })
  );
  writeFileSync(
    path.join(dataDir, 'gate-profiles', 'slow.json'),
    JSON.stringify({
      id: 'slow',
      name: 'Slow Test',
      version: '1.0.0',
      gates: [
        { id: 'sleep', name: 'Long Wait', category: 'tests', required: true, command: 'node', args: ['-e', 'setTimeout(() => {}, 30000)'], commandLabel: 'node sleep' },
      ],
    })
  );

  const port = 19113;
  const base = `http://127.0.0.1:${port}`;
  const server = createMonitor({ port, dataDir, historyPath: path.join(dataDir, 'history.sqlite'), request: async () => ({ workflow_runs: [], runners: [] }) });
  await new Promise(r => server.listen(port, '127.0.0.1', r));

  try {
    // Session in read-only mode keeps nonce null for acceptance compatibility
    const sess = await (await fetch(`${base}/api/session`, { headers: { 'X-RepX-Monitor': '1' } })).json();
    assert.equal(sess.nonce, null);

    const state0 = await (await fetch(`${base}/api/orchestration/state`, { headers: { 'X-RepX-Monitor': '1' } })).json();
    assert.ok(state0.token);
    const post = (p, b, tok = state0.token) => fetch(`${base}${p}`, {
      method: 'POST',
      headers: { 'X-RepX-Monitor': '1', Origin: base, 'X-RepX-Orchestration-Token': tok, 'Content-Type': 'application/json' },
      body: JSON.stringify(b),
    });

    // Missing/wrong orchestration token rejected
    assert.equal((await post('/api/orchestration/tasks', { title: 't' }, 'bad-token')).status, 403);

    // Create task -> Handoff -> Validate (wait=true) -> Approve local -> Authorize delivery
    const created = await (await post('/api/orchestration/tasks', {
      title: 'Verify fast repo',
      repoPath: repoDir,
      branch: 'main',
      commitSha: sha,
      gateProfileId: 'fast',
    })).json();
    const taskId = created.task.taskId;
    assert.equal(created.task.state, 'IMPLEMENTING');

    // Cannot skip HANDOFF
    assert.equal((await post('/api/orchestration/validate', { taskId, wait: true, trustedLocalExecution: true })).status, 409);

    const handed = await (await post('/api/orchestration/handoff', { taskId, commitSha: sha })).json();
    assert.equal(handed.task.state, 'HANDOFF');

    const valRes = await (await post('/api/orchestration/validate', { taskId, wait: true, trustedLocalExecution: true })).json();
    assert.equal(valRes.validation.status, 'PASS');
    assert.equal(valRes.validation.releaseEligible, true);
    assert.equal(valRes.task.state, 'AWAITING_APPROVAL');

    // Cannot authorize delivery before local approval
    assert.equal((await post('/api/orchestration/authorize-delivery', { taskId, confirm: `AUTHORIZE DELIVERY ${sha}` })).status, 409);

    // Wrong confirmation rejected
    assert.equal((await post('/api/orchestration/approve', { taskId, commitSha: sha, evidenceDigest: valRes.validation.evidenceDigest, confirm: 'APPROVE wrong' })).status, 400);

    // Local approval succeeds -> APPROVED (still NOT DELIVERY_AUTHORIZED or COMPLETE)
    const approved = await (await post('/api/orchestration/approve', {
      taskId,
      commitSha: sha,
      evidenceDigest: valRes.validation.evidenceDigest,
      confirm: `APPROVE ${sha.slice(0, 12)}`,
    })).json();
    assert.equal(approved.task.state, 'APPROVED');
    assert.equal(approved.approval.scope, 'local_revision');

    // Separate delivery authorization succeeds -> DELIVERY_AUTHORIZED (NOT yet delivered / COMPLETE!)
    const deliveredAuth = await (await post('/api/orchestration/authorize-delivery', {
      taskId,
      confirm: `AUTHORIZE DELIVERY ${sha}`,
    })).json();
    assert.equal(deliveredAuth.task.state, 'DELIVERY_AUTHORIZED');
    assert.equal(deliveredAuth.delivered, false);
    assert.equal(deliveredAuth.approval.scope, 'remote_delivery');

    // Explicit delivery confirmation with execution reference moves DELIVERY_AUTHORIZED -> COMPLETE
    const confirmed = await (await post('/api/orchestration/confirm-delivery', {
      taskId,
      confirm: `CONFIRM DELIVERED ${sha}`,
      deliveryReference: 'https://github.com/muhammadmobeenuk/RepX-AI/pull/42',
    })).json();
    assert.equal(confirmed.task.state, 'COMPLETE');
    assert.equal(confirmed.delivered, true);
    assert.equal(confirmed.approval.scope, 'delivery_confirmed');

    // Emergency stop terminates active slow validation immediately
    const slowTask = (await (await post('/api/orchestration/tasks', {
      title: 'Slow task',
      repoPath: repoDir,
      branch: 'main',
      commitSha: sha,
      gateProfileId: 'slow',
    })).json()).task;
    await post('/api/orchestration/handoff', { taskId: slowTask.taskId, commitSha: sha });
    const started = await post('/api/orchestration/validate', { taskId: slowTask.taskId, trustedLocalExecution: true });
    assert.equal(started.status, 202);

    const estop = await (await post('/api/orchestration/emergency-stop', { reason: 'Operator abort' })).json();
    assert.equal(estop.stoppedValidations.length, 1);
    assert.ok(estop.cancelledTasks.includes(slowTask.taskId));
    assert.equal(estop.manualAgentStopRequired, true);
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('repair-authorize inserts exactly one repair package row per authorization', async () => {
  const { dir: repoDir, sha } = initRepo();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'repx-rep-single-'));
  mkdirSync(path.join(dataDir, 'gate-profiles'), { recursive: true });
  writeFileSync(
    path.join(dataDir, 'gate-profiles', 'failfast.json'),
    JSON.stringify({
      id: 'failfast',
      name: 'Fail Fast',
      version: '1.0.0',
      gates: [
        { id: 'unit', name: 'Unit failure', category: 'tests', required: true, command: 'node', args: ['-e', 'console.error("AssertionError in app.mjs"); process.exit(1);'], commandLabel: 'node fail' },
      ],
    })
  );

  const port = 19114;
  const base = `http://127.0.0.1:${port}`;
  const server = createMonitor({ port, dataDir, historyPath: path.join(dataDir, 'history.sqlite'), request: async () => ({ workflow_runs: [], runners: [] }) });
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  try {
    const state0 = await (await fetch(`${base}/api/orchestration/state`, { headers: { 'X-RepX-Monitor': '1' } })).json();
    const post = (p, b) => fetch(`${base}${p}`, {
      method: 'POST',
      headers: { 'X-RepX-Monitor': '1', Origin: base, 'X-RepX-Orchestration-Token': state0.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(b),
    });

    const t = (await (await post('/api/orchestration/tasks', {
      title: 'Repair single row test',
      repoPath: repoDir,
      branch: 'main',
      commitSha: sha,
      gateProfileId: 'failfast',
    })).json()).task;
    await post('/api/orchestration/handoff', { taskId: t.taskId, commitSha: sha });
    const val = await (await post('/api/orchestration/validate', { taskId: t.taskId, wait: true, trustedLocalExecution: true })).json();
    assert.equal(val.validation.status, 'FAIL');
    assert.equal(val.task.state, 'FAILED');

    const repRes = await (await post('/api/orchestration/repair-authorize', { taskId: t.taskId })).json();
    assert.equal(repRes.task.state, 'REPAIR_AUTHORIZED');
    assert.equal(repRes.repairPackage.dispatchMode, 'manual_handoff');

    const after = await (await fetch(`${base}/api/orchestration/state?taskId=${encodeURIComponent(t.taskId)}`, { headers: { 'X-RepX-Monitor': '1' } })).json();
    assert.equal(after.repairPackages.length, 1);
    assert.equal(after.repairPackages[0].packageId, repRes.repairPackage.packageId);
    assert.equal(after.repairPackages[0].repeatedFailureCount, 0);
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    rmSync(repoDir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});
