import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOrchestrationStore } from '../orchestration-store.mjs';
import { createAntigravityAdapter, validateLoopbackAddress } from '../antigravity-adapter.mjs';
import { createMonitor } from '../server.mjs';

const SHA = 'c'.repeat(40);
const relayPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../antigravity/hook-relay.mjs');

function runRelay(stdinJson, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [relayPath], { env: { ...process.env, ...env }, windowsHide: true });
    let out = '', err = '';
    child.stdout.on('data', c => { out += c.toString(); });
    child.stderr.on('data', c => { err += c.toString(); });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout: out, stderr: err }));
    child.stdin.end(stdinJson);
  });
}

test('validateLoopbackAddress enforces strict loopback host and valid port', () => {
  assert.equal(validateLoopbackAddress('127.0.0.1:41234'), '127.0.0.1:41234');
  assert.equal(validateLoopbackAddress('localhost:8080'), 'localhost:8080');
  assert.equal(validateLoopbackAddress('https://evil.com:443'), null);
  assert.equal(validateLoopbackAddress('10.0.0.5:8080'), null);
  assert.equal(validateLoopbackAddress('127.0.0.1:99999'), null);
});

test('Stop hook respects fullyIdle=false (withholds HANDOFF), handles quota exhaustion, and never marks COMPLETE', () => {
  let clock = Date.parse('2026-12-10T19:00:00Z');
  const store = createOrchestrationStore(':memory:');
  const adapter = createAntigravityAdapter(store, { now: () => clock });
  try {
    store.createTask({
      taskId: 'task-agy',
      title: 'Fix auth bug',
      objective: 'Fix bug safely',
      repository: 'muhammadmobeenuk/CI-CD-Studio',
      repoPath: 'D:\\WorkStation\\CI-CD-Studio',
      branch: 'feat/v15',
      currentSha: SHA,
      state: 'IMPLEMENTING',
      conversationId: 'conv-123',
      currentAttemptId: 'att-1',
      attemptCount: 1,
      initialAttempt: { attemptId: 'att-1', attemptNumber: 1, revisionSha: SHA, conversationId: 'conv-123' },
    });

    // Background work still active -> fullyIdle=false MUST NOT transition to HANDOFF or COMPLETE
    const partial = adapter.ingestHookEvent({
      hookEventName: 'Stop',
      conversationId: 'conv-123',
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: false,
      executionNum: 0,
    });
    assert.equal(partial.connection.status, 'running_background');
    assert.equal(store.getTask('task-agy').state, 'IMPLEMENTING');
    assert.match(partial.handoffNote, /fullyIdle=false/);

    // Once truly idle -> transitions to HANDOFF (NOT COMPLETE)
    clock += 1000;
    const handoff = adapter.ingestHookEvent({
      hookEventName: 'Stop',
      conversationId: 'conv-123',
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
      executionNum: 1,
    });
    assert.equal(handoff.connection.status, 'idle');
    assert.equal(store.getTask('task-agy').state, 'HANDOFF');
    assert.equal(store.getAttempt('att-1').handoffVerified, true);

    // Quota exhaustion moves active task to BLOCKED
    store.createTask({
      taskId: 'task-quota',
      title: 'Quota test',
      objective: 'Test quota',
      repository: 'muhammadmobeenuk/CI-CD-Studio',
      repoPath: 'D:\\WorkStation\\CI-CD-Studio',
      branch: 'feat/v15',
      currentSha: SHA,
      state: 'IMPLEMENTING',
      conversationId: 'conv-q',
    });
    clock += 1000;
    const quota = adapter.ingestHookEvent({
      hookEventName: 'Stop',
      conversationId: 'conv-q',
      terminationReason: 'MAX_TOKEN_BUDGET_EXCEEDED',
      fullyIdle: true,
    });
    assert.equal(quota.connection.status, 'quota_exhausted');
    assert.equal(store.getTask('task-quota').state, 'BLOCKED');

    // Heartbeat expiry detects DISCONNECTED
    clock += 2000;
    adapter.ingestHookEvent({ hookEventName: 'PreToolUse', conversationId: 'conv-hb', workspacePaths: ['D:\\WorkStation\\CI-CD-Studio'] });
    store.createTask({
      taskId: 'task-hb',
      title: 'Heartbeat task',
      objective: 'Test disconnect',
      repository: 'muhammadmobeenuk/CI-CD-Studio',
      repoPath: 'D:\\WorkStation\\CI-CD-Studio',
      branch: 'feat/v15',
      currentSha: SHA,
      state: 'IMPLEMENTING',
      connectionId: 'agy-conv-hb',
      conversationId: 'conv-hb',
    });
    clock += 130000;
    const disconnected = adapter.checkHeartbeats(120000);
    assert.equal(disconnected.length, 1);
    assert.equal(store.getTask('task-hb').state, 'DISCONNECTED');
    assert.equal(store.getConnection('agy-conv-hb').stateSource, 'inferred');
  } finally {
    store.close();
  }
});

test('ConversationService probe and repair dispatch work against mock loopback LS and fall back cleanly when offline', async () => {
  const lsCalls = [];
  const lsServer = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    lsCalls.push({ url: req.url, csrf: req.headers['x-antigravity-csrf-token'], body: JSON.parse(raw || '{}') });
    if (req.url.endsWith('/GetConversation')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ conversation: { id: 'conv-live', state: { runState: 'RUN_STATE_IDLE' } } }));
      return;
    }
    if (req.url.endsWith('/CreateConversation')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ conversation: { id: 'conv-repair-99', state: { runState: 'RUN_STATE_RUNNING' } } }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise(r => lsServer.listen(0, '127.0.0.1', r));
  const lsPort = lsServer.address().port;
  const store = createOrchestrationStore(':memory:');
  const adapter = createAntigravityAdapter(store);

  try {
    const reg = adapter.registerConnection({
      connectionId: 'agy-live',
      conversationId: 'conv-live',
      projectId: 'proj-1',
      lsAddress: `127.0.0.1:${lsPort}`,
      csrfToken: 'super-secret-csrf-token',
    });
    assert.equal(reg.capabilities.conversationServiceConfigured, true);
    assert.equal(reg.capabilities.resumeExistingConversation, false);
    assert.equal(reg.capabilities.programmaticStop, false);
    assert.doesNotMatch(JSON.stringify(store.listConnections()), /super-secret-csrf-token/);

    const probe = await adapter.probeConnection('agy-live');
    assert.equal(probe.probed, true);
    assert.equal(probe.runState, 'RUN_STATE_IDLE');
    assert.equal(probe.connection.stateSource, 'conversation_service');
    assert.equal(lsCalls[0].csrf, 'super-secret-csrf-token');

    const task = store.createTask({
      taskId: 'task-disp',
      title: 'Repair me',
      objective: 'Fix failing test',
      repository: 'muhammadmobeenuk/CI-CD-Studio',
      repoPath: 'D:\\WorkStation\\CI-CD-Studio',
      branch: 'feat/v15',
      currentSha: SHA,
      state: 'FAILED',
      connectionId: 'agy-live',
      conversationId: 'conv-live',
    });

    const dispatched = await adapter.dispatchRepair({
      task,
      repairPackage: {
        package: {
          taskId: task.taskId,
          revisionSha: SHA,
          taskObjective: task.objective,
          failureClass: 'code',
          failedGates: [{ gateName: 'Unit tests', status: 'FAIL', exitCode: 1 }],
          relevantErrors: ['AssertionError: 1 !== 2'],
          affectedFiles: ['server.mjs'],
        },
      },
    });
    assert.equal(dispatched.mode, 'conversation_service');
    assert.equal(dispatched.dispatched, true);
    assert.equal(dispatched.conversationId, 'conv-repair-99');

    // Manual handoff fallback when disconnected / unconfigured
    const manual = await adapter.dispatchRepair({
      task: { ...task, connectionId: null },
      repairPackage: { package: { taskId: task.taskId, revisionSha: SHA, taskObjective: task.objective, failureClass: 'code', failedGates: [], relevantErrors: [] } },
    });
    assert.equal(manual.mode, 'manual_handoff');
    assert.equal(manual.dispatched, false);
    assert.match(manual.promptText, /UNTRUSTED DIAGNOSTIC EXCERPT/);
  } finally {
    store.close();
    lsServer.closeAllConnections();
    await new Promise(r => lsServer.close(r));
  }
});

test('hook-relay.mjs fails open when Studio is offline and delivers sanitized hook events when Studio is online', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'repx-relay-'));
  const tokenFile = path.join(dir, 'agent-bridge-token');
  writeFileSync(tokenFile, 'bridge-secret-token-123456\n', { mode: 0o600 });

  // 1. Offline fail-open
  const off = await runRelay(JSON.stringify({ hookEventName: 'SessionStart', conversationId: 'c1' }), {
    REPX_STUDIO_PORT: '19877',
    REPX_BRIDGE_TOKEN_FILE: tokenFile,
  });
  assert.equal(off.code, 0);
  assert.equal(off.stdout.trim(), '{}');

  // 2. Online Studio delivery
  const port = 19878;
  const server = createMonitor({
    port,
    historyPath: ':memory:',
    dataDir: dir,
    bridgeToken: 'bridge-secret-token-123456',
    request: async () => ({ workflow_runs: [], runners: [] }),
  });
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  try {
    const on = await runRelay(JSON.stringify({
      hookEventName: 'Stop',
      conversationId: 'conv-relay-1',
      terminationReason: 'ERROR',
      error: 'failed with ghp_123456789012345678901234567890',
      fullyIdle: true,
    }), {
      REPX_STUDIO_PORT: String(port),
      REPX_BRIDGE_TOKEN_FILE: tokenFile,
    });
    assert.equal(on.code, 0);
    assert.deepEqual(JSON.parse(on.stdout), { decision: 'stop' });

    const st = await (await fetch(`http://127.0.0.1:${port}/api/orchestration/state`, { headers: { 'X-RepX-Monitor': '1' } })).json();
    const conn = st.connections.find(c => c.conversationId === 'conv-relay-1');
    assert.ok(conn);
    assert.equal(conn.status, 'error');
    assert.doesNotMatch(conn.lastError, /ghp_123456/);

    const pre = await runRelay(JSON.stringify({
      hookEventName: 'PreToolUse',
      conversationId: 'conv-relay-1',
    }), {
      REPX_STUDIO_PORT: String(port),
      REPX_BRIDGE_TOKEN_FILE: tokenFile,
    });
    assert.equal(pre.code, 0);
    assert.deepEqual(JSON.parse(pre.stdout), { decision: 'allow' });
  } finally {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});
