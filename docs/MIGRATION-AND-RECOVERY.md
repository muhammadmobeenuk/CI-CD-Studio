# Migration, Data Separation & Crash Recovery — V15.0.0

## 1. Runtime Data Separation (F03 Resolution)

In V14, runtime SQLite ledgers under `local-delivery/`, `.playwright-mcp/` logs, and timestamped `acceptance/reports/acceptance-*.json` reports were tracked in Git.

In V15:
- `.gitignore` excludes `local-delivery/`, `*.sqlite*`, `.playwright-mcp/`, `acceptance/reports/acceptance-*.json`, `dist-staging/`, `*.zip`, `*.sha256`, `.studio-runtime/`, `logs/`, `.env*`, and `agent-bridge-token`.
- Runtime files are stored outside the repository under `%LOCALAPPDATA%\RepX-CI-Studio-v5\` by default (or the explicit `--data-dir=` directory).
- Existing files in Git working directories were untracked using `git rm --cached` without deleting local data on disk.

### Non-Destructive Legacy Delivery Migration

If you have prior V7–V14 release archives or `local-delivery/release-ledger.sqlite` data inside an older installation directory, stop all Studio processes and run:

```powershell
node maintenance.mjs migrate-delivery --legacy-dir="D:\Path\To\Old\local-delivery" --target-dir="%LOCALAPPDATA%\RepX-CI-Studio-v5\local-delivery"
```

Safety guarantees of `migrateDeliveryDirectory`:
- Never deletes or mutates files inside `legacyDir`.
- Refuses to overwrite an existing non-empty `release-ledger.sqlite` in `targetDir`.
- Copies missing SQLite DB, WAL/SHM companions, `inbox/`, `library/`, `staged/`, and `backups/` atomically with verification.

## 2. Historical Git Commit Security Audit (F03)

We inspected the V14 baseline (`611bdb8788132d1143a0c9081e47ff0bb0f503a3`) tracked runtime artifacts:
- `local-delivery/release-ledger.sqlite*`: contained empty tables (`releases: []`, `jobs: []`, `events: []`, `staging` generation `0`) and **0 secret matches** across raw binary strings.
- `.playwright-mcp/*` (9 files): contained browser snapshot DOM text & console messages; **0 credential/token matches** after regex inspection.
- `acceptance/reports/acceptance-*.json` (6 files): contained loopback HTTP probe error JSON; **0 credential/token matches**.

Because historical blobs contain zero exposed credentials, git history rewriting was **not** required and was **not** executed automatically.

*Optional manual repository hygiene (only if you choose to purge historical SQLite/Playwright blobs from remote Git history with team coordination):*
```sh
# Optional — rewrites commit hashes; coordinate with all collaborators before force-pushing
git filter-repo --invert-paths --path local-delivery --path .playwright-mcp
```

## 3. Backup, Integrity Verification & Restore

Stop all Studio instances before backing up or restoring runtime databases:

```powershell
# Export consistent backup of history, pipelines, orchestration, local-delivery, and preview ledgers
node maintenance.mjs backup "D:\WorkStation\RepX-CI-Backups\v15-backup-YYYYMMDD"

# Verify backup SQLite integrity (PRAGMA integrity_check)
node maintenance.mjs verify "D:\WorkStation\RepX-CI-Backups\v15-backup-YYYYMMDD"

# Non-destructive restore into a clean target data directory
node maintenance.mjs restore "D:\WorkStation\RepX-CI-Backups\v15-backup-YYYYMMDD" --target="D:\NewDataDir"
```

## 4. Crash Recovery & Startup Reconciliation

When Studio starts (`createMonitor` -> `orchestration.reconcileOnStartup()`):
1. Any `validation_runs` or `validation_gates` left in `RUNNING` or `PENDING` are immediately marked `CANCELLED` with `"Process terminated unexpectedly during validation; manual reconciliation required; not auto-replayed"`.
2. Any task left in `VALIDATING` or `REPAIR_AUTHORIZED` is transitioned cleanly to `RECOVERY_REQUIRED` and logged in `state_transitions` and `audit_log`.
3. Any `agent_connections` left in `connected`/`active`/`running` are reset to `unknown` (`stateSource: 'inferred'`).
4. Interrupted delivery operations or uncertain remote retries are flagged in `local-delivery` and browser review reminders; Studio **never automatically re-executes** an uncertain mutation after crash or restart.
5. In the **Orchestration -> Human Approval Centre** panel, the operator inspects actual git/process state and explicitly reconciles a `RECOVERY_REQUIRED` task to `FAILED`, `HANDOFF`, `IDLE`, or `CANCELLED`.
