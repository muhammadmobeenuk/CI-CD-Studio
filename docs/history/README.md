# V17.0.0 release candidate

Read START-HERE.md first. Run Verify-V16.6.cmd on Windows. Use Start-V16-Preview.cmd for isolated evaluation.

# V14.1 release notice

Start with `V14.1-START-HERE.md` and `V14.1-VALIDATION.md`. Prior release documentation is retained for migration history.

# V14.0 release notice

Start with `V14-START-HERE.md`. The historical V13.10 instructions below remain useful for unchanged operating procedures.

# V13.10 final release candidate — start here

Read [V13.10-START-HERE.md](V13.10-START-HERE.md), [V13.10-WORKSTATION-ACCEPTANCE.md](V13.10-WORKSTATION-ACCEPTANCE.md) and [FINAL-VALIDATION.md](FINAL-VALIDATION.md). All sections below describe historical versions unless explicitly referenced.

# Premium UX complete — start here

See [V12-PREMIUM-UX-FINAL.md](V12-PREMIUM-UX-FINAL.md) for the cumulative 14-workspace redesign and final acceptance scope. Previous version instructions below are historical.

# V12 upgrade notice

Read [V12-START-HERE.md](V12-START-HERE.md) and [V12-AUDIT.md](V12-AUDIT.md) first. V12 adds operational hardening, runtime diagnostics and offline backup/recovery inspection. Current regression count: 86. Older sections are historical.

# V11 upgrade notice

Read [V11-START-HERE.md](V11-START-HERE.md) first. V11 adds an opt-in loopback-only static frontend preview service with exact archive activation, rollback, resume, stop, and persistent journal. It does not execute the backend or deploy to production. Current test count is 76. Older documentation below describes previous versions; the new preview-specific rules apply only in the dedicated launcher.

# V10 upgrade notice

Read [V10-START-HERE.md](V10-START-HERE.md) first. V10 adds a primary-repository-only saved dependency-aware verification designer and SQLite journal. Earlier sections below are historical; current test count is 72. Existing optional operational controls retain their prior scope.

# V9 upgrade notice

Read [V9-START-HERE.md](V9-START-HERE.md) first. V9 adds up to four explicitly configured repository sessions in read-only portfolio mode. The inherited V8.1 documentation below applies to the primary RepX-AI session only; its original test count and version labels are historical. No changes to RepX AI or GitHub workflows are required.

# V8.1 workstation acceptance addendum

Start with [V8.1-START-HERE.md](V8.1-START-HERE.md). This package retains V8 runtime code and adds the read-only acceptance utility and seven tests (62 total). No deployment or remote mutation is enabled by this addition. Historical V8 documentation follows.

# RepX DevOps Studio V8 — Release assurance and operational hardening
Standalone, live-data-only CI/CD console for `muhammadmobeenuk/RepX-AI`. No demo mode, fallback sample records, external font/icon dependencies, cloud deployment or npm install for Studio itself. Test fixtures are exclusively in `tests/`. Existing RepX AI source, workflows, branches and VM are not modified by installing or opening Studio.


## V8 additions (takes precedence over historical version notes below)

- Assurance lab: user-selectable, reorderable read-only execution plan. The server accepts only four fixed checks (quality gates, reviewed workflow routing, runner availability, and imported archive integrity). A fresh run/attempt/SHA/repository identity check precedes inspection and a final state fence follows it. No arbitrary shell, workflow YAML injection, remote write or deployment is possible through this endpoint. Each result is timestamped and exportable as JSON; selected checks passing is **not** a release or merge authorization. An incomplete or changed run cannot be represented as a verified full pipeline.
- Quality gate inspection checks the complete job inventory, expected self-hosted runner, named successful steps and route bundle-budget check. If the workflow has additional jobs or renamed steps, review the policy rather than assuming success. Routing evidence independently requires the original reviewed workflow blob; a later workflow revision will fail the routing check until explicitly reviewed. The initial reviewed blob predates the budget gate, so a full result may require a subsequent approved workflow review. The monitor does not alter the allowlist automatically.
- Local archive evidence rehashes actual stored bytes and checks exact commit association; no signature or trusted provenance is implied. An export records observed evidence at the time of inspection, not ongoing readiness. The browser does not persist evidence unless the operator exports it.
- Remote control replay fence: new SQLite `control_claims` table atomically reserves a cancellation/retry by run ID, attempt and operation **before** requesting a remote mutation. Both accepted and uncertain requests remain fenced across restarts and concurrent Studio instances sharing the database. Retained V7 audit requests also prevent replay. The durable claim table is capped at 10,000 claims and fails closed at capacity; no automatic deletion. Review ambiguous outcomes on GitHub. A network failure before actual dispatch can still consume a claim; this conservative behavior is intentional. This does not prevent a separate GitHub operator or a different database from acting.
- Midnight/OLED theme toggle, new Assurance lab workspace, responsive check editor, execution progress and evidence export. No fake data, no additional npm dependencies, no remote workflows triggered during development.

### Upgrade without losing V7 data
Close all previous monitors, tray processes and local delivery jobs. Back up the shared `%LOCALAPPDATA%\RepX-CI-Studio-v5\history.sqlite` and any WAL/SHM files with the server stopped. V8 reuses this history database and adds a compatible table. The release library is folder-local: **before the first V8 launch**, if V7 has a `local-delivery` directory, copy that entire directory (including its SQLite database, inbox, library and any WAL/SHM companions) into the V8 folder. Do not merge or overwrite an existing V8 library. Keep V7 and its backups until acceptance succeeds. Check the release counts and staged pointer after starting V8. Do not copy RepX AI's application database or .env into Studio.

### Acceptance boundary
See WORKSTATION-ACCEPTANCE.md for the actual Windows smoke-test checklist. V8 is a locally regression-tested release candidate, not a fully validated deployment platform. Raw live GitHub stdout, general-purpose arbitrary execution, secure dispatch of mutable refs, multi-repository write scope, service deployment/rollback and a vulnerability inventory beyond observed audit-gate evidence remain unimplemented. The existing local staging pointer rollback is not service rollback. No deployment target, new repo scope or paid compute has been approved. No external account billing is monitored; $0 is an additional subscription target, not a guarantee about external GitHub charges.

## Install on Windows
1. Extract to `D:\WorkStation\RepX-CI-Studio-v8` outside the application repo and VM infrastructure. Back up V7. Stop the previous server and tray first.
2. Node.js 22.13+ (Node 24+ recommended; includes built-in node:sqlite) and official GitHub CLI (`gh`) must be on PATH; `gh auth status --hostname github.com` must report authorized access to the private repository.
3. Close the old monitor. Double-click `Start-CI-Monitor.cmd` or run `node server.mjs --open` from this folder. Open http://127.0.0.1:8787.
4. The first fetch may take time. Disconnected/permission errors are shown as such. The console does not start a workflow or VM. The server polls every 60 seconds even if the browser closes. Keep the server running; visible pages refresh every 20 seconds and can display browser notifications. Pass --no-background to disable server-side polling.
5. Optional: close the normal monitor and use `Start-CI-Controls.cmd` to enable cancellation and local release operations. This is a real write capability. It requires an exact typed run ID confirmation, a same-origin session nonce, and rechecks the run status and attempt. GitHub cancellation is asynchronous and its API is not attempt-conditional, so a small race remains. Never retry after an ambiguous result without checking GitHub. No automatic reruns, dispatches, merges, uploads, deployments or GitHub releases. V7 control mode also permits explicit local release operations; reviewed retry requires a separate opt-in launcher.

## V7 additions — executable local delivery and reviewed retry

### Safe defaults and launch modes
- **Start-CI-Monitor.cmd**: read-only monitoring and library inspection. No remote writes or local release mutations.
- **Start-CI-Orchestrator.cmd**: explicit local control mode; enables import, staging promotion, rollback, interrupted-job recovery and existing cancellation. `Start-CI-Controls.cmd` has equivalent server permissions. Do not run as Administrator. Use only from your own trusted OS account; the localhost nonce protects against cross-origin browser requests, not malicious local processes.
- **Start-CI-Reviewed-Retry.cmd**: separately enables the restricted GitHub rerun endpoint in addition to local controls. Never launch this unless you need a retry and have reviewed the source revision. Actual GitHub mutations require typed confirmation and fresh state checks; no automatic retries. Close this process and relaunch read-only mode afterwards.

### Executable delivery pipeline (not a service deployer)
The Orchestration workspace provides fixed execution presets, not an arbitrary command/DAG editor. The real CI build continues to run on GitHub or the separately reviewed isolated VM. Studio does not execute repository code on Windows. The existing `delivery/verify-and-package.sh` is a standalone manual isolated-guest procedure, with all its original gates preserved. It is intended for a separate clean trusted guest checkout with the runner service stopped. Review the script and source before running it. The VM must be capable of using the required Node 24 and dependencies. Do not copy production `.env` or `repx.db` into the guest.

1. Produce a reviewed build using the guest delivery script. Transfer only the following four files via an explicitly approved transfer method (the app never connects to the guest): `STATUS.txt`, `BUILD-INFO.txt`, `SHA256SUMS`, `repx-build.tar.gz`.
2. Place them in `local-delivery/inbox/<40-character-approved-commit-SHA>/` under the extracted V7 directory (normally D:). Do not share this folder with untrusted accounts or jobs.
3. Open Orchestration in explicit control mode; choose Verify & import archive, enter the exact SHA and type the displayed confirmation. The engine checks the status marker and revision in both manifests, verifies the archive's streamed SHA-256 digest, and stores it in `local-delivery/library/` without extracting or executing it. The archive and metadata are content-addressed, not a signed release or a proof of CI provenance. A passing marker is operator-provided evidence; a malicious local author can forge markers and digests. Review actual exact-HEAD CI separately before treating any package as accepted.
4. Select Promote verified archive to staging, choose the release, and type the full displayed confirmation. The stored bytes are rehashed. The SQLite staging pointer uses a generation compare-and-swap; pointer, prior pointer and successful completion record commit together. **No application is launched, extracted, deployed or replaced.**
5. To roll back, choose Roll back to previous staging archive. Only the previous pointer is accepted, and its file is reverified. Rollback updates the local pointer, not a running service or database. The new previous pointer is the one just replaced.
6. The journal shows real local execution events refreshed every two seconds while the Orchestration view is visible. Jobs can finish while the browser is closed if the server is running. On interrupted server shutdown no action is auto-replayed. Start only one monitor; after confirming the previous server is stopped, use Mark interrupted local job for review. Recovery never promotes or deletes files. A crash after archive rename and before the database commit can leave an orphan; the engine refuses overwrite, and manual inspection is required. Back up the whole delivery folder with all monitor processes stopped before upgrades. Do not remove the database, library or staged archives casually.

The local library stores at most 100 archive records, up to 1 GiB per input, with a conservative 8 GiB total admission bound. This does not cap inbox/partial/orphan files, so monitor free disk space. Store paths are fixed, with symlink and file-type checks; no remote upload, extraction, arbitrary command or deployment API. Archive integrity is rechecked before promotion/rollback, but local OS users with write access can modify files and ledger. Keep the delivery folder private; this is not a hardened multi-tenant artifact registry. SQLite history from V5/V6 is retained separately in its original LocalAppData path.

### Reviewed remote retries (restricted intentionally)
In opt-in retry mode, the server checks the exact observed run ID, attempt and full SHA, a freshly queried completed failed/cancelled/timed-out expert push run, repository identity, workflow path, and the Git blob of the workflow at that SHA. The allowlist includes only the independently inspected PR #505 workflow blob `f31cb43c240a64339166b692e518b226146ced9f` (commit `9626b02f2b3843e07619ec917ac1e6c887408652`). The server recomputes the Git blob hash from API bytes and requires the named self-hosted runner to be online, idle and correctly labelled. It rechecks the run before the single fixed rerun API call. Main, PR merge refs, dispatch events, arbitrary workflows, changed workflow revisions and unreviewed blobs are denied. A later workpack workflow revision, including changes from #494, must receive a separate review and allowlist update; no automatic trust expansion. The first successful result is the API's acceptance, not workflow completion. The existing history ledger records requested/accepted/uncertain outcomes and a cooldown prevents immediate repeats. Do not retry an ambiguous response without inspecting GitHub. GitHub APIs are not attempt-conditional, so an external concurrent operator can still race the check. The reviewed workflow references versioned third-party actions; approval of the blob does not prove all source/dependency content is trusted. Only use on your trusted isolated runner after reviewing the exact commit. No guarantee about future pricing or external workflows initiated outside Studio.

Arbitrary dispatch remains disabled: a branch/tag may change after inspection, and the full routing and billing policy needs separate review. No production deployment target has been approved. Raw running GitHub stdout streaming is not implemented; completed logs and observed live step timeline are retained. Multi-repository support and a complete vulnerability inventory are not included in V7.

### V7 verification
Run `node --test tests/*.test.mjs` on Node 22.13+; 45 tests passed in the build environment, with simulated GitHub API responses for mutations and real local temporary-file/SQLite operations. `python tests/browser-ui.py` and `python tests/browser-orchestration.py` require Playwright and Chromium (`CHROMIUM_PATH` if needed). Both passed with isolated fixture responses and no production data. Windows GitHub authentication, actual retry, guest transfer, Hyper-V telemetry and Windows tray alerts still require workstation smoke testing. No remote writes, real reruns or deployment were performed while developing V7.

## V6 additions — actual local infrastructure and Windows alerts
- New Infrastructure workspace: host CPU sampled from operating-system CPU counter deltas (first sample has no CPU percentage); physical RAM, D: logical volume capacity/free space, and named `repx-ci-vm` Hyper-V state, CPU, assigned/demand RAM, vCPUs, uptime and observed attached disk file lengths within the configured D: runner root. Disk file lengths are not guest filesystem utilization, and exclude other files/checkpoint ancestors. Default Switch received/sent counters are cumulative host adapter traffic, not dedicated VM traffic or throughput. Values are not invented or inferred from GitHub runner state.
- `windows/Read-Infrastructure.ps1` executes locally, non-interactively with a fixed path and 8-second timeout. The monitor does not elevate, change permissions, start VMs, use SSH or modify Windows. If the account cannot query Hyper-V, those fields show unavailable. Do not run Studio as Administrator or grant Hyper-V administrator membership merely to read telemetry. If local PowerShell policy blocks the reviewed scripts, telemetry is unavailable; follow your existing local policy for explicitly trusting scripts rather than disabling policy globally.
- Infrastructure samples are collected on demand while that view is visible (20-second refresh, minimum upstream interval 10 seconds, shared in-flight request). Last 60 samples in memory; missing data and long gaps are shown explicitly. Charts are not retained after restart. Low-resource warnings are advisory, not automatic throttling or complete health certification.
- Security evidence workspace: selected attempt's reported audit, runner isolation, build integrity, type-check, browser, Arena multi-tab and budget gate results. Matching step names are observations, not independently certified policy or vulnerability enumeration. No raw vulnerability scores are fabricated. Review actual GitHub security alerts separately.
- Execution timeline: timestamped job steps on a common measured time axis, including overlapping parallel jobs. No projected completion time or synthetic raw logs. GitHub completed-job logs remain available; running raw terminal output still opens GitHub. Implementing live raw streaming would require separately reviewed instrumentation or a supported streaming integration.
- Command palette: click Search or press Ctrl+K (Cmd+K on macOS) to navigate eleven workspaces.
- Optional Windows tray notifications: with the regular monitor running, double-click `Start-CI-Tray.cmd`. The tray companion polls the local read-only completion-event endpoint every 15 seconds, establishes a baseline on launch, and alerts only on newly observed completion transitions, not historical first observations. It collapses multiple completions into one notification; Windows Focus Assist/notification settings may suppress balloons. Use the tray menu to open Studio or exit. Both local server and companion must remain running; no autostart or Windows service installed. No hidden remote actions. The notification cursor is session-local; restarting the tray establishes a new baseline. No guaranteed delivery for transient unobserved runs or gaps outside the bounded ledger.
- Repository scope remains RepX AI. V7 adds fixed local execution presets and opt-in reviewed retries, described above. Arbitrary workflow dispatch, multi-repository administration and service deployment remain deferred. No GitHub billing settings, application repository, VM state or workflows changed during development of this upgrade.

## V5 capabilities retained
- SQLite operations ledger under `%LOCALAPPDATA%\RepX-CI-Studio-v5\history.sqlite` (Linux: `~/.local/share/RepX-CI-Studio-v5/history.sqlite`). Records at most 1,000 observed run attempts and 2,000 activity events; the latest 200 events are shown. Initial observations are not claimed to be transitions. Historical metadata may be sensitive; protect this folder using your OS account permissions. Raw job logs and CLI credentials are not stored in the database. V7 intentionally reuses the V5 history path and compatible schema; stop previous versions before opening V7. Back up the database (including WAL/SHM if present) only after all monitor processes are stopped. To remove history, stop the server and remove the shared V5/V6/V7 history database and companion WAL/SHM files only. Do not delete RepX AI data.
- Automatic background polling with shared request deduplication and bounds. This is not a Windows service; it does not continue after the server terminates. Browser notifications still require an open page. Background snapshots may miss transient changes or runs outside the latest-50 window.
- Activity archive search, outcome filter, pagination and cancellation audit events. Audit distinguishes requested, accepted and unknown outcomes; acceptance is not cancellation completion. The ledger is not immutable or tamper-proof.
- Failed gate diagnostics are based only on GitHub-reported job/step outcomes. Missing jobs do not prove a failure cause. Completed-job log filtering is literal, in memory, and cleared on run/attempt/job changes.
- Delivery gate map and SHA-validated manual command preparation. No remote command execution, no workflow YAML editor, no new paid infrastructure. V7 additionally supports the reviewed retry and local staging operations described above. Dispatch and service deployment remain reviewed outside Studio.

## Features
- Overview, Live pipeline, History, Analytics, Runner fleet, CI/CD operations, Delivery & releases.
- Live run status, step progress, observed durations, queue, runner availability, filtering and charts. No invented ETA. Bounded latest 50 runs and up to 100 jobs for the observed attempt. Job steps are not elapsed-time percentages.
- On-demand logs for observed completed jobs, not live raw streaming; at most 240,000 characters from a successful CLI response (4 MiB CLI output limit). Logs rendered literally, never persisted by Studio. Running logs open in GitHub. Log contents may contain sensitive data.
- Workflow registry, open PRs, exact-HEAD check runs and legacy commit statuses on demand, observed mergeability (not a complete required-check or approval evaluation), deployments, releases and artifact metadata. First pages only, independent permissions, observation timestamps; a missing record does not prove none exists outside the window. No proof of deploy success inferred from a deployment record.
- Review links lead to GitHub for dispatch, rerun, merge and deployment decisions. Inspect routing before rerunning older hosted-runner revisions. No auto paid operations; no guarantee about actions initiated outside Studio.
- Local archive SHA-256 verifier accepts files up to 250 MiB in a secure browser context (loopback); files never sent to server. A digest match is not a signature or release certification.

## Local continuous delivery (manual, reviewed execution)
The included `delivery/verify-and-package.sh` runs the full applicable workpack gates and creates a retained build archive, verification log, build info, SHA256SUMS and status. No deployment target is configured. It requires the integrated revision containing `check:budgets` and fails if that gate is absent. Do not launch this on the host or alongside Actions.

Have Antigravity transfer the script and prepare a fresh, detached, **trusted and reviewed** clone at the exact approved 40-character SHA inside the existing isolated `repx-ci-vm` under `/home/ghrunner/` (not `_work`); do not copy production `.env`, databases, or long-lived credentials into it. Stop the runner service after confirming no jobs are active. From the guest, execute as `ghrunner`:

```sh
bash /path/to/verify-and-package.sh /home/ghrunner/repx-delivery-source APPROVED_FULL_SHA
```

Review the output path and `STATUS.txt`, verify `SHA256SUMS`, retrieve the archive using the existing approved SSH admin channel and review before publishing. Resume the runner service only after completion and cleanup. Retain artifacts outside runner workspace cleanup. The archive contains validated build outputs, not a standalone installer or signed release. This script has been syntax-checked but not run against your actual repository or VM; validate it there before relying on it. No automated VM start/stop or deployment, since those require separate privileged authorization and an explicitly chosen target.

## Security and resource boundaries
Loopback bind, strict Host and Origin, Fetch Metadata checks, required API header, CSP, fixed repo and CLI arguments, allowlisted observed run/job/PR IDs, bounded request/cache sizes and polling, sanitized CLI error responses. Only opt-in cancellation POST is accepted. CLI credentials are not extracted or returned; the service relies on existing CLI login. Not multi-user authentication: other local processes with access can potentially use the service, including cancellation when enabled. Use only on trusted Windows account and do not forward port 8787. The local pipeline runs repo-controlled code; VM isolation and review are prerequisites, not a sandbox guarantee. No automatic billing access or cost calculation. Additional Studio subscription cost is zero; GitHub/account charges and electricity are external.

## Verification
`node --test tests/*.test.mjs` (no dependencies). V8: 55 backend tests; three Chromium fixture suites. Optional `python tests/browser-ui.py` requires Playwright/Chromium, set CHROMIUM_PATH if necessary. Browser tests use test-only injected responses, never production data. No live Windows/GitHub, Hyper-V command execution, Windows tray notification delivery or actual local delivery smoke test performed in this environment. The read-only telemetry collector was tested using injected host and guest responses and a real local Linux host observation. The Windows scripts require workstation smoke testing. The packaged UI uses only live API data. Real credentials, remote writes and VM operations were not used to test this package.
