# RepX DevOps Studio V12 — Operational reliability

## What this release actually does
V12 retains all 14 V11 workspaces and the opt-in local static frontend preview. It adds runtime diagnostics, shared GitHub request admission limits, tighter HTTP resource bounds, best-effort recognizable log credential masking, and an offline database/archive backup, verification and recovery-export utility. It does not add production deployment or arbitrary shell execution.

## Install safely on Windows
1. Stop every older Studio monitor, portfolio process, local preview and tray companion. Let active operations finish first. Do not terminate active remote requests; check uncertain outcomes in GitHub.
2. Preserve the complete previous installation, its `local-delivery` directory, and `%LOCALAPPDATA%\RepX-CI-Studio-v5` (including configured repository histories, pipelines, and SQLite WAL/SHM companions). Do not overwrite a previous backup.
3. Extract into `D:\WorkStation\RepX-CI-Studio-v12`. Copy the previous `local-delivery` directory into the new version only while both versions are stopped, before first launch, if needed. Preserve the existing `workspaces.json` after reviewing its repository list. Do not copy RepX AI's database, `.env`, private keys or credentials into Studio. Shared workflow history remains in the existing LocalAppData location.
4. Use an existing Node.js version supporting `node:sqlite` and its backup API (Node 24 LTS or compatible newer runtime) and the existing authenticated GitHub CLI. No npm install for Studio. Review files before unblocking downloaded scripts under RemoteSigned; never change the global PowerShell policy or elevate Studio.
5. Run `node --test tests/*.test.mjs` from the extracted directory. Start `Start-CI-Monitor.cmd` in normal read-only mode. Visit Infrastructure → Runtime reliability. Then run `Start-Workstation-Acceptance.cmd`. Recheck live tray notifications and any configured additional repositories.
6. The new diagnostics report cache payload bytes, not actual process heap usage. Requests and concurrency are per monitor process; portfolio sessions have individual limits. Hyper-V data can be unavailable without privileges. Do not elevate Studio to obtain it.

## Offline backup, verify and recovery inspection
All Studio processes, including the preview and tray, must be stopped for backup. The tool checks the normal local ports before and after collection; it cannot guarantee an external process or alternate-port instance is stopped. Keep the backup destination private and outside live data, with sufficient disk space. The destination must be a new directory whose parent already exists. Do not use a redirected or symlinked folder. Example commands in PowerShell, from the installed V12 directory:

```powershell
New-Item -ItemType Directory -Path 'D:\WorkStation\RepX-CI-Backups' -Force
node maintenance.mjs backup 'D:\WorkStation\RepX-CI-Backups\studio-2026-12-07'
node maintenance.mjs verify 'D:\WorkStation\RepX-CI-Backups\studio-2026-12-07'
node maintenance.mjs recover 'D:\WorkStation\RepX-CI-Backups\studio-2026-12-07' 'D:\WorkStation\RepX-CI-Backups\recovery-review-2026-12-07'
```

Backups use SQLite's backup API, standalone SQLite files, integrity/schema checks and SHA-256 manifests. They cover the primary history (including durable retry/cancel claims), primary pipeline definitions/executions, configured additional-repository histories, local release/preview ledgers and indexed verified archives. Missing optional databases are recorded in the manifest. The unverified inbox, orphan files, application source, Windows VM, GitHub authentication, and data for repositories no longer in `workspaces.json` are not backed up by this utility. Preserve those separately if required. A backup is bounded to 10 GiB total and 1 GiB per archive. Failed backups may leave incomplete output; never use such output until verification succeeds. Checksums establish integrity relative to the manifest, not authenticity against an attacker who can modify both the files and manifest. Keep a separate protected copy.

`recover` exports a verified inspection copy into a **new directory only**. It is not an in-place restore or a service rollback. Never replace active databases with older snapshots: newer operation claims, audit records and staging generations must be reconciled first. Keep remote control launchers disabled during recovery. A restore to a live installation requires an explicit recovery decision and review of all subsequent GitHub operations. No backup or recovery operation invokes GitHub or modifies RepX AI.

## Acceptance limitations
The development environment runs Linux. The regression tests use temporary SQLite stores, HTTP services and synthetic GitHub responses confined to tests. No real workflow was dispatched. Windows-native backup behavior and V12 live acceptance remain pending. Previous V8.1 workstation acceptance does not certify V12. The original workflow allowlist remains unchanged; missing route-budget or other evidence must still cause review. The local service is intended for a trusted OS account, not hostile local users. Log masking is best-effort, not comprehensive secret detection. No independently certified penetration or full accessibility audit has been performed.
