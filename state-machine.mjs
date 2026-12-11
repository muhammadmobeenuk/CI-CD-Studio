import { randomUUID } from 'node:crypto';

export const TASK_STATES = Object.freeze([
  'IDLE',
  'IMPLEMENTING',
  'HANDOFF',
  'VALIDATING',
  'AWAITING_APPROVAL',
  'APPROVED',
  'DELIVERY_AUTHORIZED',
  'COMPLETE',
  'FAILED',
  'REPAIR_AUTHORIZED',
  'REPAIRING',
  'DISCONNECTED',
  'BLOCKED',
  'CANCELLED',
  'TIMED_OUT',
  'RECOVERY_REQUIRED',
  'EVIDENCE_STALE',
]);

export const ALLOWED_TRANSITIONS = Object.freeze({
  IDLE: new Set(['IMPLEMENTING', 'CANCELLED']),
  IMPLEMENTING: new Set(['HANDOFF', 'DISCONNECTED', 'BLOCKED', 'CANCELLED', 'TIMED_OUT', 'RECOVERY_REQUIRED']),
  HANDOFF: new Set(['VALIDATING', 'IMPLEMENTING', 'EVIDENCE_STALE', 'CANCELLED', 'RECOVERY_REQUIRED']),
  VALIDATING: new Set(['AWAITING_APPROVAL', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'EVIDENCE_STALE', 'RECOVERY_REQUIRED']),
  AWAITING_APPROVAL: new Set(['APPROVED', 'FAILED', 'EVIDENCE_STALE', 'CANCELLED', 'RECOVERY_REQUIRED']),
  APPROVED: new Set(['DELIVERY_AUTHORIZED', 'EVIDENCE_STALE', 'CANCELLED', 'RECOVERY_REQUIRED']),
  DELIVERY_AUTHORIZED: new Set(['COMPLETE', 'EVIDENCE_STALE', 'CANCELLED', 'RECOVERY_REQUIRED']),
  FAILED: new Set(['REPAIR_AUTHORIZED', 'BLOCKED', 'VALIDATING', 'CANCELLED', 'EVIDENCE_STALE']),
  REPAIR_AUTHORIZED: new Set(['REPAIRING', 'CANCELLED', 'DISCONNECTED', 'BLOCKED', 'RECOVERY_REQUIRED']),
  REPAIRING: new Set(['HANDOFF', 'DISCONNECTED', 'BLOCKED', 'CANCELLED', 'TIMED_OUT', 'RECOVERY_REQUIRED']),
  DISCONNECTED: new Set(['IMPLEMENTING', 'REPAIRING', 'HANDOFF', 'CANCELLED', 'RECOVERY_REQUIRED']),
  BLOCKED: new Set(['IMPLEMENTING', 'REPAIR_AUTHORIZED', 'VALIDATING', 'CANCELLED', 'RECOVERY_REQUIRED', 'EVIDENCE_STALE']),
  TIMED_OUT: new Set(['VALIDATING', 'REPAIR_AUTHORIZED', 'IMPLEMENTING', 'CANCELLED', 'RECOVERY_REQUIRED', 'EVIDENCE_STALE']),
  EVIDENCE_STALE: new Set(['VALIDATING', 'IMPLEMENTING', 'HANDOFF', 'CANCELLED', 'RECOVERY_REQUIRED']),
  RECOVERY_REQUIRED: new Set(['IDLE', 'IMPLEMENTING', 'HANDOFF', 'VALIDATING', 'FAILED', 'CANCELLED']),
  CANCELLED: new Set(['IDLE']),
  COMPLETE: new Set([]),
});

const ACTOR_RESTRICTIONS = Object.freeze({
  agent_hook: new Set(['IMPLEMENTING', 'HANDOFF', 'REPAIRING', 'DISCONNECTED', 'BLOCKED', 'CANCELLED', 'TIMED_OUT']),
  validation_engine: new Set(['VALIDATING', 'AWAITING_APPROVAL', 'FAILED', 'TIMED_OUT', 'CANCELLED', 'EVIDENCE_STALE', 'RECOVERY_REQUIRED']),
  human_operator: new Set(TASK_STATES),
  system_recovery: new Set(['RECOVERY_REQUIRED']),
  system_freshness: new Set(['EVIDENCE_STALE']),
  system_heartbeat: new Set(['DISCONNECTED']),
});

function stateError(message, code, status = 409) {
  return Object.assign(new Error(message), { safe: true, status, code });
}

export function canTransition(fromState, toState) {
  return ALLOWED_TRANSITIONS[fromState]?.has(toState) ?? false;
}

export function applyTransition(store, {
  taskId,
  toState,
  eventType = 'transition',
  eventId = randomUUID(),
  actor = 'human_operator',
  reason = '',
  attemptId = null,
  expectedRevisionSha = null,
  newRevisionSha = null,
  occurredAt = new Date().toISOString(),
  payload = {},
  taskUpdates = {},
} = {}) {
  if (!taskId || typeof taskId !== 'string') throw stateError('Task ID is required', 'INVALID_TASK', 400);
  if (!TASK_STATES.includes(toState)) throw stateError(`Unknown target state: ${toState}`, 'INVALID_STATE', 400);
  if (!Object.hasOwn(ACTOR_RESTRICTIONS, actor)) throw stateError(`Unknown actor: ${actor}`, 'UNAUTHORIZED_ACTOR', 403);
  if (!ACTOR_RESTRICTIONS[actor].has(toState)) {
    throw stateError(`Actor ${actor} is not permitted to transition a task to ${toState}`, 'UNAUTHORIZED_TRANSITION', 403);
  }
  const tsMs = Date.parse(occurredAt);
  if (!Number.isFinite(tsMs)) throw stateError('Invalid transition timestamp', 'INVALID_TIMESTAMP', 400);
  const normalizedTs = new Date(tsMs).toISOString();

  return store.transaction(() => {
    if (store.hasTransitionEvent(eventId)) {
      throw stateError(`Duplicate state transition event: ${eventId}`, 'DUPLICATE_EVENT', 409);
    }

    const task = store.getTask(taskId);
    if (!task) throw stateError(`Task not found: ${taskId}`, 'TASK_NOT_FOUND', 404);

    if (!canTransition(task.state, toState)) {
      throw stateError(`Invalid lifecycle transition ${task.state} -> ${toState}`, 'INVALID_TRANSITION', 409);
    }

    if (expectedRevisionSha && task.currentSha && expectedRevisionSha !== task.currentSha) {
      throw stateError(
        `Stale or mismatched revision: expected ${expectedRevisionSha.slice(0, 12)}, current is ${task.currentSha.slice(0, 12)}`,
        'REVISION_MISMATCH',
        409
      );
    }

    const last = store.lastTransition(taskId);
    if (last && Date.parse(normalizedTs) < Date.parse(last.createdAt)) {
      throw stateError('Out-of-order transition event rejected', 'OUT_OF_ORDER_EVENT', 409);
    }

    // State-specific invariants: never let an agent completion or partial check pass as approved/complete.
    if (toState === 'AWAITING_APPROVAL') {
      if (actor !== 'validation_engine' || payload?.allRequiredPassed !== true || !payload?.evidenceDigest || !payload?.validationId) {
        throw stateError('AWAITING_APPROVAL requires verified independent validation evidence', 'EVIDENCE_REQUIRED', 409);
      }
    }
    if (toState === 'APPROVED') {
      if (actor !== 'human_operator' || !payload?.validationId || !payload?.evidenceDigest || !/^[a-f0-9]{40}$/.test(newRevisionSha || task.currentSha || '')) {
        throw stateError('APPROVED requires explicit human operator authorization bound to verified evidence and commit SHA', 'APPROVAL_REQUIRED', 409);
      }
    }
    if (toState === 'DELIVERY_AUTHORIZED') {
      if (actor !== 'human_operator' || task.state !== 'APPROVED' || !payload?.localApprovalId || !payload?.deliveryApprovalId) {
        throw stateError('DELIVERY_AUTHORIZED requires local approval plus separate delivery authorization', 'DELIVERY_AUTH_REQUIRED', 409);
      }
    }
    if (toState === 'COMPLETE') {
      if (actor !== 'human_operator' || task.state !== 'DELIVERY_AUTHORIZED' || !payload?.localApprovalId || !payload?.deliveryApprovalId || !payload?.deliveryConfirmationId || !String(payload?.deliveryReference || '').trim()) {
        throw stateError('COMPLETE requires local approval, delivery authorization, and explicit delivery confirmation with execution reference', 'DELIVERY_CONFIRMATION_REQUIRED', 409);
      }
    }

    const effectiveRevision = newRevisionSha || task.currentSha || null;
    const effectiveAttempt = attemptId ?? task.currentAttemptId ?? null;

    store.updateTaskFields(taskId, {
      ...taskUpdates,
      state: toState,
      currentSha: effectiveRevision,
      currentAttemptId: effectiveAttempt,
      updatedAt: normalizedTs,
    });

    store.recordTransition({
      taskId,
      attemptId: effectiveAttempt,
      fromState: task.state,
      toState,
      eventType,
      eventId,
      actor,
      reason: String(reason || `${task.state} -> ${toState}`).slice(0, 500),
      revisionSha: effectiveRevision,
      payload,
      createdAt: normalizedTs,
    });

    store.appendAudit({
      category: 'state_machine',
      action: `${task.state}->${toState}`,
      actor,
      taskId,
      revisionSha: effectiveRevision,
      outcome: 'transitioned',
      detail: String(reason || eventType).slice(0, 500),
      createdAt: normalizedTs,
    });

    return {
      task: store.getTask(taskId),
      fromState: task.state,
      toState,
      eventId,
    };
  });
}
