import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOrchestrationStore } from '../orchestration-store.mjs';
import { TASK_STATES, ALLOWED_TRANSITIONS, applyTransition } from '../state-machine.mjs';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

function makeTask(store, state = 'IDLE') {
  return store.createTask({
    taskId: 'task-1',
    title: 'Implement feature X',
    objective: 'Build and verify X',
    repository: 'muhammadmobeenuk/CI-CD-Studio',
    repoPath: 'D:\\WorkStation\\CI-CD-Studio',
    branch: 'feat/x',
    baseSha: SHA_A,
    currentSha: SHA_A,
    state,
    currentAttemptId: 'att-1',
    attemptCount: 1,
    initialAttempt: { attemptId: 'att-1', attemptNumber: 1, kind: 'implementation', revisionSha: SHA_A },
  });
}

test('state machine defines all 17 required states and enforces valid full lifecycle paths', () => {
  assert.equal(TASK_STATES.length, 17);
  for (const s of ['IDLE', 'IMPLEMENTING', 'HANDOFF', 'VALIDATING', 'AWAITING_APPROVAL', 'APPROVED', 'DELIVERY_AUTHORIZED', 'COMPLETE', 'FAILED', 'REPAIR_AUTHORIZED', 'REPAIRING', 'DISCONNECTED', 'BLOCKED', 'CANCELLED', 'TIMED_OUT', 'RECOVERY_REQUIRED', 'EVIDENCE_STALE']) {
    assert.ok(TASK_STATES.includes(s), `Missing state ${s}`);
  }
  assert.equal(ALLOWED_TRANSITIONS.COMPLETE.size, 0);

  const dir = mkdtempSync(path.join(os.tmpdir(), 'repx-sm-'));
  const dbPath = path.join(dir, 'orch.sqlite');
  let store = createOrchestrationStore(dbPath);
  try {
    makeTask(store, 'IDLE');
    applyTransition(store, { taskId: 'task-1', toState: 'IMPLEMENTING', eventId: 'e1', actor: 'human_operator', occurredAt: '2026-12-10T19:00:01Z' });
    applyTransition(store, { taskId: 'task-1', toState: 'HANDOFF', eventId: 'e2', actor: 'agent_hook', occurredAt: '2026-12-10T19:00:02Z' });
    applyTransition(store, { taskId: 'task-1', toState: 'VALIDATING', eventId: 'e3', actor: 'validation_engine', occurredAt: '2026-12-10T19:00:03Z' });
    applyTransition(store, { taskId: 'task-1', toState: 'FAILED', eventId: 'e4', actor: 'validation_engine', occurredAt: '2026-12-10T19:00:04Z' });
    applyTransition(store, { taskId: 'task-1', toState: 'REPAIR_AUTHORIZED', eventId: 'e5', actor: 'human_operator', occurredAt: '2026-12-10T19:00:05Z' });
    applyTransition(store, { taskId: 'task-1', toState: 'REPAIRING', eventId: 'e6', actor: 'agent_hook', occurredAt: '2026-12-10T19:00:06Z' });
    applyTransition(store, { taskId: 'task-1', toState: 'HANDOFF', eventId: 'e7', actor: 'agent_hook', occurredAt: '2026-12-10T19:00:07Z' });
    applyTransition(store, { taskId: 'task-1', toState: 'VALIDATING', eventId: 'e8', actor: 'validation_engine', occurredAt: '2026-12-10T19:00:08Z' });
    applyTransition(store, {
      taskId: 'task-1',
      toState: 'AWAITING_APPROVAL',
      eventId: 'e9',
      actor: 'validation_engine',
      occurredAt: '2026-12-10T19:00:09Z',
      payload: { allRequiredPassed: true, evidenceDigest: 'd'.repeat(64), validationId: 'val-1' },
    });
    applyTransition(store, {
      taskId: 'task-1',
      toState: 'APPROVED',
      eventId: 'e10',
      actor: 'human_operator',
      occurredAt: '2026-12-10T19:00:10Z',
      payload: { validationId: 'val-1', evidenceDigest: 'd'.repeat(64) },
    });
    // Direct APPROVED -> COMPLETE without delivery authorization & confirmation is forbidden
    assert.throws(
      () => applyTransition(store, { taskId: 'task-1', toState: 'COMPLETE', eventId: 'e-skip-del', actor: 'human_operator', occurredAt: '2026-12-10T19:00:10.500Z' }),
      /Invalid lifecycle transition/
    );
    applyTransition(store, {
      taskId: 'task-1',
      toState: 'DELIVERY_AUTHORIZED',
      eventId: 'e11',
      actor: 'human_operator',
      occurredAt: '2026-12-10T19:00:11Z',
      payload: { localApprovalId: 'appr-1', deliveryApprovalId: 'appr-2' },
    });
    applyTransition(store, {
      taskId: 'task-1',
      toState: 'COMPLETE',
      eventId: 'e12',
      actor: 'human_operator',
      occurredAt: '2026-12-10T19:00:12Z',
      payload: { localApprovalId: 'appr-1', deliveryApprovalId: 'appr-2', deliveryConfirmationId: 'appr-3', deliveryReference: 'https://github.com/org/repo/pull/1' },
    });

    store.close();
    store = createOrchestrationStore(dbPath);
    const task = store.getTask('task-1');
    assert.equal(task.state, 'COMPLETE');
    assert.equal(store.listTransitions('task-1').length, 12);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('state machine rejects duplicate, out-of-order, stale-SHA, invalid, and unauthorized transitions', () => {
  const store = createOrchestrationStore(':memory:');
  try {
    makeTask(store, 'IMPLEMENTING');

    // Agent hook can NEVER approve, complete, authorize repair, or skip straight to AWAITING_APPROVAL
    for (const forbidden of ['AWAITING_APPROVAL', 'APPROVED', 'COMPLETE', 'REPAIR_AUTHORIZED']) {
      assert.throws(
        () => applyTransition(store, { taskId: 'task-1', toState: forbidden, eventId: `bad-${forbidden}`, actor: 'agent_hook' }),
        /not permitted/
      );
    }

    // Invalid jump IMPLEMENTING -> APPROVED directly
    assert.throws(
      () => applyTransition(store, { taskId: 'task-1', toState: 'APPROVED', eventId: 'jump', actor: 'human_operator' }),
      /Invalid lifecycle transition/
    );

    // Stale revision SHA rejected
    assert.throws(
      () => applyTransition(store, { taskId: 'task-1', toState: 'HANDOFF', eventId: 'stale-sha', actor: 'agent_hook', expectedRevisionSha: SHA_B }),
      /Stale or mismatched revision/
    );

    // Valid transition
    applyTransition(store, { taskId: 'task-1', toState: 'HANDOFF', eventId: 'evt-unique', actor: 'agent_hook', occurredAt: '2026-12-10T19:05:00Z' });

    // Duplicate eventId rejected
    assert.throws(
      () => applyTransition(store, { taskId: 'task-1', toState: 'VALIDATING', eventId: 'evt-unique', actor: 'validation_engine', occurredAt: '2026-12-10T19:05:01Z' }),
      /Duplicate state transition event/
    );

    // Out-of-order timestamp rejected
    assert.throws(
      () => applyTransition(store, { taskId: 'task-1', toState: 'VALIDATING', eventId: 'evt-old', actor: 'validation_engine', occurredAt: '2026-12-10T19:04:00Z' }),
      /Out-of-order transition event/
    );

    // AWAITING_APPROVAL cannot be entered without verified evidence
    applyTransition(store, { taskId: 'task-1', toState: 'VALIDATING', eventId: 'evt-val', actor: 'validation_engine', occurredAt: '2026-12-10T19:05:02Z' });
    assert.throws(
      () => applyTransition(store, { taskId: 'task-1', toState: 'AWAITING_APPROVAL', eventId: 'evt-fake-pass', actor: 'validation_engine', occurredAt: '2026-12-10T19:05:03Z', payload: { allRequiredPassed: false } }),
      /verified independent validation evidence/
    );
  } finally {
    store.close();
  }
});
