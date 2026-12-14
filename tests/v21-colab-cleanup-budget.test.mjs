import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  listAllRuntimes,
  verifyRuntimeTermination,
  terminateRuntime,
  RUNTIME_VERIFICATION_OUTCOMES,
} from '../autopilot/account.mjs';
import {
  reserveRun,
  markRuntimeActive,
  markRuntimeReleased,
  settleReservation,
  reconcileRuntimeCleanup,
  getBudgetSummary,
} from '../autopilot/budget.mjs';
import { evaluateExecutionRoute } from '../centre/execution-router.mjs';

function mockRpcSend(handler) {
  return async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : {};
    const method = body?.params?.name || body?.method || '';
    const params = body?.params?.arguments || {};
    const res = await handler(method, params, body.id, url, init);
    if (res instanceof Error) throw res;
    const status = res?.status ?? 200;
    const json = res?.json ? res.json(body.id) : res;
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => JSON.stringify(json),
      json: async () => json,
    };
  };
}

function mcpOk(result) {
  return {
    status: 200,
    json: (id = 1) => ({
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: result,
      },
    }),
  };
}

function mcpErr(code, message, status = 400) {
  return {
    status,
    json: (id = 1) => ({
      jsonrpc: '2.0',
      id,
      error: { code: status, message, data: { reason: code } },
    }),
  };
}

test('listAllRuntimes handles proto3 empty {} and paginated responses', async () => {
  const emptySend = mockRpcSend(async (method) => {
    assert.equal(method, 'list_runtimes');
    return mcpOk({});
  });
  const emptyRes = await listAllRuntimes('tok', emptySend);
  assert.deepEqual(emptyRes.runtimes, []);
  assert.equal(emptyRes.pages, 1);

  const pagedSend = mockRpcSend(async (method, params) => {
    if (!params.pageToken) {
      return mcpOk({ runtimes: [{ name: 'runtimes/user-1' }], nextPageToken: 'p2' });
    }
    return mcpOk({ runtimes: [{ name: 'runtimes/studio-2' }] });
  });
  const pagedRes = await listAllRuntimes('tok', pagedSend);
  assert.equal(pagedRes.pages, 2);
  assert.equal(pagedRes.runtimes.length, 2);
});

test('listAllRuntimes detects pagination loops and malformed responses', async () => {
  const loopSend = mockRpcSend(async () => mcpOk({ runtimes: [], nextPageToken: 'same' }));
  await assert.rejects(() => listAllRuntimes('tok', loopSend), /pagination token loop/i);

  const badSend = mockRpcSend(async () => mcpOk({ runtimes: 'not-an-array' }));
  await assert.rejects(() => listAllRuntimes('tok', badSend), /not an array/i);
});

test('verifyRuntimeTermination distinguishes all outcomes accurately', async () => {
  const id = 'studio-11111111-1111-4111-8111-111111111111';

  // 1. CONFIRMED_TERMINATED: {} from list_runtimes + NOT_FOUND from get_runtime
  const confirmed = await verifyRuntimeTermination(id, 'tok', mockRpcSend(async (m) => {
    if (m === 'list_runtimes') return mcpOk({});
    if (m === 'get_runtime') return mcpErr('NOT_FOUND', 'Requested entity was not found.', 404);
  }));
  assert.equal(confirmed.outcome, RUNTIME_VERIFICATION_OUTCOMES.CONFIRMED_TERMINATED);
  assert.equal(confirmed.verified, true);

  // 2. STILL_ACTIVE
  const active = await verifyRuntimeTermination(id, 'tok', mockRpcSend(async (m) => {
    if (m === 'list_runtimes') return mcpOk({ runtimes: [{ name: 'runtimes/' + id, state: 'STATE_RUNNING' }] });
    if (m === 'get_runtime') return mcpOk({ name: 'runtimes/' + id, state: 'STATE_RUNNING' });
  }));
  assert.equal(active.outcome, RUNTIME_VERIFICATION_OUTCOMES.STILL_ACTIVE);
  assert.equal(active.verified, false);

  // 3. EVENTUAL_CONSISTENCY (absent from list, still in get_runtime)
  const eventual = await verifyRuntimeTermination(id, 'tok', mockRpcSend(async (m) => {
    if (m === 'list_runtimes') return mcpOk({});
    if (m === 'get_runtime') return mcpOk({ name: 'runtimes/' + id, state: 'STATE_RUNNING' });
  }));
  assert.equal(eventual.outcome, RUNTIME_VERIFICATION_OUTCOMES.EVENTUAL_CONSISTENCY);

  // 4. AUTH_FAILURE
  const auth = await verifyRuntimeTermination(id, 'tok', mockRpcSend(async () => mcpErr('UNAUTHENTICATED', 'Invalid token', 401)));
  assert.equal(auth.outcome, RUNTIME_VERIFICATION_OUTCOMES.AUTH_FAILURE);

  // 5. NETWORK_TIMEOUT
  const timeoutErr = new Error('The operation timed out');
  timeoutErr.name = 'TimeoutError';
  const timeout = await verifyRuntimeTermination(id, 'tok', mockRpcSend(async () => timeoutErr));
  assert.equal(timeout.outcome, RUNTIME_VERIFICATION_OUTCOMES.NETWORK_TIMEOUT);
});

test('terminateRuntime protects non-studio user runtimes and confirms studio-* deletion', async () => {
  await assert.rejects(
    () => terminateRuntime('user-personal-runtime', 'tok', mockRpcSend(async () => mcpOk({}))),
    /non-studio user runtime/i
  );

  const id = 'studio-22222222-2222-4222-8222-222222222222';
  const res = await terminateRuntime(id, 'tok', mockRpcSend(async (m) => {
    if (m === 'delete_runtime') return mcpOk({});
    if (m === 'list_runtimes') return mcpOk({});
    if (m === 'get_runtime') return mcpErr('NOT_FOUND', 'Requested entity was not found.', 404);
  }), { verifyDelayMs: 1 });
  assert.equal(res.deleted, true);
  assert.equal(res.verified, true);
  assert.equal(res.outcome, RUNTIME_VERIFICATION_OUTCOMES.CONFIRMED_TERMINATED);
});

test('reconcileRuntimeCleanup preserves failure history, adjusts conservative settlement once, and updates getBudgetSummary', () => {
  const homeDir = mkdtempSync(join(tmpdir(), 'v21-budget-'));
  try {
    const cfg = { units: 10, daily: 0.5, rate: 0.26 };
    const jobId = 'job-reconcile-1';
    const runtimeId = 'studio-33333333-3333-4333-8333-333333333333';

    reserveRun(cfg, jobId, { homeDir, day: '2026-12-14' });
    markRuntimeActive(jobId, { runtimeId, shape: 'SHAPE_HIGHMEM' }, { homeDir, day: '2026-12-14', config: cfg });
    markRuntimeReleased(jobId, runtimeId, { ok: false, error: 'Runtime inventory incomplete.' }, { homeDir, day: '2026-12-14', config: cfg });
    settleReservation(jobId, { durationSeconds: 600, runtimeCreated: true, cleanupUnconfirmed: true, config: cfg }, { homeDir, day: '2026-12-14' });

    const before = getBudgetSummary(cfg, { homeDir, day: '2026-12-14' });
    assert.equal(before.lifecycleState, 'RECOVERY_REQUIRED');
    assert.equal(before.providerBillingAvailable, false);
    assert.equal(before.confirmedProviderConsumption, null);
    assert.equal(before.unconfirmedSettlement.count, 1);

    // 962s at 0.26/hr = 0.069478... -> 0.069478, vs conservative 0.312
    const rec1 = reconcileRuntimeCleanup(runtimeId, { outcome: 'CONFIRMED_TERMINATED', jobId, durationSeconds: 962, config: cfg }, { homeDir, day: '2026-12-14' });
    assert.equal(rec1.reconciled, true);
    assert.equal(rec1.alreadyReconciled, false);
    assert.ok(rec1.settlementDelta < 0, 'negative delta must reduce conservative settlement');

    // Idempotent second call
    const rec2 = reconcileRuntimeCleanup(runtimeId, { outcome: 'CONFIRMED_TERMINATED', jobId, durationSeconds: 962, config: cfg }, { homeDir, day: '2026-12-14' });
    assert.equal(rec2.alreadyReconciled, true);

    const after = getBudgetSummary(cfg, { homeDir, day: '2026-12-14' });
    assert.equal(after.lifecycleState, 'IDLE');
    assert.equal(after.failedCleanups.length, 0);
    assert.equal(after.failedCleanupsHistory.length, 1);
    assert.equal(after.unconfirmedSettlement.count, 0);
    assert.equal(after.estimatedSpentToday, 0.069478);

    // Duplicate settlement is a no-op
    const dupSettle = settleReservation(jobId, { durationSeconds: 962, runtimeCreated: true, config: cfg }, { homeDir, day: '2026-12-14' });
    assert.equal(dupSettle.spent, 0.069478);
  } finally {
    rmSync(homeDir, { recursive: true, force: true });
  }
});

test('listAllRuntimes rejects unexpected keys like { foo: 1 } as MALFORMED_RESPONSE', async () => {
  const badObjSend = mockRpcSend(async () => mcpOk({ foo: 1 }));
  await assert.rejects(() => listAllRuntimes('tok', badObjSend), /unexpected keys/i);
});

test('delayed eventual consistency succeeds on retry with bounded backoff', async () => {
  const id = 'studio-44444444-4444-4444-8444-444444444444';
  let calls = 0;
  const res = await terminateRuntime(id, 'tok', mockRpcSend(async (m) => {
    if (m === 'delete_runtime') return mcpOk({});
    calls++;
    if (calls <= 2) {
      return mcpOk({ runtimes: [{ name: 'runtimes/' + id, state: 'STATE_RUNNING' }] });
    }
    if (m === 'list_runtimes') return mcpOk({});
    if (m === 'get_runtime') return mcpErr('NOT_FOUND', 'Requested entity was not found.', 404);
  }), { maxVerifyChecks: 3, verifyDelayMs: 1 });
  assert.equal(res.verified, true);
  assert.equal(res.outcome, RUNTIME_VERIFICATION_OUTCOMES.CONFIRMED_TERMINATED);
});

test('UTC rollover, failed allocation, and cancellation settle accurately', () => {
  const homeDir = mkdtempSync(join(tmpdir(), 'v21-rollover-'));
  try {
    const cfg = { units: 10, daily: 0.5, rate: 0.26 };
    // Failed allocation (runtimeCreated: false) releases unused reservation
    reserveRun(cfg, 'job-fail-alloc', { homeDir, day: '2026-12-14' });
    const afterFail = settleReservation('job-fail-alloc', { runtimeCreated: false, config: cfg }, { homeDir, day: '2026-12-14' });
    assert.equal(afterFail.spent, 0);
    assert.equal(afterFail.count, 0);

    // UTC rollover: reserved day 1, settled day 2
    reserveRun(cfg, 'job-rollover', { homeDir, day: '2026-12-14' });
    const afterRollover = settleReservation('job-rollover', { durationSeconds: 3600, runtimeCreated: true, config: cfg }, { homeDir, day: '2026-12-15' });
    assert.equal(afterRollover.day, '2026-12-15');
    assert.equal(afterRollover.spent, 0.26);

    // Cancellation with partial duration
    reserveRun(cfg, 'job-cancel', { homeDir, day: '2026-12-16' });
    const afterCancel = settleReservation('job-cancel', { durationSeconds: 180, runtimeCreated: true, cancelled: true, config: cfg }, { homeDir, day: '2026-12-16' });
    assert.equal(afterCancel.spent, 0.013);
  } finally {
    rmSync(homeDir, { recursive: true, force: true });
  }
});

test('centre/execution-router blocks Colab when lifecycleState is RECOVERY_REQUIRED', () => {
  const decision = evaluateExecutionRoute({
    repository: 'muhammadmobeenuk/RepX-AI',
    preference: 'colab',
    authorizedRemote: true,
    colabStatus: { connected: true, shapes: ['SHAPE_HIGHMEM'] },
    budgetSummary: {
      estimatedRemainingDaily: 0.5,
      estimatedRemainingAllowance: 5,
      lifecycleState: 'RECOVERY_REQUIRED',
      failedCleanups: [{ runtimeId: 'studio-123' }],
    },
  });
  assert.match(decision.reason, /recovery required/i);
});
