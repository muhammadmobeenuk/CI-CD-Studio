# V12 Premium UX — Part 11: Assurance Lab

Cumulative package containing all prior redesigns. Extract into a separate folder such as `D:\WorkStation\RepX-CI-Studio-v12-Premium-UX-Part11`. Stop the previous monitor, preserve the existing SQLite history and complete local-delivery directory, and follow V12-START-HERE.md for safe migration and maintenance. Launch Start-CI-Monitor.cmd, navigate to Assurance Lab, and refresh sources.

## Interaction

Select an observed run and attempt. Select and reorder the four supported verification checks using the checkboxes and arrow buttons. Exact revision and final consistency are mandatory fences in the proposed sequence. Archive integrity requires a matching imported archive. Execute checks performs the existing read-only inspection; no GitHub workflow is started. The planned graph is separate from recorded results. Drag nodes, pan, zoom, fit, reset or lock; arrows move a focused node. Layout does not change check order. Use the Recorded tab to examine returned checks; missing rows remain not observed. Select a node to inspect the evidence. Search and filter returned evidence and export the original JSON report. The donut and progress bar count passed checks against the planned total, including mandatory fences; missing or blocked checks are not passes. A changed or stale observed identity invalidates the current inspection and export. Results do not confer merge or deployment permission.

## Verification

- 86/86 backend tests passed, serial mode (`node --test --test-concurrency=1 tests/*.test.mjs`, Node 22.16.0).
- New `tests/browser-assurance-premium.py`: PASS; original `browser-assurance.py`: PASS. Covers planned/recorded separation, movement and locking, missing result rows, filters, exact identity rejection and invalidation, and five widths (320/390/768/1024/1440).
- `browser-ui.py`, `browser-portfolio-render.py`, `browser-orchestration-premium.py`: PASS.
- `node --check app.js`: PASS. Original V12 runtime .mjs files identical; only app.js and index.html changed from Part 10 before adding documentation and tests.
- Screenshots use labeled synthetic test evidence or disconnected state. No live GitHub mutations were made.

## Limitations

The workbench supports the existing four checks and fixed identity fences, not arbitrary shell commands or workflow dispatch. Reports are current-session observations; use JSON export for retention. Missing checks are not independent vulnerability analysis. The previous Part 10 parallel concurrency assertion failure remains unresolved; this phase used serial backend tests. Actual Windows workstation acceptance and other specialized browser suites remain outstanding. No additional runtime dependencies or paid services.
