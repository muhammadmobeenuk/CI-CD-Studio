import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createOrchestrationStore } from '../orchestration-store.mjs';
import { createHistory } from '../history.mjs';
import { createPipelines } from '../pipelines.mjs';
import { createReleaseEngine } from '../release-engine.mjs';
import { createBackup, verifyBackup, exportRecovery, migrateDeliveryDirectory } from '../maintenance.mjs';
import { PRIMARY } from '../workspaces.mjs';

const SHA = 'd'.repeat(40);

test('startup recovery transitions interrupted VALIDATING tasks to RECOVERY_REQUIRED without auto-replaying', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'repx-orch-rec-'));
  const dbFile = path.join(dir, 'orchestration.sqlite');
  let store = createOrchestrationStore(dbFile);
  try {
    store.createTask({
      taskId: 'task-crash',
      title: 'Abruptly terminated validation',
      objective: 'Test recovery',
      repository: PRIMARY,
      repoPath: dir,
      branch: 'main',
      currentSha: SHA,
      state: 'VALIDATING',
      currentAttemptId: 'att-crash',
      attemptCount: 1,
    });
    store.createValidationRun({
      validationId: 'val-crash',
      taskId: 'task-crash',
      attemptId: 'att-crash',
      repository: PRIMARY,
      repoPath: dir,
      branch: 'main',
      commitSha: SHA,
      snapshotId: 'snap-crash',
      gateConfigVersion: 'ci-cd-studio@15.0.0-studio-v1',
      status: 'RUNNING',
    });
    store.upsertValidationGate({
      gateRunId: 'val-crash:g1',
      validationId: 'val-crash',
      gateId: 'g1',
      gateName: 'Gate 1',
      category: 'tests',
      required: true,
      commandLabel: 'test',
      status: 'RUNNING',
    });
    store.upsertConnection({ connectionId: 'agy-1', adapter: 'antigravity', status: 'running', stateSource: 'hook_event' });
    store.close();

    // Simulate Studio restart after abrupt termination
    store = createOrchestrationStore(dbFile);
    const summary = store.reconcileOnStartup();
    assert.equal(summary.cancelledValidations, 1);
    assert.equal(summary.recoveredTasks, 1);
    assert.equal(summary.resetConnections, 1);

    assert.equal(store.getTask('task-crash').state, 'RECOVERY_REQUIRED');
    const val = store.getValidationRun('val-crash');
    assert.equal(val.status, 'CANCELLED');
    assert.equal(val.gates[0].status, 'CANCELLED');
    assert.equal(store.getConnection('agy-1').status, 'unknown');
    assert.equal(store.getConnection('agy-1').stateSource, 'inferred');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('backup, verify, recovery export, and non-destructive legacy delivery migration include orchestration store', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'repx-v15-maint-'));
  const history = path.join(root, 'history.sqlite');
  const orchestration = path.join(root, 'orchestration.sqlite');
  const legacyDelivery = path.join(root, 'legacy-delivery');
  const targetDelivery = path.join(root, 'new-delivery');
  const backupDir = path.join(root, 'backup');
  const inspectDir = path.join(root, 'inspection');

  try {
    const h = createHistory(history);
    h.close();
    const p = createPipelines(history + '.pipelines.sqlite');
    p.close();
    const o = createOrchestrationStore(orchestration);
    o.createTask({ taskId: 't1', title: 'Task', objective: 'Obj', repository: PRIMARY, repoPath: root, branch: 'main', currentSha: SHA, state: 'IDLE' });
    o.close();

    const rel = createReleaseEngine(legacyDelivery);
    await rel.close();
    const bytes = Buffer.from('legacy release payload');
    const digest = createHash('sha256').update(bytes).digest('hex');
    const relId = createHash('sha256').update(`${SHA}:${digest}`).digest('hex');
    const rdb = new DatabaseSync(path.join(legacyDelivery, 'release-ledger.sqlite'));
    rdb.prepare('INSERT INTO releases VALUES(?,?,?,?,?)').run(relId, SHA, digest, bytes.length, new Date().toISOString());
    rdb.prepare('UPDATE staging SET current_id=? WHERE singleton=1').run(relId);
    rdb.close();
    writeFileSync(path.join(legacyDelivery, 'library', `${relId}.tar.gz`), bytes);

    // Migrate non-destructively to separated dataDir delivery location
    const mig = await migrateDeliveryDirectory(legacyDelivery, targetDelivery, { requireOffline: async () => {} });
    assert.equal(mig.releases, 1);
    assert.equal(mig.copiedArchives, 1);
    assert.equal(mig.sourcePreserved, true);
    assert.deepEqual(readFileSync(path.join(legacyDelivery, 'library', `${relId}.tar.gz`)), bytes);

    // Refuses overwrite if destination already has data
    await assert.rejects(migrateDeliveryDirectory(legacyDelivery, targetDelivery, { requireOffline: async () => {} }), /already contains releases/);

    // Full backup + verify + recovery inspection export
    const bk = await createBackup(backupDir, {
      history,
      delivery: targetDelivery,
      orchestration,
      profiles: [{ repository: PRIMARY }],
      requireOffline: async () => {},
    });
    assert.equal(bk.files, 5);
    const manifest = await verifyBackup(backupDir);
    assert.ok(manifest.entries.some(e => e.name === 'orchestration/orchestration.sqlite'));
    const rec = await exportRecovery(backupDir, inspectDir);
    assert.equal(rec.files, 5);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
