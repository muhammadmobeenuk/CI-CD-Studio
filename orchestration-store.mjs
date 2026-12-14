import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { ensureSchemaVersion } from './history.mjs';

const nowIso = () => new Date().toISOString();
const safeJsonParse = (raw, fallback) => {
  if (typeof raw !== 'string' || !raw) return fallback;
  try { return JSON.parse(raw); } catch { return fallback; }
};

export function createOrchestrationStore(filename = ':memory:') {
  if (filename !== ':memory:') {
    mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  }
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS agent_connections (
      connection_id TEXT PRIMARY KEY,
      adapter TEXT NOT NULL,
      conversation_id TEXT,
      project_id TEXT,
      workspace_path TEXT,
      model_name TEXT,
      status TEXT NOT NULL,
      state_source TEXT NOT NULL,
      capabilities_json TEXT NOT NULL,
      last_heartbeat_at TEXT,
      last_event_at TEXT,
      registered_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_error TEXT
    );

    CREATE TABLE IF NOT EXISTS tasks (
      task_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      objective TEXT NOT NULL,
      repository TEXT NOT NULL,
      repo_path TEXT NOT NULL,
      branch TEXT NOT NULL,
      base_sha TEXT,
      current_sha TEXT,
      state TEXT NOT NULL,
      current_attempt_id TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      repair_count INTEGER NOT NULL DEFAULT 0,
      max_repairs INTEGER NOT NULL DEFAULT 3,
      connection_id TEXT,
      conversation_id TEXT,
      acceptance_criteria_json TEXT NOT NULL DEFAULT '[]',
      constraints_json TEXT NOT NULL DEFAULT '[]',
      gate_profile_id TEXT NOT NULL DEFAULT 'ci-cd-studio',
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_attempts (
      attempt_id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
      attempt_number INTEGER NOT NULL,
      kind TEXT NOT NULL,
      revision_sha TEXT,
      branch TEXT,
      worktree_path TEXT,
      conversation_id TEXT,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      handoff_verified INTEGER NOT NULL DEFAULT 0,
      evidence_digest TEXT,
      failure_fingerprint TEXT
    );

    CREATE TABLE IF NOT EXISTS state_transitions (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
      attempt_id TEXT,
      from_state TEXT NOT NULL,
      to_state TEXT NOT NULL,
      event_type TEXT NOT NULL,
      event_id TEXT UNIQUE NOT NULL,
      actor TEXT NOT NULL,
      reason TEXT NOT NULL,
      revision_sha TEXT,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS validation_runs (
      validation_id TEXT PRIMARY KEY,
      task_id TEXT,
      attempt_id TEXT,
      repository TEXT NOT NULL,
      repo_path TEXT NOT NULL,
      branch TEXT NOT NULL,
      commit_sha TEXT NOT NULL,
      snapshot_id TEXT NOT NULL,
      worktree_path TEXT,
      gate_config_version TEXT NOT NULL,
      environment_json TEXT NOT NULL,
      status TEXT NOT NULL,
      evidence_digest TEXT,
      invalidated_reason TEXT,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      observed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS validation_gates (
      gate_run_id TEXT PRIMARY KEY,
      validation_id TEXT NOT NULL REFERENCES validation_runs(validation_id) ON DELETE CASCADE,
      gate_id TEXT NOT NULL,
      gate_name TEXT NOT NULL,
      category TEXT NOT NULL,
      required INTEGER NOT NULL DEFAULT 1,
      command_label TEXT NOT NULL,
      status TEXT NOT NULL,
      exit_code INTEGER,
      duration_ms INTEGER,
      started_at TEXT,
      completed_at TEXT,
      output_excerpt TEXT,
      output_sha256 TEXT,
      affected_files_json TEXT NOT NULL DEFAULT '[]',
      failure_class TEXT
    );

    CREATE TABLE IF NOT EXISTS repair_packages (
      package_id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
      attempt_id TEXT,
      validation_id TEXT NOT NULL,
      revision_sha TEXT NOT NULL,
      failure_class TEXT NOT NULL,
      failure_fingerprint TEXT NOT NULL,
      repeated_failure_count INTEGER NOT NULL DEFAULT 0,
      escalated INTEGER NOT NULL DEFAULT 0,
      package_json TEXT NOT NULL,
      dispatch_mode TEXT NOT NULL,
      dispatched_conversation_id TEXT,
      authorized_by TEXT NOT NULL,
      authorized_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approvals (
      approval_id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
      attempt_id TEXT,
      validation_id TEXT NOT NULL,
      scope TEXT NOT NULL,
      decision TEXT NOT NULL,
      repository TEXT NOT NULL,
      branch TEXT NOT NULL,
      commit_sha TEXT NOT NULL,
      evidence_digest TEXT NOT NULL,
      gate_config_version TEXT NOT NULL,
      note TEXT,
      actor TEXT NOT NULL,
      created_at TEXT NOT NULL,
      invalidated_at TEXT,
      invalidated_reason TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      action TEXT NOT NULL,
      actor TEXT NOT NULL,
      task_id TEXT,
      revision_sha TEXT,
      outcome TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_state ON tasks(state, updated_at);
    CREATE INDEX IF NOT EXISTS idx_transitions_task ON state_transitions(task_id, seq);
    CREATE INDEX IF NOT EXISTS idx_validations_task ON validation_runs(task_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_gates_val ON validation_gates(validation_id);
    CREATE INDEX IF NOT EXISTS idx_approvals_task ON approvals(task_id, scope, created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_seq ON audit_log(seq);
  `);

  function hasColumn(table, column) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    return cols.some(c => c.name === column);
  }

  const schemaVersion = ensureSchemaVersion(db, 'orchestration', 3, () => {
    if (!hasColumn('validation_runs', 'gate_config_digest')) {
      db.exec('ALTER TABLE validation_runs ADD COLUMN gate_config_digest TEXT');
    }
    if (!hasColumn('validation_runs', 'execution_mode')) {
      db.exec('ALTER TABLE validation_runs ADD COLUMN execution_mode TEXT');
    }
    if (!hasColumn('validation_runs', 'release_eligible')) {
      db.exec('ALTER TABLE validation_runs ADD COLUMN release_eligible INTEGER NOT NULL DEFAULT 0');
    }
    if (!hasColumn('validation_runs', 'duration_ms')) {
      db.exec('ALTER TABLE validation_runs ADD COLUMN duration_ms INTEGER');
    }
    if (!hasColumn('validation_runs', 'cleanup_status')) {
      db.exec('ALTER TABLE validation_runs ADD COLUMN cleanup_status TEXT');
    }
    if (!hasColumn('validation_runs', 'test_summary_json')) {
      db.exec('ALTER TABLE validation_runs ADD COLUMN test_summary_json TEXT');
    }
    if (!hasColumn('validation_runs', 'gate_summary_json')) {
      db.exec('ALTER TABLE validation_runs ADD COLUMN gate_summary_json TEXT');
    }
    if (!hasColumn('validation_runs', 'log_dir')) {
      db.exec('ALTER TABLE validation_runs ADD COLUMN log_dir TEXT');
    }
    if (!hasColumn('validation_gates', 'log_path')) {
      db.exec('ALTER TABLE validation_gates ADD COLUMN log_path TEXT');
    }
    if (!hasColumn('validation_gates', 'test_summary_json')) {
      db.exec('ALTER TABLE validation_gates ADD COLUMN test_summary_json TEXT');
    }
    if (!hasColumn('validation_gates', 'failing_assertions_json')) {
      db.exec("ALTER TABLE validation_gates ADD COLUMN failing_assertions_json TEXT NOT NULL DEFAULT '[]'");
    }
    if (!hasColumn('approvals', 'gate_config_digest')) {
      db.exec('ALTER TABLE approvals ADD COLUMN gate_config_digest TEXT');
    }
    if (!hasColumn('repair_packages', 'dispatch_status')) {
      db.exec("ALTER TABLE repair_packages ADD COLUMN dispatch_status TEXT NOT NULL DEFAULT 'pending'");
    }
    if (!hasColumn('repair_packages', 'claim_key')) {
      db.exec('ALTER TABLE repair_packages ADD COLUMN claim_key TEXT');
    }
    if (!hasColumn('repair_packages', 'dispatch_error')) {
      db.exec('ALTER TABLE repair_packages ADD COLUMN dispatch_error TEXT');
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_repair_claim ON repair_packages(claim_key) WHERE claim_key IS NOT NULL');
  });

  let txDepth = 0;
  function transaction(fn) {
    const outer = txDepth === 0;
    if (outer) db.exec('BEGIN IMMEDIATE');
    txDepth++;
    try {
      const res = fn();
      txDepth--;
      if (outer) db.exec('COMMIT');
      return res;
    } catch (e) {
      txDepth--;
      if (outer) {
        try { db.exec('ROLLBACK'); } catch {}
      }
      throw e;
    }
  }

  function prune() {
    db.exec(`
      DELETE FROM audit_log WHERE seq IN (SELECT seq FROM audit_log ORDER BY seq DESC LIMIT -1 OFFSET 5000);
      DELETE FROM state_transitions WHERE seq IN (SELECT seq FROM state_transitions ORDER BY seq DESC LIMIT -1 OFFSET 5000);
    `);
  }

  const mapConnection = r => r ? ({
    connectionId: r.connection_id,
    adapter: r.adapter,
    conversationId: r.conversation_id,
    projectId: r.project_id,
    workspacePath: r.workspace_path,
    modelName: r.model_name,
    status: r.status,
    stateSource: r.state_source,
    capabilities: safeJsonParse(r.capabilities_json, {}),
    lastHeartbeatAt: r.last_heartbeat_at,
    lastEventAt: r.last_event_at,
    registeredAt: r.registered_at,
    updatedAt: r.updated_at,
    lastError: r.last_error,
  }) : null;

  const mapTask = r => r ? ({
    taskId: r.task_id,
    title: r.title,
    objective: r.objective,
    repository: r.repository,
    repoPath: r.repo_path,
    branch: r.branch,
    baseSha: r.base_sha,
    currentSha: r.current_sha,
    state: r.state,
    currentAttemptId: r.current_attempt_id,
    attemptCount: r.attempt_count,
    repairCount: r.repair_count,
    maxRepairs: r.max_repairs,
    connectionId: r.connection_id,
    conversationId: r.conversation_id,
    acceptanceCriteria: safeJsonParse(r.acceptance_criteria_json, []),
    constraints: safeJsonParse(r.constraints_json, []),
    gateProfileId: r.gate_profile_id,
    lastError: r.last_error,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }) : null;

  const mapAttempt = r => r ? ({
    attemptId: r.attempt_id,
    taskId: r.task_id,
    attemptNumber: r.attempt_number,
    kind: r.kind,
    revisionSha: r.revision_sha,
    branch: r.branch,
    worktreePath: r.worktree_path,
    conversationId: r.conversation_id,
    status: r.status,
    startedAt: r.started_at,
    completedAt: r.completed_at,
    handoffVerified: !!r.handoff_verified,
    evidenceDigest: r.evidence_digest,
    failureFingerprint: r.failure_fingerprint,
  }) : null;

  const mapTransition = r => ({
    seq: r.seq,
    taskId: r.task_id,
    attemptId: r.attempt_id,
    fromState: r.from_state,
    toState: r.to_state,
    eventType: r.event_type,
    eventId: r.event_id,
    actor: r.actor,
    reason: r.reason,
    revisionSha: r.revision_sha,
    payload: safeJsonParse(r.payload_json, {}),
    createdAt: r.created_at,
  });

  const mapGate = r => ({
    gateRunId: r.gate_run_id,
    validationId: r.validation_id,
    gateId: r.gate_id,
    gateName: r.gate_name,
    category: r.category,
    required: !!r.required,
    commandLabel: r.command_label,
    status: r.status,
    exitCode: r.exit_code,
    durationMs: r.duration_ms,
    startedAt: r.started_at,
    completedAt: r.completed_at,
    outputExcerpt: r.output_excerpt,
    outputSha256: r.output_sha256,
    affectedFiles: safeJsonParse(r.affected_files_json, []),
    failureClass: r.failure_class,
    logPath: r.log_path || null,
    testSummary: safeJsonParse(r.test_summary_json, null),
    failingAssertions: safeJsonParse(r.failing_assertions_json, []),
  });

  const mapValidation = r => r ? ({
    validationId: r.validation_id,
    taskId: r.task_id,
    attemptId: r.attempt_id,
    repository: r.repository,
    repoPath: r.repo_path,
    branch: r.branch,
    commitSha: r.commit_sha,
    snapshotId: r.snapshot_id,
    worktreePath: r.worktree_path,
    gateConfigVersion: r.gate_config_version,
    gateConfigDigest: r.gate_config_digest || null,
    executionMode: r.execution_mode || null,
    releaseEligible: !!r.release_eligible,
    environment: safeJsonParse(r.environment_json, {}),
    status: r.status,
    evidenceDigest: r.evidence_digest,
    invalidatedReason: r.invalidated_reason,
    durationMs: r.duration_ms ?? null,
    cleanupStatus: r.cleanup_status || null,
    testSummary: safeJsonParse(r.test_summary_json, null),
    gateSummary: safeJsonParse(r.gate_summary_json, null),
    logDir: r.log_dir || null,
    startedAt: r.started_at,
    completedAt: r.completed_at,
    observedAt: r.observed_at,
    gates: db.prepare('SELECT * FROM validation_gates WHERE validation_id=? ORDER BY rowid ASC').all(r.validation_id).map(mapGate),
  }) : null;

  const mapRepair = r => ({
    packageId: r.package_id,
    taskId: r.task_id,
    attemptId: r.attempt_id,
    validationId: r.validation_id,
    revisionSha: r.revision_sha,
    failureClass: r.failure_class,
    failureFingerprint: r.failure_fingerprint,
    repeatedFailureCount: r.repeated_failure_count,
    escalated: !!r.escalated,
    package: safeJsonParse(r.package_json, {}),
    dispatchMode: r.dispatch_mode,
    dispatchStatus: r.dispatch_status || 'pending',
    claimKey: r.claim_key || null,
    dispatchedConversationId: r.dispatched_conversation_id,
    dispatchError: r.dispatch_error || null,
    authorizedBy: r.authorized_by,
    authorizedAt: r.authorized_at,
    createdAt: r.created_at,
  });

  const mapApproval = r => ({
    approvalId: r.approval_id,
    taskId: r.task_id,
    attemptId: r.attempt_id,
    validationId: r.validation_id,
    scope: r.scope,
    decision: r.decision,
    repository: r.repository,
    branch: r.branch,
    commitSha: r.commit_sha,
    evidenceDigest: r.evidence_digest,
    gateConfigVersion: r.gate_config_version,
    gateConfigDigest: r.gate_config_digest || null,
    note: r.note,
    actor: r.actor,
    createdAt: r.created_at,
    invalidatedAt: r.invalidated_at,
    invalidatedReason: r.invalidated_reason,
  });

  const mapAudit = r => ({
    seq: r.seq,
    category: r.category,
    action: r.action,
    actor: r.actor,
    taskId: r.task_id,
    revisionSha: r.revision_sha,
    outcome: r.outcome,
    detail: r.detail,
    createdAt: r.created_at,
  });

  function appendAudit({ category, action, actor = 'system', taskId = null, revisionSha = null, outcome = 'ok', detail = '', createdAt = nowIso() }) {
    return transaction(() => {
      db.prepare('INSERT INTO audit_log(category, action, actor, task_id, revision_sha, outcome, detail, created_at) VALUES(?,?,?,?,?,?,?,?)').run(
        String(category).slice(0, 60),
        String(action).slice(0, 80),
        String(actor).slice(0, 80),
        taskId ? String(taskId).slice(0, 80) : null,
        revisionSha ? String(revisionSha).slice(0, 80) : null,
        String(outcome).slice(0, 40),
        String(detail).slice(0, 1000),
        createdAt
      );
      prune();
    });
  }

  return {
    schemaVersion,
    db,
    transaction,
    appendAudit,

    listAudit(limit = 200) {
      return db.prepare('SELECT * FROM audit_log ORDER BY seq DESC LIMIT ?').all(Math.min(1000, Math.max(1, limit))).map(mapAudit);
    },

    upsertConnection(conn) {
      const t = nowIso();
      const id = conn.connectionId || randomUUID();
      return transaction(() => {
        const existing = db.prepare('SELECT * FROM agent_connections WHERE connection_id=?').get(id);
        const registeredAt = existing?.registered_at || conn.registeredAt || t;
        db.prepare(`
          INSERT INTO agent_connections(connection_id, adapter, conversation_id, project_id, workspace_path, model_name, status, state_source, capabilities_json, last_heartbeat_at, last_event_at, registered_at, updated_at, last_error)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(connection_id) DO UPDATE SET
            adapter=excluded.adapter,
            conversation_id=excluded.conversation_id,
            project_id=excluded.project_id,
            workspace_path=excluded.workspace_path,
            model_name=excluded.model_name,
            status=excluded.status,
            state_source=excluded.state_source,
            capabilities_json=excluded.capabilities_json,
            last_heartbeat_at=excluded.last_heartbeat_at,
            last_event_at=excluded.last_event_at,
            updated_at=excluded.updated_at,
            last_error=excluded.last_error
        `).run(
          id,
          conn.adapter || existing?.adapter || 'antigravity',
          conn.conversationId ?? existing?.conversation_id ?? null,
          conn.projectId ?? existing?.project_id ?? null,
          conn.workspacePath ?? existing?.workspace_path ?? null,
          conn.modelName ?? existing?.model_name ?? null,
          conn.status || existing?.status || 'registered',
          conn.stateSource || existing?.state_source || 'unavailable',
          JSON.stringify(conn.capabilities ?? safeJsonParse(existing?.capabilities_json, {})),
          conn.lastHeartbeatAt !== undefined ? conn.lastHeartbeatAt : (existing?.last_heartbeat_at ?? null),
          conn.lastEventAt !== undefined ? conn.lastEventAt : (existing?.last_event_at ?? null),
          registeredAt,
          conn.updatedAt || t,
          conn.lastError !== undefined ? conn.lastError : (existing?.last_error ?? null)
        );
        return mapConnection(db.prepare('SELECT * FROM agent_connections WHERE connection_id=?').get(id));
      });
    },

    getConnection(connectionId) {
      return mapConnection(db.prepare('SELECT * FROM agent_connections WHERE connection_id=?').get(connectionId));
    },

    findConnectionByConversation(conversationId) {
      if (!conversationId) return null;
      return mapConnection(db.prepare('SELECT * FROM agent_connections WHERE conversation_id=? ORDER BY updated_at DESC LIMIT 1').get(conversationId));
    },

    listConnections() {
      return db.prepare('SELECT * FROM agent_connections ORDER BY updated_at DESC').all().map(mapConnection);
    },

    createTask(input) {
      const t = input.createdAt || nowIso();
      const taskId = input.taskId || `task-${randomUUID().slice(0, 12)}`;
      return transaction(() => {
        db.prepare(`
          INSERT INTO tasks(task_id, title, objective, repository, repo_path, branch, base_sha, current_sha, state, current_attempt_id, attempt_count, repair_count, max_repairs, connection_id, conversation_id, acceptance_criteria_json, constraints_json, gate_profile_id, last_error, created_at, updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        `).run(
          taskId,
          String(input.title || 'Untitled engineering task').slice(0, 200),
          String(input.objective || '').slice(0, 4000),
          String(input.repository || 'muhammadmobeenuk/RepX-AI'),
          String(input.repoPath || ''),
          String(input.branch || 'main'),
          input.baseSha || null,
          input.currentSha || input.baseSha || null,
          input.state || 'IDLE',
          input.currentAttemptId || null,
          input.attemptCount ?? 0,
          input.repairCount ?? 0,
          input.maxRepairs ?? 3,
          input.connectionId || null,
          input.conversationId || null,
          JSON.stringify(Array.isArray(input.acceptanceCriteria) ? input.acceptanceCriteria : []),
          JSON.stringify(Array.isArray(input.constraints) ? input.constraints : []),
          String(input.gateProfileId || 'ci-cd-studio'),
          input.lastError || null,
          t,
          t
        );
        if (input.initialAttempt) {
          db.prepare(`
            INSERT INTO task_attempts(attempt_id, task_id, attempt_number, kind, revision_sha, branch, worktree_path, conversation_id, status, started_at, completed_at, handoff_verified, evidence_digest, failure_fingerprint)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          `).run(
            input.initialAttempt.attemptId,
            taskId,
            input.initialAttempt.attemptNumber ?? 1,
            input.initialAttempt.kind || 'implementation',
            input.initialAttempt.revisionSha || input.currentSha || input.baseSha || null,
            input.initialAttempt.branch || input.branch || null,
            input.initialAttempt.worktreePath || null,
            input.initialAttempt.conversationId || input.conversationId || null,
            input.initialAttempt.status || 'active',
            t,
            null,
            0,
            null,
            null
          );
        }
        return mapTask(db.prepare('SELECT * FROM tasks WHERE task_id=?').get(taskId));
      });
    },

    getTask(taskId) {
      return mapTask(db.prepare('SELECT * FROM tasks WHERE task_id=?').get(taskId));
    },

    listTasks(limit = 50) {
      return db.prepare('SELECT * FROM tasks ORDER BY updated_at DESC LIMIT ?').all(Math.min(200, Math.max(1, limit))).map(mapTask);
    },

    updateTaskFields(taskId, fields) {
      const colMap = {
        title: 'title',
        objective: 'objective',
        repository: 'repository',
        repoPath: 'repo_path',
        branch: 'branch',
        baseSha: 'base_sha',
        currentSha: 'current_sha',
        state: 'state',
        currentAttemptId: 'current_attempt_id',
        attemptCount: 'attempt_count',
        repairCount: 'repair_count',
        maxRepairs: 'max_repairs',
        connectionId: 'connection_id',
        conversationId: 'conversation_id',
        gateProfileId: 'gate_profile_id',
        lastError: 'last_error',
        updatedAt: 'updated_at',
      };
      const entries = Object.entries(fields).filter(([k]) => Object.hasOwn(colMap, k));
      if (!entries.some(([k]) => k === 'updatedAt')) entries.push(['updatedAt', nowIso()]);
      const sql = `UPDATE tasks SET ${entries.map(([k]) => `${colMap[k]}=?`).join(', ')} WHERE task_id=?`;
      return transaction(() => {
        db.prepare(sql).run(...entries.map(([, v]) => v), taskId);
        return mapTask(db.prepare('SELECT * FROM tasks WHERE task_id=?').get(taskId));
      });
    },

    createAttempt(attempt) {
      const t = attempt.startedAt || nowIso();
      const attemptId = attempt.attemptId || `att-${randomUUID().slice(0, 12)}`;
      return transaction(() => {
        db.prepare(`
          INSERT INTO task_attempts(attempt_id, task_id, attempt_number, kind, revision_sha, branch, worktree_path, conversation_id, status, started_at, completed_at, handoff_verified, evidence_digest, failure_fingerprint)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        `).run(
          attemptId,
          attempt.taskId,
          attempt.attemptNumber,
          attempt.kind || 'implementation',
          attempt.revisionSha || null,
          attempt.branch || null,
          attempt.worktreePath || null,
          attempt.conversationId || null,
          attempt.status || 'active',
          t,
          attempt.completedAt || null,
          attempt.handoffVerified ? 1 : 0,
          attempt.evidenceDigest || null,
          attempt.failureFingerprint || null
        );
        return mapAttempt(db.prepare('SELECT * FROM task_attempts WHERE attempt_id=?').get(attemptId));
      });
    },

    getAttempt(attemptId) {
      return mapAttempt(db.prepare('SELECT * FROM task_attempts WHERE attempt_id=?').get(attemptId));
    },

    listAttempts(taskId) {
      return db.prepare('SELECT * FROM task_attempts WHERE task_id=? ORDER BY attempt_number DESC, started_at DESC').all(taskId).map(mapAttempt);
    },

    updateAttempt(attemptId, fields) {
      const colMap = {
        revisionSha: 'revision_sha',
        branch: 'branch',
        worktreePath: 'worktree_path',
        conversationId: 'conversation_id',
        status: 'status',
        completedAt: 'completed_at',
        handoffVerified: 'handoff_verified',
        evidenceDigest: 'evidence_digest',
        failureFingerprint: 'failure_fingerprint',
      };
      const entries = Object.entries(fields).filter(([k]) => Object.hasOwn(colMap, k));
      if (!entries.length) return this.getAttempt(attemptId);
      const sql = `UPDATE task_attempts SET ${entries.map(([k]) => `${colMap[k]}=?`).join(', ')} WHERE attempt_id=?`;
      return transaction(() => {
        db.prepare(sql).run(...entries.map(([k, v]) => (k === 'handoffVerified' ? (v ? 1 : 0) : v)), attemptId);
        return mapAttempt(db.prepare('SELECT * FROM task_attempts WHERE attempt_id=?').get(attemptId));
      });
    },

    recordTransition(tr) {
      return transaction(() => {
        db.prepare(`
          INSERT INTO state_transitions(task_id, attempt_id, from_state, to_state, event_type, event_id, actor, reason, revision_sha, payload_json, created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?)
        `).run(
          tr.taskId,
          tr.attemptId || null,
          tr.fromState,
          tr.toState,
          tr.eventType,
          tr.eventId,
          tr.actor,
          tr.reason,
          tr.revisionSha || null,
          JSON.stringify(tr.payload || {}),
          tr.createdAt || nowIso()
        );
        prune();
      });
    },

    hasTransitionEvent(eventId) {
      return !!db.prepare('SELECT 1 FROM state_transitions WHERE event_id=?').get(eventId);
    },

    lastTransition(taskId) {
      const r = db.prepare('SELECT * FROM state_transitions WHERE task_id=? ORDER BY seq DESC LIMIT 1').get(taskId);
      return r ? mapTransition(r) : null;
    },

    listTransitions(taskId = null, limit = 100) {
      const lim = Math.min(500, Math.max(1, limit));
      const rows = taskId
        ? db.prepare('SELECT * FROM state_transitions WHERE task_id=? ORDER BY seq DESC LIMIT ?').all(taskId, lim)
        : db.prepare('SELECT * FROM state_transitions ORDER BY seq DESC LIMIT ?').all(lim);
      return rows.map(mapTransition);
    },

    createValidationRun(run) {
      const t = run.startedAt || nowIso();
      return transaction(() => {
        db.prepare(`
          INSERT INTO validation_runs(validation_id, task_id, attempt_id, repository, repo_path, branch, commit_sha, snapshot_id, worktree_path, gate_config_version, gate_config_digest, execution_mode, release_eligible, environment_json, status, evidence_digest, invalidated_reason, duration_ms, cleanup_status, test_summary_json, gate_summary_json, log_dir, started_at, completed_at, observed_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        `).run(
          run.validationId,
          run.taskId || null,
          run.attemptId || null,
          run.repository,
          run.repoPath,
          run.branch,
          run.commitSha,
          run.snapshotId,
          run.worktreePath || null,
          run.gateConfigVersion,
          run.gateConfigDigest || null,
          run.executionMode || null,
          run.releaseEligible ? 1 : 0,
          JSON.stringify(run.environment || {}),
          run.status || 'RUNNING',
          run.evidenceDigest || null,
          run.invalidatedReason || null,
          run.durationMs ?? null,
          run.cleanupStatus || null,
          run.testSummary ? JSON.stringify(run.testSummary) : null,
          run.gateSummary ? JSON.stringify(run.gateSummary) : null,
          run.logDir || null,
          t,
          run.completedAt || null,
          run.observedAt || t
        );
        return mapValidation(db.prepare('SELECT * FROM validation_runs WHERE validation_id=?').get(run.validationId));
      });
    },

    updateValidationRun(validationId, fields) {
      const colMap = {
        status: 'status',
        worktreePath: 'worktree_path',
        gateConfigDigest: 'gate_config_digest',
        executionMode: 'execution_mode',
        releaseEligible: 'release_eligible',
        evidenceDigest: 'evidence_digest',
        invalidatedReason: 'invalidated_reason',
        durationMs: 'duration_ms',
        cleanupStatus: 'cleanup_status',
        testSummary: 'test_summary_json',
        gateSummary: 'gate_summary_json',
        logDir: 'log_dir',
        completedAt: 'completed_at',
        observedAt: 'observed_at',
      };
      const entries = Object.entries(fields).filter(([k]) => Object.hasOwn(colMap, k));
      if (!entries.length) return this.getValidationRun(validationId);
      const sql = `UPDATE validation_runs SET ${entries.map(([k]) => `${colMap[k]}=?`).join(', ')} WHERE validation_id=?`;
      return transaction(() => {
        db.prepare(sql).run(
          ...entries.map(([k, v]) => (
            k === 'releaseEligible'
              ? (v ? 1 : 0)
              : (k === 'testSummary' || k === 'gateSummary' ? (v ? JSON.stringify(v) : null) : v)
          )),
          validationId
        );
        return mapValidation(db.prepare('SELECT * FROM validation_runs WHERE validation_id=?').get(validationId));
      });
    },

    invalidateValidationsForTask(taskId, reason = 'Task configuration or revision changed') {
      const t = nowIso();
      return transaction(() => {
        const res = db.prepare(`
          UPDATE validation_runs
          SET status='STALE', invalidated_reason=?, observed_at=?
          WHERE task_id=? AND status IN ('PASS','RUNNING','PENDING')
        `).run(reason, t, taskId);
        return res.changes;
      });
    },

    upsertValidationGate(gate) {
      return transaction(() => {
        db.prepare(`
          INSERT INTO validation_gates(gate_run_id, validation_id, gate_id, gate_name, category, required, command_label, status, exit_code, duration_ms, started_at, completed_at, output_excerpt, output_sha256, affected_files_json, failure_class, log_path, test_summary_json, failing_assertions_json)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(gate_run_id) DO UPDATE SET
            status=excluded.status,
            exit_code=excluded.exit_code,
            duration_ms=excluded.duration_ms,
            started_at=excluded.started_at,
            completed_at=excluded.completed_at,
            output_excerpt=excluded.output_excerpt,
            output_sha256=excluded.output_sha256,
            affected_files_json=excluded.affected_files_json,
            failure_class=excluded.failure_class,
            log_path=excluded.log_path,
            test_summary_json=excluded.test_summary_json,
            failing_assertions_json=excluded.failing_assertions_json
        `).run(
          gate.gateRunId,
          gate.validationId,
          gate.gateId,
          gate.gateName,
          gate.category || 'check',
          gate.required ? 1 : 0,
          gate.commandLabel || '',
          gate.status,
          gate.exitCode ?? null,
          gate.durationMs ?? null,
          gate.startedAt || null,
          gate.completedAt || null,
          gate.outputExcerpt ?? null,
          gate.outputSha256 ?? null,
          JSON.stringify(Array.isArray(gate.affectedFiles) ? gate.affectedFiles : []),
          gate.failureClass || null,
          gate.logPath || null,
          gate.testSummary ? JSON.stringify(gate.testSummary) : null,
          JSON.stringify(Array.isArray(gate.failingAssertions) ? gate.failingAssertions : [])
        );
      });
    },

    getValidationRun(validationId) {
      return mapValidation(db.prepare('SELECT * FROM validation_runs WHERE validation_id=?').get(validationId));
    },

    listValidationRuns(taskId = null, limit = 50) {
      const lim = Math.min(200, Math.max(1, limit));
      const rows = taskId
        ? db.prepare('SELECT * FROM validation_runs WHERE task_id=? ORDER BY started_at DESC LIMIT ?').all(taskId, lim)
        : db.prepare('SELECT * FROM validation_runs ORDER BY started_at DESC LIMIT ?').all(lim);
      return rows.map(mapValidation);
    },

    createRepairPackage(pkg) {
      const t = pkg.createdAt || nowIso();
      return transaction(() => {
        db.prepare(`
          INSERT INTO repair_packages(package_id, task_id, attempt_id, validation_id, revision_sha, failure_class, failure_fingerprint, repeated_failure_count, escalated, package_json, dispatch_mode, dispatch_status, claim_key, dispatched_conversation_id, dispatch_error, authorized_by, authorized_at, created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        `).run(
          pkg.packageId,
          pkg.taskId,
          pkg.attemptId || null,
          pkg.validationId,
          pkg.revisionSha,
          pkg.failureClass,
          pkg.failureFingerprint,
          pkg.repeatedFailureCount ?? 0,
          pkg.escalated ? 1 : 0,
          JSON.stringify(pkg.package || {}),
          pkg.dispatchMode || 'pending',
          pkg.dispatchStatus || 'pending',
          pkg.claimKey || null,
          pkg.dispatchedConversationId || null,
          pkg.dispatchError || null,
          pkg.authorizedBy || 'human_operator',
          pkg.authorizedAt || t,
          t
        );
        return mapRepair(db.prepare('SELECT * FROM repair_packages WHERE package_id=?').get(pkg.packageId));
      });
    },

    hasRepairClaim(claimKey) {
      if (!claimKey) return false;
      return !!db.prepare('SELECT 1 FROM repair_packages WHERE claim_key=?').get(claimKey);
    },

    updateRepairPackageDispatch(packageId, { dispatchMode, dispatchStatus = null, dispatchedConversationId = null, dispatchError = null } = {}) {
      return transaction(() => {
        db.prepare('UPDATE repair_packages SET dispatch_mode=?, dispatch_status=COALESCE(?, dispatch_status), dispatched_conversation_id=?, dispatch_error=? WHERE package_id=?').run(
          dispatchMode || 'manual_handoff',
          dispatchStatus,
          dispatchedConversationId || null,
          dispatchError || null,
          packageId
        );
        return mapRepair(db.prepare('SELECT * FROM repair_packages WHERE package_id=?').get(packageId));
      });
    },

    countMatchingFingerprints(taskId, fingerprint) {
      if (!taskId || !fingerprint) return 0;
      const r = db.prepare('SELECT COUNT(*) AS n FROM repair_packages WHERE task_id=? AND failure_fingerprint=?').get(taskId, fingerprint);
      return Number(r?.n ?? 0);
    },

    listRepairPackages(taskId = null, limit = 50) {
      const lim = Math.min(200, Math.max(1, limit));
      const rows = taskId
        ? db.prepare('SELECT * FROM repair_packages WHERE task_id=? ORDER BY created_at DESC LIMIT ?').all(taskId, lim)
        : db.prepare('SELECT * FROM repair_packages ORDER BY created_at DESC LIMIT ?').all(lim);
      return rows.map(mapRepair);
    },

    createApproval(a) {
      const t = a.createdAt || nowIso();
      const approvalId = a.approvalId || `appr-${randomUUID().slice(0, 12)}`;
      return transaction(() => {
        db.prepare(`
          INSERT INTO approvals(approval_id, task_id, attempt_id, validation_id, scope, decision, repository, branch, commit_sha, evidence_digest, gate_config_version, gate_config_digest, note, actor, created_at, invalidated_at, invalidated_reason)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        `).run(
          approvalId,
          a.taskId,
          a.attemptId || null,
          a.validationId,
          a.scope,
          a.decision,
          a.repository,
          a.branch,
          a.commitSha,
          a.evidenceDigest,
          a.gateConfigVersion,
          a.gateConfigDigest || null,
          a.note || null,
          a.actor || 'human_operator',
          t,
          null,
          null
        );
        return mapApproval(db.prepare('SELECT * FROM approvals WHERE approval_id=?').get(approvalId));
      });
    },

    getValidLocalApproval(taskId, commitSha, evidenceDigest) {
      const r = db.prepare(`
        SELECT * FROM approvals
        WHERE task_id=? AND scope='local_revision' AND decision='approved'
          AND commit_sha=? AND evidence_digest=? AND invalidated_at IS NULL
        ORDER BY created_at DESC LIMIT 1
      `).get(taskId, commitSha, evidenceDigest);
      return r ? mapApproval(r) : null;
    },

    getValidDeliveryAuthorization(taskId, commitSha, evidenceDigest) {
      const r = db.prepare(`
        SELECT * FROM approvals
        WHERE task_id=? AND scope='remote_delivery' AND decision='authorized'
          AND commit_sha=? AND evidence_digest=? AND invalidated_at IS NULL
        ORDER BY created_at DESC LIMIT 1
      `).get(taskId, commitSha, evidenceDigest);
      return r ? mapApproval(r) : null;
    },

    invalidateApprovalsForTask(taskId, reason, actor = 'system') {
      const t = nowIso();
      return transaction(() => {
        const res = db.prepare('UPDATE approvals SET invalidated_at=?, invalidated_reason=? WHERE task_id=? AND invalidated_at IS NULL').run(t, reason, taskId);
        if (res.changes > 0) {
          db.prepare('INSERT INTO audit_log(category, action, actor, task_id, revision_sha, outcome, detail, created_at) VALUES(?,?,?,?,?,?,?,?)').run(
            'approval', 'invalidate_approvals', actor, taskId, null, 'invalidated', `${res.changes} approval(s) invalidated: ${reason}`, t
          );
        }
        return res.changes;
      });
    },

    listApprovals(taskId = null, limit = 50) {
      const lim = Math.min(200, Math.max(1, limit));
      const rows = taskId
        ? db.prepare('SELECT * FROM approvals WHERE task_id=? ORDER BY created_at DESC LIMIT ?').all(taskId, lim)
        : db.prepare('SELECT * FROM approvals ORDER BY created_at DESC LIMIT ?').all(lim);
      return rows.map(mapApproval);
    },

    reconcileOnStartup() {
      const t = nowIso();
      return transaction(() => {
        const activeVals = db.prepare("SELECT * FROM validation_runs WHERE status IN ('RUNNING','PENDING')").all();
        for (const v of activeVals) {
          db.prepare("UPDATE validation_runs SET status='CANCELLED', invalidated_reason=?, completed_at=?, observed_at=? WHERE validation_id=?").run(
            'Process terminated unexpectedly during validation; manual reconciliation required; not auto-replayed',
            t,
            t,
            v.validation_id
          );
          db.prepare("UPDATE validation_gates SET status='CANCELLED', completed_at=? WHERE validation_id=? AND status IN ('RUNNING','PENDING')").run(t, v.validation_id);
        }

        const uncertainClaims = db.prepare("SELECT * FROM repair_packages WHERE dispatch_status IN ('claiming','uncertain')").all();
        let uncertainDispatchCount = 0;
        const recoveredTaskIds = new Set();
        for (const claim of uncertainClaims) {
          uncertainDispatchCount++;
          db.prepare("UPDATE repair_packages SET dispatch_mode='uncertain', dispatch_status='uncertain', dispatch_error=? WHERE package_id=?").run(
            'Studio restarted before repair dispatch outcome was confirmed; manual reconciliation required before retry.',
            claim.package_id
          );
        }

        const validatingTasks = db.prepare("SELECT * FROM tasks WHERE state IN ('VALIDATING','REPAIR_AUTHORIZED') OR task_id IN (SELECT task_id FROM repair_packages WHERE dispatch_status='uncertain')").all();
        for (const task of validatingTasks) {
          if (['COMPLETE', 'CANCELLED', 'RECOVERY_REQUIRED'].includes(task.state)) continue;
          recoveredTaskIds.add(task.task_id);
          const hasUncertainClaim = uncertainClaims.some(c => c.task_id === task.task_id);
          const reason = hasUncertainClaim
            ? 'Studio restarted with an uncertain agent repair dispatch claim; reconcile manually (never auto-replayed).'
            : `Studio restarted while task was in ${task.state}; manual verification required (never auto-replayed).`;
          db.prepare("UPDATE tasks SET state='RECOVERY_REQUIRED', last_error=?, updated_at=? WHERE task_id=?").run(reason, t, task.task_id);
          db.prepare(`
            INSERT INTO state_transitions(task_id, attempt_id, from_state, to_state, event_type, event_id, actor, reason, revision_sha, payload_json, created_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?)
          `).run(
            task.task_id,
            task.current_attempt_id,
            task.state,
            'RECOVERY_REQUIRED',
            'startup_reconcile',
            `reconcile:${task.task_id}:${t}:${randomUUID().slice(0, 8)}`,
            'system_recovery',
            reason,
            task.current_sha,
            JSON.stringify({ hasUncertainClaim }),
            t
          );
          db.prepare('INSERT INTO audit_log(category, action, actor, task_id, revision_sha, outcome, detail, created_at) VALUES(?,?,?,?,?,?,?,?)').run(
            'recovery', 'startup_reconcile', 'system_recovery', task.task_id, task.current_sha, 'recovery_required', reason, t
          );
        }

        const staleConns = db.prepare("UPDATE agent_connections SET status='unknown', state_source='inferred', updated_at=? WHERE status IN ('connected','active','running')").run(t).changes;
        return {
          cancelledValidations: activeVals.length,
          recoveredTasks: recoveredTaskIds.size,
          uncertainDispatches: uncertainDispatchCount,
          resetConnections: staleConns,
        };
      });
    },

    close() {
      db.close();
    },
  };
}
