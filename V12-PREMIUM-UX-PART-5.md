# Premium UX Part 5 — Runner Fleet

Cumulative edition of Part 4. Extract into a separate `D:\WorkStation\RepX-CI-Studio-v12-Premium-UX-Part5\` directory. Stop previous instances, back up the existing SQLite stores and local-delivery library, preserve the complete library directory, and use Start-CI-Monitor.cmd. See V12-START-HERE.md and earlier UX guides for operating modes and migration precautions.

## Runner workspace
- Four KPI cards: visible runner records, online idle, online busy, offline. Unknown status has its own category in the availability chart. An online runner with an unknown busy flag counts as online in the center total but unknown in the chart.
- Interactive inventory topology: repository root and up to 12 sorted runner records. Connections mean repository inventory visibility, never physical connectivity, scheduling or assignment. Drag or keyboard arrows reposition nodes; canvas pan, zoom, fit, reset, lock and node inspection are available. Layouts are browser-local and repository-scoped.
- Search, filter and sort the complete returned inventory (up to 100 records). The label list is reported capability evidence, not a routing guarantee.
- Selected run job assignments: compare reported runner names against visible inventory; unique name matches are not identity proof. Unlisted, ambiguous and unreported names are explicit. Job records are tied to the selected run attempt; elapsed time uses reported timestamps. A completed job is not proof of a current workload. Busy status is not assumed to be caused by the selected repo.
- Additional repositories do not expose the primary host infrastructure shortcut. Missing runner timestamps, unavailable inventory or failed overview refresh clear new workspace inventory values. Job evidence can remain available independently when inventory permissions are missing.

## Verification
- Node 22.16.0 with --experimental-sqlite: 86/86 existing backend tests passed.
- Chromium fixture suites: browser-runner-premium.py, browser-history-premium.py, browser-portfolio-render.py and browser-ui.py passed. New test verifies inventory classifications, topology, keyboard node movement, filters, assignment evidence, missing inventory, disconnect and widths 320/390/768/1024/1440.
- Backend source unchanged. No new runtime dependencies, remote workflows, or production data fixtures.
- Actual Windows acceptance, the remaining specialized browser suites and full accessibility audit were not performed in this phase. Runner telemetry remains subject to existing authorization and API sample limits. The fixture screenshots are not live GitHub observations.
