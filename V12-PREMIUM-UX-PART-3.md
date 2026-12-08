# V12 Premium UX — Part 3: Advanced Analytics

## Install
Extract the complete ZIP to `D:\WorkStation\RepX-CI-Studio-v12-Premium-UX-Part3\`. Stop previous Studio processes, retain all SQLite history and `local-delivery` stores, and follow the existing V12 backup and upgrade instructions. Do not overwrite a newer ledger or restore older control claims. Launch `Start-CI-Monitor.cmd` and select Analytics. No new runtime dependencies or remote actions are required.

## Analytics semantics
- This workspace uses only the selected repository's existing `/api/overview` observation, not a complete historical dataset. The current API returns a bounded recent-run sample. All/7/30-day filters use run `updated_at` relative to the observation timestamp, not the browser clock. Undated records can appear in the all-observed sample but not date-filtered windows.
- Success share = successes / all completed runs, including cancelled and other outcomes in the denominator. Running and queued runs are excluded. Missing observations are displayed as an em dash. Observed empty samples have zero records but no meaningful success rate.
- Completed elapsed duration = `updated_at - run_started_at` in seconds; invalid or missing timestamps are excluded. This is an elapsed proxy, not billed runner time or an exact measured CI execution duration. Median uses the middle one or two observations; P90 uses nearest rank. Small samples are descriptive, not predictive.
- Duration plot is ordered by reported update time with equal spacing per sample (not a proportional time axis). Select a point by pointer, Enter or Space; Inspect opens Live Pipeline for the exact observed attempt, subject to the existing fresh attempt checks.
- Stacked bars compare counts on a common scale, with explicit outcome counts. Reliability calendar uses 30 UTC dates, grouped by reported update date for completed runs and constrained by the selected filters. An em dash means no observed completions in this sample, not zero repository activity.
- The local resource panel uses the existing host telemetry, independent of the workflow filter; no causal attribution or historical reconstruction. It is hidden in secondary repository sessions.
- Evidence table search, outcome filter and duration sorting are local to the displayed sample. These table-only filters do not alter chart denominators. Disconnect clears the run charts and table rather than silently displaying stale counts.

## Verification
- 86/86 backend tests passed on final package source.
- New analytics browser suite passed: calculations, filters, missing data, keyboard point selection, exact attempt navigation, resource rendering, disconnected clearing, 320–1440px responsiveness.
- Premium UX graph suite, shared UI regression suite and portfolio-render suite passed on final source. Live Pipeline suite passed during the implementation, before final chart label styling adjustments. Other specialized browser suites were not rerun in this phase; native Windows acceptance remains pending.
- Backend modules unchanged from Part 2. Only `index.html`, `app.js`, documentation and a new browser test changed.

Preview screenshots use an explicitly labeled isolated test fixture; the shipping app uses its existing real-data APIs. No actual remote workflow or deployment is triggered by this release.
