import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function defaultDataDir() {
  if (process.env.REPX_DATA_DIR) return path.resolve(process.env.REPX_DATA_DIR);
  return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'), 'RepX-CI-Studio-v17');
}

export function defaultHistoryPath(dataDir = defaultDataDir()) {
  if (process.env.REPX_HISTORY_PATH) return path.resolve(process.env.REPX_HISTORY_PATH);
  return path.join(path.resolve(dataDir), 'history.sqlite');
}

export function defaultDeliveryDir(dataDir = defaultDataDir()) {
  if (process.env.REPX_DELIVERY_DIR) return path.resolve(process.env.REPX_DELIVERY_DIR);
  return path.join(path.resolve(dataDir), 'local-delivery');
}

export function defaultOrchestrationPath(dataDir = defaultDataDir()) {
  if (process.env.REPX_ORCHESTRATION_PATH) return path.resolve(process.env.REPX_ORCHESTRATION_PATH);
  return path.join(path.resolve(dataDir), 'orchestration.sqlite');
}

export function ensureSchemaVersion(db, storeName, targetVersion = 1, migrate = null) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);`);
  const row = db.prepare('PRAGMA user_version').get();
  const current = Number(row?.user_version ?? 0);
  if (current < targetVersion) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (typeof migrate === 'function') migrate(current, targetVersion);
      db.prepare('INSERT OR IGNORE INTO schema_migrations(version, name, applied_at) VALUES(?,?,?)').run(
        targetVersion,
        `${storeName}_v${targetVersion}`,
        new Date().toISOString()
      );
      db.exec(`PRAGMA user_version = ${Number(targetVersion)}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return Number(db.prepare('PRAGMA user_version').get()?.user_version ?? targetVersion);
}

const safeId = n => Number.isSafeInteger(n) && n > 0;
const text = (v, n = 240) => (typeof v === 'string' ? v.slice(0, n) : '');
const iso = v => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null);

export function createHistory(filename = ':memory:') {
  if (filename !== ':memory:') mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS attempts(id INTEGER NOT NULL, attempt INTEGER NOT NULL, title TEXT NOT NULL, branch TEXT NOT NULL, sha TEXT NOT NULL, status TEXT NOT NULL, conclusion TEXT, started TEXT, updated TEXT, observed TEXT NOT NULL, PRIMARY KEY(id,attempt));
  CREATE TABLE IF NOT EXISTS activity(seq INTEGER PRIMARY KEY AUTOINCREMENT, id INTEGER NOT NULL, attempt INTEGER NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, conclusion TEXT, observed TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS control_claims(id INTEGER NOT NULL,attempt INTEGER NOT NULL,kind TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(id,attempt,kind));
  CREATE TABLE IF NOT EXISTS attempt_workflows(id INTEGER NOT NULL, attempt INTEGER NOT NULL, workflow_id INTEGER NOT NULL, observed TEXT NOT NULL, PRIMARY KEY(id,attempt));
  CREATE INDEX IF NOT EXISTS attempt_observed ON attempts(observed);
  `);
  const schemaVersion = ensureSchemaVersion(db, 'history', 1);
  const find = db.prepare('SELECT status, conclusion, observed FROM attempts WHERE id=? AND attempt=?');
  const upsert = db.prepare(`INSERT INTO attempts VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id,attempt) DO UPDATE SET title=excluded.title,branch=excluded.branch,sha=excluded.sha,status=excluded.status,conclusion=excluded.conclusion,started=excluded.started,updated=excluded.updated,observed=excluded.observed`);
  const identity = db.prepare('INSERT INTO attempt_workflows VALUES(?,?,?,?) ON CONFLICT(id,attempt) DO UPDATE SET workflow_id=excluded.workflow_id,observed=excluded.observed');
  const clearIdentity = db.prepare('DELETE FROM attempt_workflows WHERE id=? AND attempt=?');
  const event = db.prepare('INSERT INTO activity(id,attempt,kind,status,conclusion,observed) VALUES(?,?,?,?,?,?)');

  function prune() {
    db.exec('DELETE FROM attempts WHERE rowid IN (SELECT rowid FROM attempts ORDER BY observed DESC,id DESC,attempt DESC LIMIT -1 OFFSET 1000); DELETE FROM activity WHERE seq IN (SELECT seq FROM activity ORDER BY seq DESC LIMIT -1 OFFSET 2000); DELETE FROM attempt_workflows WHERE NOT EXISTS (SELECT 1 FROM attempts a WHERE a.id=attempt_workflows.id AND a.attempt=attempt_workflows.attempt);');
  }
  function transact(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      fn();
      prune();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  return {
    schemaVersion,
    observe(rows, observedAt) {
      const at = iso(observedAt);
      if (!at || !Array.isArray(rows)) throw Error('Invalid observation');
      transact(() => {
        for (const r of rows.slice(0, 50)) {
          if (!safeId(r.id) || !safeId(r.run_attempt) || !r.status) continue;
          const prior = find.get(r.id, r.run_attempt), status = text(r.status, 40), conclusion = text(r.conclusion, 40) || null;
          // Cached and out-of-order observations must never regress a newer attempt snapshot.
          if (prior && at <= prior.observed) continue;
          if (prior?.status === 'completed' && status !== 'completed') continue;
          upsert.run(r.id, r.run_attempt, text(r.display_title || r.name), text(r.head_branch), /^[a-f0-9]{40}$/.test(r.head_sha) ? r.head_sha : '', status, conclusion, iso(r.run_started_at), iso(r.updated_at), at);
          if (safeId(r.workflow_id)) identity.run(r.id, r.run_attempt, r.workflow_id, at);
          else clearIdentity.run(r.id, r.run_attempt);
          if (!prior || prior.status !== status || prior.conclusion !== conclusion) event.run(r.id, r.run_attempt, prior ? 'transition' : 'first_observed', status, conclusion, at);
        }
      });
    },
    claimAction(id, attempt, kind, at) {
      if (!safeId(id) || !safeId(attempt) || !['retry', 'cancel'].includes(kind) || !iso(at)) throw Error('Invalid action');
      let claimed = false;
      transact(() => {
        if (db.prepare('SELECT 1 FROM control_claims WHERE id=? AND attempt=? AND kind=?').get(id, attempt, kind) || db.prepare('SELECT 1 FROM activity WHERE id=? AND attempt=? AND kind=?').get(id, attempt, kind + '_requested')) return;
        if (db.prepare('SELECT COUNT(*) AS n FROM control_claims').get().n >= 10000) throw Error('Control ledger capacity reached');
        db.prepare('INSERT INTO control_claims VALUES(?,?,?,?)').run(id, attempt, kind, iso(at));
        event.run(id, attempt, kind + '_requested', 'control', null, iso(at));
        claimed = true;
      });
      return claimed;
    },
    recordAction(id, attempt, kind, at) {
      if (!safeId(id) || !safeId(attempt) || !['cancel_requested', 'cancel_accepted', 'cancel_uncertain', 'retry_requested', 'retry_accepted', 'retry_uncertain'].includes(kind) || !iso(at)) throw Error('Invalid action');
      transact(() => event.run(id, attempt, kind, 'control', null, iso(at)));
    },
    notificationSnapshot() {
      const latestSeq = db.prepare('SELECT COALESCE(MAX(seq),0) AS seq FROM activity').get().seq;
      const events = db.prepare("SELECT seq,id,attempt,conclusion,observed FROM activity WHERE kind='transition' AND status='completed' ORDER BY seq DESC LIMIT 200").all();
      return { latestSeq, events };
    },
    snapshot() {
      return {
        attempts: db.prepare('SELECT a.*,w.workflow_id FROM attempts a LEFT JOIN attempt_workflows w ON w.id=a.id AND w.attempt=a.attempt AND w.observed=a.observed ORDER BY a.observed DESC,a.id DESC,a.attempt DESC LIMIT 1000').all(),
        events: db.prepare('SELECT * FROM activity ORDER BY seq DESC LIMIT 200').all(),
        limits: { attempts: 1000, events: 2000, visibleEvents: 200 },
      };
    },
    close() { db.close(); },
  };
}
