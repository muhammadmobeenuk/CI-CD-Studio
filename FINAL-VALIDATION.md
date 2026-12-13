# RepX CI-CD Studio V19.1 · Cloud-first verification

Read [V19.1.md](V19.1.md) first for installation, limits, Antigravity and GitHub. Use START.cmd for the dashboard and Verify-V19.cmd for Windows checks. This preview requires live acceptance on your account and workstation.

---

## Previous release reference

# V14.1 validation — offline, Node 22.16.0

Baseline V14.0, 153 inherited tests. Final parallel and serial Node runs each passed 161/161, zero failures/skips. Eight added adversarial tests exercise cancellation SHA changes, wrong SHA evidence requests, duplicate/mismatched job IDs, ambiguous PR inventory, backwards clock cache revalidation, missing SHA log/cancellation denial, incomplete/ambiguous runner readiness, and no-overwrite archive publication. Existing isolation and cancellation test fixtures now supply actual SHA fields where required; existing assertions retained.

Frontend build reproducibility passed. Five targeted browser fixtures completed with exit code 0: security premium, state races, operations premium, pipelines, recovery premium. Integrated navigation independently completed with exit code 0: 98/98 checks across 14 workspaces and seven widths (320–1920), zero page errors, zero POST requests. The first combined browser command timed out; integrated navigation was rerun independently. Browser fixtures are not live backend/GitHub acceptance. No live writes or production deployment performed.

Four operational backend modules changed: server, retry policy, evidence and release engine. Release version metadata and fixture expectations updated. No database schema changes or new dependencies. Linux local hard-link behavior tested; Windows support must be checked on the target filesystem. This is not an external audit or production certification.

---

# V14.0 validation supersedes the historical V13.10 results below

See `V14-VALIDATION.md` for the current offline evidence and pending gates.

# V13.10 — Final release candidate validation

- Source baseline V13.9: 139/139 Node tests passed. Final Node 22.16.0 parallel and serial suites each 146/146 passed, zero failures/skips; four acceptance and three release-manifest tests added.
- Full browser sweep: 29/30 scripts exited successfully, one blocked at initial navigation by `net::ERR_BLOCKED_BY_ADMINISTRATOR` (`browser-portfolio.py`). No actual cross-port browser success is claimed. Other 29 fixtures passed, including integrated navigation (98/98, 14 views × seven widths, zero page errors and POSTs). See `acceptance/fixture-results.tsv`.
- Bundle reproducibility, app.js syntax and delivery shell syntax passed. Runtime app.js, index.html, all frontend sources, all 11 root backend modules and delivery script unchanged from V13.9. Maintenance fixture tests passed with actual temporary SQLite backup, checksum validation, recovery inspection export, and claim preservation; actual workstation data not touched.
- Final package manifest checked against shipped files. No new runtime dependencies, DB changes, actual GitHub writes, expanded control permissions or production deployments.
- Native Windows/GitHub, real secure-context checksum, cross-port portfolio, actual data migration/recovery, tray, comprehensive accessibility, security review and sustained performance remain pending. Workstation acceptance is NOT RUN, not passed. Earlier release results below are historical.

---

# V13.9 validation — Performance & Accessibility

- V13.8 baseline 135/135; V13.9 final Node parallel regression 139/139 pass (Node 22.16.0), no failures/skips. Four new tests in `tests/performance-utils.test.mjs`.
- Ten distinct inherited targeted browser fixtures passed: UI, premium UX, interaction-premium, state-races, deployment-premium, assurance-premium, orchestration-premium, pipelines, pipeline-intelligence and assurance. First seven ran before the final targeted focus adjustments; affected assurance/pipeline suites reran afterward.
- New browser-performance-accessibility fixture passed on final source: static minimap link identity, reduced motion, simulated hidden polling pause/resume, mobile inert/focus loop, route heading focus, draft checkbox focus, assurance boundary focus, five representative text/background pairs in each theme (minimum 8.83:1), zero POSTs and page errors.
- Integrated navigation: 98/98 pass on final source, 14 views x seven widths (320–1920px), zero errors and POSTs; clean independent exit. An earlier combined process timed out before integrated completion; independent rerun passed.
- Reproducible bundle, JS syntax and delivery shell syntax checks passed. All 11 root backend modules and the delivery script unchanged from V13.8. No new runtime dependencies or database schema changes.
- Not a live workstation or comprehensive WCAG audit. Outstanding: native Windows/GitHub, real visibility lifecycle and storage, screen reader/assistive technology, zoom/reflow, comprehensive contrast/target checks, long-running memory and resource profiles, remaining inherited browser fixtures. No real remote writes or deployments performed.

---

# V13.8 validation — Security Hardening

- Node 22.16.0 parallel regression: 135/135 passed, no failures/skips. Seven new adversarial tests in `tests/security-scope.test.mjs`.
- Five inherited browser fixtures: hardening, security-premium, recovery-premium, orchestration and orchestration-premium — all PASS.
- New `browser-recovery-storage.py`: PASS; simulated storage across a fresh document, manual reconciliation and confirmation reset, no writes after reload. Actual browser-origin persistence not established.
- Integrated navigation: 98/98 PASS (14 views × 7 widths, 320–1920px), zero page errors/POSTs; exit 0.
- `node --check server.mjs`, `node --check app.js`, `node tools/build-frontend.mjs --check`, `bash -n delivery/verify-and-package.sh`: PASS.
- Two backend modules changed: server.mjs and release-engine.mjs. Other nine root backend modules and delivery script unchanged versus V13.7. No schema changes, extra runtime dependencies or permission expansion.
- Remaining gates: actual Windows and live GitHub, true browser storage and multi-tab behavior, filesystem races/Windows path semantics, complete security review, full accessibility, long-running performance and remaining inherited browser suites. All operations tested with isolated fixtures; no live GitHub mutations or production deployment.

---

## Earlier validation (historical)

# V13.6 validation — Operational Recovery

- Node 22.16.0: **118/118 passed** (parallel), zero failures or skips; nine new recovery unit tests.
- New `browser-recovery-premium.py`: PASS, six widths; generation, exact attempt, stale evidence, uncertain responses, manual review, and no automatic retry. Two explicitly triggered simulated POSTs only; no real writes.
- `browser-orchestration.py`, `browser-orchestration-premium.py`: PASS after final code changes.
- `browser-integrated-premium.py`: PASS, 98/98 checks (14 workspaces × seven widths), zero page errors and POST requests, exit 0.
- Syntax and reproducible frontend build check: PASS. All 11 root backend modules and delivery script unchanged from V13.5.
- Other inherited browser suites not rerun. Native Windows/live GitHub, actual crash recovery, data migration, sustained resource and comprehensive accessibility tests remain outstanding. UI reconciliation flags are session-memory only; no new runtime dependencies, schema changes, or execution permissions. No live workflows or production deployments requested.

---

## Prior validation (historical, not rerun here)

# V13.5 validation — Pipeline Intelligence

- Node 22.16.0: **109/109 passed**, 0 failed/skipped (parallel run). Nine added pipeline intelligence tests; all 4,096 directed four-node graph configurations agree with backend validity.
- New `browser-pipeline-intelligence.py`: PASS (six widths, zero POSTs).
- Inherited `browser-pipelines.py`, `browser-premium-ux.py`, `browser-interaction-premium.py`, `browser-assurance-premium.py`: PASS.
- `browser-integrated-premium.py`: PASS, 98/98 checks, 14 workspaces × 7 widths, zero page errors and POSTs, exit 0.
- `node --check app.js` and reproducible bundle check: PASS.
- All 11 root backend `.mjs` modules and the delivery script unchanged from V13.4; no new dependencies or storage schema changes.
- Other inherited browser suites not rerun this phase. Native Windows, live GitHub, actual migration/recovery, browser SHA-256, tray notifications, cross-port navigation, accessibility and sustained performance remain outstanding. No live remote or deployment actions performed. See V13.5-START-HERE.md.

---

## Prior release validation (historical; not a V13.5 rerun)

# V13.3 validation

Current results: 92/92 Node tests, 23/23 isolated browser fixture suites, including 98/98 integrated disconnected navigation checks (zero page errors and POST requests). The final chart edge tolerance adjustment was followed by full Node, interaction and infrastructure reruns. All root backend .mjs runtime modules unchanged from V13.2. See V13.3-START-HERE.md for coverage and remaining gates. Prior release records follow for historical reference only.

# Final validation — V12 Premium UX

## Results
- Backend regression: 86/86 passed in serial execution, Node 22.16.0. No skipped or failed tests in that run.
- Browser fixtures: 20/20 passed. The independent all-workspace disconnected navigation suite also passed 98/98 checks (14 views × seven widths), zero page errors and zero POST requests. These are fixture tests, not a live Windows/GitHub acceptance or a comprehensive accessibility audit.
- `node --check app.js` and `bash -n delivery/verify-and-package.sh`: passed.
- Backend source modules: byte-for-byte identical to the original V12 ZIP (12 .mjs files checked, excluding tests). Existing delivery script unchanged.
- No production runtime dependency added. No remote workflows or deployment triggered.

### Individual browser fixture results
- `browser-analytics-premium.py`: PASS
- `browser-archive-premium.py`: PASS
- `browser-assurance-premium.py`: PASS
- `browser-assurance.py`: PASS
- `browser-delivery-premium.py`: PASS
- `browser-deployment-premium.py`: PASS
- `browser-deployment.py`: PASS
- `browser-hardening.py`: PASS
- `browser-history-premium.py`: PASS
- `browser-infrastructure-premium.py`: PASS
- `browser-live-premium.py`: PASS
- `browser-operations-premium.py`: PASS
- `browser-orchestration-premium.py`: PASS
- `browser-orchestration.py`: PASS
- `browser-pipelines.py`: PASS
- `browser-portfolio-render.py`: PASS
- `browser-premium-ux.py`: PASS
- `browser-runner-premium.py`: PASS
- `browser-security-premium.py`: PASS
- `browser-ui.py`: PASS
- `browser-integrated-premium.py`: PASS, 98 navigation and viewport checks.

### Remaining acceptance gates
- Native Windows and genuine current GitHub observations: not tested for this final package. The earlier V8.1 report does not certify the final frontend.
- `browser-portfolio.py`: not run in this final sweep because localhost browser navigation is blocked in this environment. Portfolio rendering fixtures passed; real cross-port navigation remains a workstation gate.
- Successful SHA-256 browser digest comparison in secure localhost context: not tested here. The new fixture exercised unavailable Web Crypto, changed-input invalidation and exact-SHA command validation. The existing real archive checksum backend tests passed.
- Prior parallel timing-sensitive concurrency assertion: unresolved. Serial run passed; the exact count of admitted requests is not an invariant under staggered arrivals. No backend or test relaxation performed to close it.
- Full accessibility, long-running resource use, actual tray notifications, Hyper-V authorization and real data migration: workstation review required. Production deployment remains locked. Additional subscription cost £0; external account billing not verified.

## Backend test output summary
```
1..86
# tests 86
# suites 0
# pass 86
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 5810.427258
```

## Integrated responsive result
```
320 14 views PASS
390 14 views PASS
768 14 views PASS
1024 14 views PASS
1280 14 views PASS
1440 14 views PASS
1920 14 views PASS
Integrated disconnected navigation: 98 checks, zero page errors, zero POST requests PASS
```

## V13.4 incremental validation
- Node 22.16.0: 100/100 tests passed, no skipped or failed tests.
- New diagnostic browser fixture: PASS. Four inherited targeted suites: PASS (`browser-ui`, `browser-live-premium`, `browser-state-races`, `browser-interaction-premium`).
- Integrated disconnected navigation printed 98/98 PASS, zero errors/POSTs; outer command timed out after output, clean process exit not captured. Other inherited suites not rerun.
- See V13.4-START-HERE.md for diagnostic boundaries and outstanding native acceptance. Prior validation sections describe prior versions only.

## V13.7 — Analytics & Forecasting validation
- Node 22.16.0, `node --test tests/*.test.mjs`: 128 tests, 128 pass, 0 fail, 0 skipped; includes 10 new analytics unit tests.
- New `browser-analytics-intelligence.py`: PASS (workflow/branch sample separation, anomaly flag, exact evidence ID, runner snapshot, bounded projection, abstention, disconnected clearing, literal-safe content, 6 viewport widths on both affected views, zero writes/page errors).
- Targeted inherited browser fixtures (clean exit code 0): `browser-analytics-premium.py`, `browser-infrastructure-premium.py`, `browser-runner-premium.py`, `browser-interaction-premium.py`, `browser-integrated-premium.py`. Integrated 98/98 across 14 views × 7 widths, zero errors and zero POSTs. Other inherited browser suites not rerun in this phase.
- Generated bundle matches manifest; `node --check app.js` passed. All 11 root backend .mjs files and delivery script unchanged from V13.6. No added runtime dependencies or remote mutation.
- Model uses bounded samples and advisory conditional linear continuation, not calibrated forecasting or causal attribution. Native Windows/GitHub acceptance, real data calibration, long-running performance, accessibility and all outstanding workstation checks remain unverified.
