# V21.0.0-preview.3

- Discover the existing isolated Windows browser environment; pin Playwright 1.66.0; report bounded diagnostic categories and require exact browser result.
- Exact, explicitly confirmed supervisor migration after file replacement with admission locking and verified shutdown.
- Persist offline acceptance separately from installer progress; verify running supervisor against the accepted build.
- Store archive digest before cloud execution; compare checkpoint identities and record deduplicated review-only acknowledgments.
- Recovery inspector, severity indicators, decision history and environment/migration diagnostics.
- Remote worker-loss reattachment remains pending; no cloud resources allocated.

# V21.0.0-preview.2

- Adds Setup-V21.cmd, Windows script inventory, prerequisites, managed supervisor transition, controlled rollback after failed acceptance, and integrated status panels.
- Corrects local JSON error classification, keyboard access, responsive navigation and browser compatibility. See FINAL-VALIDATION.md for open acceptance gates.

# V21.0.0-preview.1

- Added local command centre, project registration, revision-bound gate runs, dependency batches, manual repair control, evidence drafts, source cache, audit and isolated restore drills.
- Extended cancellation detection on Linux and added terminal CPU reservation reconciliation with a preview and explicit confirmation.
- Added supervisor shortcut setup and tray status notifications. Stop hook behaviour changed to journal eligible idle events. Cloud verification requires a deliberate action.
- Use START-HERE.md for installation, docs/OPERATIONS.md for command details and FINAL-VALIDATION.md for limitations. This preview is not a stable release.

# V19.6.0-preview.1

- Verified checkout upgrade, application snapshots, durable rollback intent and admission fencing.
- Durable advisory checkpoint events and local-first recovery review.
- Nine focused offline regression tests. Live recovery after worker termination is not implemented.

# V19.5.0-preview.1

- Exact-identity per-stage remote claims and atomic receipts; read-only result recovery before same-execution reattachment.
- Strict MCP success identity, local checkpoint timeline and corroboration against final remote metadata.
- Isolated mocked subprocess requests, budget forecast headroom and historical P90, read-only upgrade preflight.
- No automatic retry with a new execution identity, no cross-process resume and no cloud allocation during offline tests.

# V19.4.1-preview.1

- Profile-aware Windows lifecycle and supervised local dashboard.
- Bounded child crash restart, identity-aware status, safe stop and explicit tray/logon controls.
- Cross-profile admission guard for cooperating workers; no automatic cloud allocations.
- Account centre observed desktop state, credential record, budget headroom and cleanup evidence.

# V15.0.2 — Gold Release Certification Remediation

Targeted hardening, operational UX, multi-repository safety, CI workflow repair, and sustained reliability verification on `feat/v15-studio-upgrade`:

- **Antigravity & Multi-Repository Hardening**: Enforced normalized `workspacePaths` vs `task.repoPath` validation on explicit-`taskId` hook events (auditing `hook_workspace_mismatch`), bound active `IMPLEMENTING`/`REPAIRING` task `connectionId`/`conversationId` on `SessionStart`/`PreToolUse`/`PreInvocation`, and enforced profile-vs-repository alignment on `/api/orchestration/tasks` and `/api/orchestration/rebind` (`409`).
- **Concurrency, Approval Atomicity & Attempt Preservation**: Wrapped state pre-check, `createApproval()`, and `applyTransition()` inside atomic SQLite `BEGIN IMMEDIATE` transactions on `approve`, `authorize-delivery`, `confirm-delivery`, and `reject`; keyed `createApproval()` lookup on `approval_id`; preserved historical `task_attempts` rows on `/api/orchestration/handoff` when revisions advance.
- **Desktop Operations & Tray Controls**: Added `[switch]$Open` support in `windows/Start-Studio.ps1` for loopback browser opening on start or already-running sessions; added `Restart Studio` and `Stop Studio` actions to `windows/CI-Tray.ps1`.
- **CI Workflow & Certification Coverage**: Fixed YAML block-scalar syntax error from run `48851301848` in `.github/workflows/ci.yml`, added `--with-deps chromium`, added elevated-runner guard in `tests/studio-lifecycle.test.mjs`, added `tests/v15-gold-certification.test.mjs`, and completed 30-minute background soak (`71->76` MiB RSS, `16->10` MiB heap, `282->273` handles, `0` errors, auto-restart verified), 31/31 Playwright suites, 56/56 UI/UX checks, and 14-gate `RepX-AI` disposable E2E (`trusted_local`, with live `repx-ci-vm` VM start documented honestly as blocked by Administrator elevation requirement).

# V15.0.1 — Independent Pre-Merge Remediation

Targeted security, validation, lifecycle, and CI remediation on `feat/v15-studio-upgrade`:

- **Canonical 14-Gate RepX-AI Profile & Release Policy**: Replaced `vm_only_unsupported` placeholders with real executable gates (`npm ci --include=dev --prefer-offline`, `check:structure`, `type-check` with `failFast`, `NODE_ENV=production` `build`, `check:budgets`, `vitest --pool=forks --maxWorkers=1`, linked-worktree `assets:import` + `assets:check-public && assets:check`, `npm audit --audit-level=high`, `verify:browser` with tracked/untracked screenshot restoration inside snapshot, `verify-city-arena-responsive-ux.ts`, `verify-city-arena-multitab-locks.ts`, `check:build`). Rejected zero-required-gate profiles, duplicate gate IDs, and quick/non-release profiles at approval and delivery authorization.
- **Revision, Config Digest & Execution Boundaries**: Enforced immutable task/repo/branch/SHA/profile bindings (requiring explicit `/api/orchestration/rebind`), added full canonical `gateConfigDigest` SHA-256 persisted in `validation_runs` and `approvals`, enforced canonical `github.com` remote matching, failed closed (`STALE`) on missing/inaccessible repo paths, separated `repx-ci-vm` isolated VM execution from opt-in `trustedLocalExecution` (explicitly disclosed as NOT an OS security sandbox), isolated `LOCALAPPDATA`/`APPDATA`/`HOME`/`TEMP`/`REPX_DATA_DIR`/screenshot dirs, and added pre/post SHA-256 tamper verification over Studio control-plane files.
- **Process Tree Termination, Live Telemetry & Delivery Separation**: Added PID-verified tree termination (`taskkill /PID /T /F` + `SIGKILL` fallback + PID confirmation -> `RECOVERY_REQUIRED` if unconfirmed), bounded live subprocess diagnostics (`activeValidationDiagnostics`), cross-task/connection ownership checks, transactional `claimKey` repair-dispatch locking (`dispatch_status='claiming'`, uncertain dispatch -> `RECOVERY_REQUIRED`), strict protojson `hook-relay.mjs` output, and 17-state `DELIVERY_AUTHORIZED -> COMPLETE` confirmation separation (`schema v2`).
- **CI, Browser Suites & Live Verification**: Added `.github/workflows/ci.yml`, cross-platform Playwright runner (`tools/run-browser-suites.py`, `31/31` PASS), live Antigravity `CreateConversation` hook verification, full 14-gate disposable `RepX-AI` E2E lifecycle verification, and Windows port `8787` workstation acceptance.

# V15.0.0 — Local-first AI engineering & CI/CD orchestration upgrade

Major reliability, architecture, security, validation, and UX upgrade across backend and all 14 workspaces:

- **F01–F06 & Forensic Remediation**: Fixed stale Windows runtime state & process identity verification (`windows/Studio-Common.ps1`, `Start-Studio.ps1`, `Stop-Studio.ps1`, `Get-StudioStatus.ps1`), repo-relative lifecycle tests (`tests/studio-lifecycle.test.mjs`), separated runtime SQLite/logs via `.gitignore` + `defaultDataDir()`, clean-staging manifest & ZIP builder (`tools/stage-release.mjs`), quiet navigation chrome vs discoverable data scrollbars (F06), `localhost` Origin parity (BUG-01), nav `aria-label` coverage (BUG-02), accessible modal confirmation dialogs replacing `prompt()`/`confirm()`/`alert()` (BUG-03), unknown `run_attempt` accuracy (BUG-04), expanded secret redaction (`redact.mjs`, BUG-05), safe non-JSON fetch handling (BUG-06), process/schema `/api/health` telemetry (BUG-08), reconnect session refresh (BUG-09), and relocated `#studioComparison` into Pipeline Studio (BUG-10).
- **Antigravity Integration & 16-State Lifecycle**: Added `orchestration-store.mjs`, `state-machine.mjs`, `antigravity-adapter.mjs`, and `antigravity/hook-relay.mjs` supporting official hooks, `fullyIdle` handoff guards, loopback `ConversationService` Connect probing, heartbeat staleness, and startup `RECOVERY_REQUIRED` reconciliation.
- **Independent Validation Engine & Repair Intelligence**: Added `validation-engine.mjs` executing configurable quality gates inside isolated detached `git worktree` snapshots with stripped credentials, 10 explicit gate statuses, SHA-256 `evidenceDigest`, automatic staleness detection, 6-category failure classification, repeated-failure escalation, and compact secret-redacted repair packages.
- **Human Approval Centre & All 14 Workspaces**: Upgraded Mission Control, Live Pipeline, Run History (side-by-side attempt diff), Analytics, Runner Fleet, Infrastructure, Security (local orchestration audit table), Operations, Activity Archive, Orchestration, Pipeline Studio, Deployment Control, Assurance Lab (10-state gate table & output viewer), Delivery & Releases, and Workspace Preferences.

# V14.1.2 — Detached background lifecycle & least-privilege startup scripts

Added detached, non-administrator Windows lifecycle scripts (`Start-Studio.ps1`, `Stop-Studio.ps1`, `Restart-Studio.ps1`, `Get-StudioStatus.ps1`, `Install-StudioStartup.ps1`, `Uninstall-StudioStartup.ps1`) with duplicate-instance guard, non-destructive port-conflict detection, bounded log rotation, and controlled restart supervision.

# V14.1.1 — Live CI synchronization repair (patch)

Fixed initial/background overview polling that never ran (single-flight argument misuse), localhost Host acceptance with strict Host/Origin equality (DNS-rebinding and cross-origin rejection), query-string-safe routing with 3 s `?refresh=1` cooldown, active/queued runs prioritised, and separate read-only SSH VM telemetry (fixed command, `BatchMode`, `StrictHostKeyChecking=yes`, 3 s connect / 6 s total timeout) with admission state. Rollback package: `D:\WorkStation\RepX-CI-Backups\studio-v14.1-pre-sync-fix-2026-12-09`.

# V14.1 — Security boundary hardening

Exact observed SHA authorization, duplicate job/PR rejection, clock rollback cache revalidation, strict runner readiness, atomic no-overwrite archive publication. 161 Node tests passed serial and parallel; six browser fixtures passed including 98 integrated navigation checks. See `V14.1-START-HERE.md`.

# V14.0 — Verified remediation

Stable workflow identity, additive backward-compatible history metadata, strict release inventory, independent release/protocol versions, explicit local-edit permissions, adaptive mobile overview and acceptance verification. See `V14-START-HERE.md` and `V14-VALIDATION.md`.

# V13.10 — Final release candidate

- Consolidated V13.1–V13.9, updated acceptance inspector for exact completed job/step comparison and security limits, added offline release manifest verification and manual acceptance matrix.
- Application runtime and backend unchanged from V13.9. 146 Node tests pass serial and parallel; 29 browser fixtures pass; real cross-port browser test blocked by environment policy. Native workstation acceptance remains pending.

## V13.9 — Performance & Accessibility

- Suspend periodic browser polling in hidden documents; resume active-workspace polling on visibility return.
- Batch graph pointer rendering by animation frame and retain static minimap geometry; avoid redundant DOM mutations.
- Improve mobile keyboard navigation, route focus, pipeline selection/reorder focus, coarse pointer sizing and forced-color focus.
- 139 Node tests, ten targeted inherited browser fixtures, one new browser fixture, integrated 98 checks. See V13.9-START-HERE.md.

## V13.8 — Security Hardening

- Expire and invalidate observed request scopes, exclude ambiguous run identities, fence late log/job responses and recheck control preflight.
- Strengthen best-effort log masking and archive descriptor/path consistency checks.
- Persist browser-local recovery reminders, expose server scope diagnostics and retain existing permissions and schema.
- 135 Node tests; seven browser suites including integrated navigation; see V13.8-START-HERE.md.

## V13.5 — Pipeline Intelligence

- Add deterministic DAG analysis, tied longest unweighted chains, dependency depth and transitive impact; validate against backend on all four-check edge configurations.
- Separate saved-definition request readiness from draft editing, retaining backend authority.
- Compare immutable saved topology with recorded evidence, count missing and ambiguous rows, flag identity mismatches and inconsistent passes; preserve original export.
- 109 Node tests, new browser fixture, four targeted inherited fixtures and integrated 98-check navigation pass. No backend/schema/deployment permission changes. See V13.5-START-HERE.md.

# V13.3 — Premium Interaction

- Add contextual graph facts, overview map and node centering; retain matching graph interaction state while refreshing actual evidence.
- Add resource timeline sample crosshair and presentation-only browser preferences.
- Preserve all backend modules and execution restrictions. 92 Node tests and 23 browser fixture suites passed, including 98 integrated navigation checks. See V13.3-START-HERE.md for exact scope and limitations.

# Premium UX Part 13 — Delivery & Releases

- Complete the four-phase planned delivery canvas and 16-gate list. Add inventory KPIs, release-state donut, expandable filtered and paginated inventory. Preserve local checksum and exact-commit command preparation.
- All 14 workspaces now have dedicated premium redesigns. No backend source or runtime dependency changes.
- See FINAL-VALIDATION.md for actual integrated test results and remaining workstation gates.

# Premium UX Part 12 — Deployment Control

Interactive local operation graph, revision comparison, journal distribution and timeline, searchable deployment evidence, confirmation invalidation on revision or serving-state changes. Backend unchanged; 86/86 serial and five browser suites pass. Parallel concurrency finding remains open. See V12-PREMIUM-UX-PART-12.md.

# Premium UX Part 6 — Infrastructure Intelligence

- Interactive local infrastructure inventory topology with movable nodes, dynamic connectors and node inspection.
- Storage capacity ring, resource-series and sample-range controls, accessible sample inspector, cumulative switch byte comparison.
- Missing measurements remain unavailable; no physical network links or throughput inferred. Existing backend and maintenance logic unchanged.
- Verified 86 backend tests and five targeted browser suites (Infrastructure Premium, shared UI, hardening, Analytics, Runner Fleet).

# V12 — Operational reliability

- Unified upstream admission, bounded response cache, byte-counted JSON payloads and socket timeouts.
- Added best-effort recognizable credential masking for completed logs.
- Added actual runtime diagnostics to Infrastructure.
- Added offline SQLite and indexed archive backup/verification, plus non-overwriting recovery export.
- 86/86 Node backend tests; seven fixture-rendered browser suites.
- Production deployment remains locked; Windows live acceptance remains pending.

# V11 — Deployment control

- Added bounded streaming gzip/tar verification, memory-only static file serving, separate localhost preview origin and restrictive browser policy.
- Added explicit staged activation, validated rollback, stop, resume and durable generation/journal state.
- Added dedicated opt-in launcher and responsive Deployment control workspace. Existing remote controls remain independently disabled.
- All 72 V10 tests plus four deployment tests passed (76 total); six browser fixture suites passed. Linux HTTP activation and rollback verified with temporary test builds. Actual Windows installation and reviewed RepX archive compatibility pending.
- Production backend/service deployment, automatic dispatch and GitHub mutations remain prohibited.

# V10 — Pipeline Studio

- Added immutable saved verification DAGs, dependency validation, deterministic sequential execution and prerequisite blocking.
- Added persistent execution journal with unconfirmed interruption records and JSON export.
- Added responsive composer, graph, saved-definition selection and evidence table.
- New API uses primary-only scope and existing origin/request and upstream-read boundaries.
- 72 backend tests and five Chromium fixture suites passed; Windows acceptance pending.
- No arbitrary command runner, remote dispatch, deployment or paid service added.

# V9 — Repository Portfolio

- Fixed missing favicon with a local SVG asset and explicit server route.
- Made the existing symlink-rejection test work with NTFS junctions on non-elevated Windows.
- Added validated local repository configuration, separate localhost sessions, and isolated SQLite history, caches and run/job lookups.
- Added repository switch links and selected-scope UI; additional repositories are read-only and cannot use RepX-specific controls, release library or evidence policy.
- Preserved primary history and release engine; no automatic repository discovery, workflow mutations or deployment.
- 67/67 backend tests, four fixture browser suites; real cross-port browser navigation requires workstation acceptance.

# V8.1 — workstation acceptance tooling

- Added a read-only, sanitized workstation inspection report with exact run SHA/attempt comparison.
- Added Windows acceptance launcher and explicit manual acceptance requirements.
- Seven new regression tests; 62 total pass locally. Actual Windows acceptance remains pending.
- No application runtime, UI, repository or infrastructure changes.

# V8 — Release assurance and operational hardening
- New executable read-only assurance plan with fixed permitted checks, reorderable stages, fresh exact-run and attempt identity, final revision fence, named gate and route-budget verification, reviewed workflow routing, runner readiness, real local archive rehash, timestamped JSON export.
- Durable atomic remote action claims keyed by run, attempt and operation; fail-closed across restart/concurrent instances, retained V7 request recognition and bounded capacity.
- New Assurance lab, midnight/OLED toggle, SVG controls, responsive evidence table and accessible execution progress. No sample production data.
- 55 backend regression tests pass; all three Chromium fixture suites pass, five responsive widths tested. Existing V7 tests retained; retry test updated to assert stricter replay behavior. Actual Windows/VM/real GitHub authentication and deployment remain unverified. No new paid dependencies, no remote changes.

# V7 — Release flight deck
- New orchestration workspace: fixed executable import, promote, rollback and recovery presets, real local operation journal, and content-addressed artifact registry.
- Separate SQLite release ledger; exact SHA and status/manifest checks, streamed SHA-256, archive size/quantity limits, no extraction, no arbitrary paths or shell execution. Staging promotion/rollback revalidates stored bytes and commits pointer plus completion atomically. Recovery is explicit and does not replay interrupted operations.
- Separate opt-in reviewed expert-push rerun mode, one approved workflow Git blob, fresh state/runner checks, exact typed confirmation, fixed API endpoint, request auditing and cooldown. Other refs/workflows fail closed; no automated dispatch or production deployment.
- Premium responsive orchestration workspace, SVG icons, artifact registry and local journal; existing ten workspaces preserved. No demonstration data in production.
- Tests: 45/45 backend tests (31 retained + 14 new); existing and new Chromium flows passed at five screen widths; live Windows/VM acceptance pending. See README for policy, scope and limitations.

# V6 — Infrastructure intelligence

- Actual host CPU/RAM, D: drive, named Hyper-V VM and Default Switch counters; no fake metrics or privilege escalation.
- Bounded sampled resource chart with unavailable states; threshold warnings.
- Selected-attempt security evidence, timestamped execution timeline and keyboard navigation palette.
- Read-only Windows tray completion alerts, using the existing SQLite observation ledger.
- Reuses V5 history path and schema; previous UI, operation and delivery functionality retained.
- 31/31 backend regression tests; Chromium responsive coverage at five widths; Windows-specific runtime verification remains pending.
- No new dependencies, workflow mutations, paid services or application repository changes.

---

# V5 — operational reliability

## Added
- Durable, bounded SQLite ledger keyed by run and attempt; transition deduplication and monotonic snapshot handling.
- Server-side read-only polling, independent of browser visibility, with observed timestamps.
- Local cancellation intent/result events; ambiguous upstream failures explicitly require manual review.
- Activity archive, failed-step evidence, in-memory log filtering, and 16-stage reviewed delivery map.
- Refined dark theme, responsive archive records and pipeline diagnostics.

## Verification
- 26 Node backend tests (including five new persistence, background polling and audit tests).
- Browser suite covers eight views, fixture data isolation, failure diagnostics, literal log search, archive filter, exact-SHA command preparation and 320/390/768/1024/1440 widths.
- Syntax checks for app.js, server.mjs, history.mjs and delivery script.
- No GitHub operations against real credentials, no actual VM or Windows execution in this environment.

## Remaining boundaries
- True streaming of running-job raw logs, Windows tray/service notifications, hardware telemetry, multi-repository scope, graphical executable pipeline builder and deployment/rollback automation are not implemented. The gate map prepares manual delivery; it is not a visual workflow editor.
- V4 read-only defaults and optional cancellation remain. No automatic dispatch/rerun, merge, release publication or deployment. Review historical workflow routing in GitHub before any rerun to avoid hosted compute.
- Actual billing figures are not collected; additional Studio subscription is zero, external charges remain outside Studio's control.

## V12 Premium UX Edition — Part 1
- Reference-inspired Mission Control: dark presentation, compact metric cards, interactive planned dependency canvas, recent activity, actual resource trends and evidence links.
- Pipeline Studio: interactive draft and separate historical evidence graphs; filterable recorded evidence table; original validation and export semantics retained.
- No server module or database schema changes. No new runtime dependencies. Native Windows acceptance pending.

## V12 Premium UX — Part 2: Live Pipeline

- Added a job-specific, observed step sequence canvas using the shared draggable SVG graph engine. The graph displays API-reported order within the selected job only, not inferred workflow dependencies. No graph is shown when observations are stale or unavailable.
- Added attempt-scoped job selection, reported completion/failure/running counts, step inspector, filtered step evidence table and completed-job log selection. Existing log fetching remains explicit and completed-job only. Graph displays at most 48 steps; the table retains all reported steps for the selected job.
- Improved graph row transitions, table widths, execution timeline tracks, failure cards and console scroll controls. Layout changes do not modify execution definitions.
- Backend and operational launchers remain unchanged. No new runtime dependencies, routes, permissions or remote operations.
- Verified: 86 backend tests, seven inherited browser fixture suites, Premium UX graph suite, new Live Premium suite. Real Windows acceptance remains outstanding; running-job raw logs remain unavailable locally.

## V12 Premium UX — Part 3 (Advanced Analytics)
- Dedicated analytics layout with four sample-scoped KPIs, selectable SVG elapsed-duration area plot, stacked workflow outcome counts, UTC reliability calendar, host-resource trend and searchable/sortable run evidence table.
- Explicit coverage, timestamp and denominator semantics; disconnected clearing and repository scoping. No backend changes or new dependencies.
- Regression evidence and upgrade notes in `V12-PREMIUM-UX-PART-3.md`.

## V12 Premium UX Part 4 — Run History

- Dedicated history KPI row, observed outcome distribution and bounded sample coverage.
- Combined workflow/branch/status/attempt/search filters, pagination, duration bars, expandable revision evidence, exact-attempt navigation and links.
- Clear history on disconnected polling; preserve the shared overview table, backend and all previous redesigns.
- Added isolated browser history regression. Verified 86 backend tests, history, shared UI, analytics and portfolio rendering; no native Windows acceptance in this phase.

## Premium UX Part 5 — Runner Fleet
- Added repository-scoped interactive inventory topology, availability distribution, searchable/filterable capability table, selected-attempt job assignment evidence and independent unavailable states.
- Backend unchanged; 86 backend tests and four browser suites verified.

## Premium UX Part 7 — Security Evidence

- Added interactive run-to-gate association graph, observed coverage distribution, exact revision inspector and filterable individual step evidence. Preserves original seven gate-name matching rules and local operating boundaries.
- 86 backend tests and four selected browser suites passed; Windows acceptance remains outstanding.

## V12 Premium UX Part 8 — CI/CD Operations
- Interactive observed repository inventory topology, exact-HEAD coverage ring, searchable inventory tables and expandable PR evidence.
- Separate check-run and commit-status evidence, HEAD mismatch rejection and selection invalidation when PR HEAD changes; failed inventory refresh clears stale records.
- All prior workspaces retained; backend files unchanged. 86 backend tests passed; Operations, shared UI, portfolio rendering and Security Evidence browser suites passed. Native Windows acceptance pending.

## V12 Premium UX Part 9 — Activity Archive
- Redesigned archive with retained attempt distribution, interactive UTC activity calendar, SVG icon KPIs, searchable attempt records and sequence-ordered activity/control journal.
- Added exact attempt drill-down, event type filters, date selection, expandable commit and bounded paging.
- Preserves local historical observations when GitHub is offline; clears unavailable local ledger; reports write-error incompleteness.
- Existing 86 backend tests unchanged and passing; four browser suites passed this phase. Fixed mobile overflow during verification. See V12-PREMIUM-UX-PART-9.md for limitations.

## V12 Premium UX Part 10 — Orchestration
- Interactive planned release graph and staging/rollback pointer cards; recorded journal remains separate.
- Searchable release evidence table, byte distribution by pointer role, operation-specific event timeline.
- Clear old typed confirmations when observed staging or operation state changes; block ordinary actions while interrupted.
- Five browser suites passed; 86 backend tests passed serially. Initial parallel baseline failed one existing timing-sensitive assertion; see Part 10 guide.
- No backend or remote workflow changes.

## V12 Premium UX Part 11 — Assurance Lab
- Added flexible planned/recorded verification canvas, revision inspector, planned/pass/fail/other KPIs, consistent outcome donut and progress, searchable evidence table and distinct missing-check state.
- Invalidates report/export on stale or changed observed revision; rejects mismatched or malformed evidence rows; incomplete returned checks cannot display a successful selected-check result.
- Retains existing check order controls, archive prerequisite, read-only API and JSON export. Visual arrangement is not an execution mutation.
- 86/86 backend serial; original and new assurance, shared UI, portfolio rendering and premium orchestration browser suites passed. Existing Part 10 parallel assertion remains open.

## V13.2 — Modular architecture & evidence state
- Twenty ordered feature source fragments and deterministic frontend build; existing single-script runtime preserved.
- DOM-free evidence request coordinator and shared overview refresh.
- Exact run/attempt/SHA fencing, removed-job log invalidation and reconnect freshness protection.
- Six Node tests and one browser race suite added. See V13.2-START-HERE.md for validation and outstanding gates.

## V13.4 — Evidence-based failure intelligence
- Exact-attempt diagnostic panel with observed failure counts, eight bounded log-pattern categories and guided read-only inspection.
- Related failed-run label matches, clearly separated from causal attribution; log evidence invalidates with its selection and connection.
- Eight additional Node tests and a browser diagnostics fixture; targeted regression results and remaining acceptance gates in V13.4-START-HERE.md.

## V13.6 — Operational Recovery
- Advisory recovery workbench, bounded incident timelines, hypothetical staging pointer changes, exact accepted-request reconciliation.
- Attempt-sensitive retry confirmation, uncertain-request review gate and submission confirmation invalidation. Backend and deployment locks preserved.

## V13.7 — Analytics & Forecasting
- Added deterministic bounded-sample workflow/branch performance comparisons and robust slow-duration flags; explicit sample denominators and abstention rules.
- Added observed runner busy-state snapshot, and short-horizon resource scenarios with sample size, slope, fit statistics and advisory threshold assessment. No inferred missing observations, new polling or execution permissions.
- 128/128 Node tests; new analytics browser fixture and five targeted inherited fixtures passed, including 98 integrated navigation checks. See V13.7-START-HERE.md for assumptions and limitations.

## 21.0.0-preview.4 — consolidated candidate
- Guided manifest-bound script preparation and exact-release resume; integrated offline acceptance and optional startup/operational checks.
- Exact Preview 3 migration and rollback baseline; no forced process kills.
- Local plan identity and evidence review; advisory dependency-aware routing; gate latency intelligence; observed recovery timeline; cache prune precheck.
- Live remote reattachment, automated hybrid execution and live Antigravity remain outstanding. See docs/CONSOLIDATED-SCOPE.md.

## 21.0.0-rc.1 — local engineering candidate
- Verify exact installed Git checkout from external installer without relaxing strict staging.
- Native migration from accepted Preview 4 and exact application-file rollback.
- Explicit single-use IDE idle receipt to local verification, with durable claim and result audit.
- Handoff requires exact full local gate evidence; focused and legacy runs cannot qualify.
- Guard against abort registration race and unsupported Linux-only gates.
- 11 additional tests. This is not production certification.
