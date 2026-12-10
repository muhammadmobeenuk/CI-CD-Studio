# Architecture — CI/CD Studio V15.0.0

## 1. Local-First Plane Separation

Studio V15 separates responsibilities across four explicit control boundaries:

```
+-----------------------+       Hooks / Loopback LS        +---------------------------+
|      Antigravity      | -------------------------------> |     CI/CD Studio V15      |
| Code editing & repair |   (advisory status/handoff only) |   Independent validation, |
+-----------------------+                                  |   evidence & ledger       |
                                                           +-------------+-------------+
                                                                         |
+-----------------------+     Manual PR / Push / Merge     +-------------v-------------+
|    Human Operator     | <==============================> |   Human Approval Centre   |
| Final decisions only  |   Typed exact-SHA confirmations  | Local vs Remote boundary  |
+-----------------------+                                  +---------------------------+
                                                                         |
                                                              gh CLI (explicit opt-in)
                                                                         v
                                                           +---------------------------+
                                                           |          GitHub           |
                                                           | Source control & remote CI|
                                                           +---------------------------+
```

1. **Antigravity**: Implements code and targeted repairs. Cannot self-certify completion or weaken validation gates.
2. **Studio Validation Engine**: Checks out exact Git commits into isolated `git worktree --detach` snapshots (`dataDir/validation-snapshots/`), strips credentials/tokens from `env`, executes configured repository gates, hashes every output, binds an aggregate `evidenceDigest`, and cleans up the snapshot.
3. **Human Approval Centre**: Separates **local revision approval** (`APPROVE <sha12>`) from **remote delivery authorization** (`AUTHORIZE DELIVERY <fullSha>`), rejects unverified/stale evidence, and requires explicit authorization before repair handoff.
4. **GitHub**: Source of truth for remote refs and CI runs. Studio never performs automatic pushes, merges, or deployments.

## 2. Persistent 16-State Deterministic State Machine (`state-machine.mjs`)

Primary happy path:
`IDLE -> IMPLEMENTING -> HANDOFF -> VALIDATING -> AWAITING_APPROVAL -> APPROVED -> COMPLETE`

Repair loop:
`VALIDATING -> FAILED -> REPAIR_AUTHORIZED -> REPAIRING -> HANDOFF -> VALIDATING`

Additional states handled explicitly:
- `DISCONNECTED` (heartbeat threshold exceeded or Language Server unreachable)
- `BLOCKED` (infrastructure/precondition/quota/escalation halt)
- `CANCELLED` (operator cancellation or emergency stop)
- `TIMED_OUT` (gate timeout or repair turnaround timeout)
- `RECOVERY_REQUIRED` (startup reconciliation after abrupt process termination)
- `EVIDENCE_STALE` (repository HEAD, working tree, lockfile, or gate profile mutated after validation)

Every state transition checks:
- Actor role eligibility (`human_operator`, `agent_hook`, `agent_adapter`, `validation_engine`, `system_freshness`, `system_recovery`).
- Strict `ALLOWED_TRANSITIONS` adjacency table.
- Event ID deduplication (`state_transitions.event_id` unique key).
- Out-of-order / stale revision rejection for hook events when task has advanced to a newer SHA.
- SQLite `BEGIN IMMEDIATE` transaction before response acknowledgement.

## 3. Revision-Bound Validation & Evidence Digest (`validation-engine.mjs`)

Every `validation_runs` record captures:
- `repository`, `repoPath`, `branch`, `commitSha`, `snapshotId`, `worktreePath`
- `gateConfigVersion` (`<id>@<semver>`)
- `environment` (`nodeVersion`, `platform`, `arch`, `lockfileSha256`)
- `observedAt`, `completedAt`, `evidenceDigest`

Gate outcomes use 10 explicit statuses:
`PENDING`, `RUNNING`, `PASS`, `FAIL`, `SKIPPED`, `BLOCKED`, `CANCELLED`, `TIMED_OUT`, `STALE`, `NOT_SUPPORTED`.

Evaluation invariant: **any required gate not equal to `PASS` prevents overall `PASS`** (skipped, cancelled, stale, timed-out, or unsupported required gates never silently pass).

## 4. SQLite Persistence & Schema Versioning

All persistent stores track schema versions:
- `history.sqlite`: `schema_migrations` + `PRAGMA user_version = 1`
- `orchestration/orchestration.sqlite`: 9 WAL tables + `schema_migrations` (`v1`)
  - `agent_connections`, `tasks`, `task_attempts`, `state_transitions`, `validation_runs`, `validation_gates`, `repair_packages`, `approvals`, `audit_log`
- `pipelines/pipelines.sqlite`: `schema_migrations` (`v1`)
- `local-delivery/release-ledger.sqlite`: `schema_migrations` (`v1`)

## 5. 14 Workspaces + Preferences Inventory

All 14 workspaces (`overview`, `pipeline`, `history`, `analytics`, `runners`, `infrastructure`, `security`, `operations`, `archive`, `orchestration`, `designer`, `deployment`, `assurance`, `delivery`) plus `#uxPreferencesDialog` share unified dark/OLED tokens, real SVG icons, client-side bundle compilation (`node tools/build-frontend.mjs`), bounded DOM/table virtualization, and discoverable data scrollbars vs quiet panel navigation chrome (F06).
