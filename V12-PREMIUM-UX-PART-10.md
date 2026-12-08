# V12 Premium UX Part 10 — Orchestration

## Upgrade
Stop the prior Studio server and tray. Extract this cumulative package into a new folder, for example `D:\WorkStation\RepX-CI-Studio-v12-Premium-UX-Part10`. Preserve the existing SQLite history and the full previous `local-delivery` directory. Back up before copying data, with every Studio process stopped. Launch `Start-CI-Monitor.cmd` for read-only review. Existing dedicated control launchers are unchanged. Do not enable controls just to inspect the interface.

## Workspace
- Interactive, draggable planned-operation graph for import, promotion, rollback and interrupted-operation recovery. Use toolbar zoom, fit, reset, lock; keyboard arrows on selected nodes move their layout. The graph does not edit the operation definition. Layout storage is browser-local.
- Staging and previous pointer cards identify recorded archives and generation; missing inventory is explicit. They do not represent a deployed service.
- Search archive IDs, SHA-256 digests or commits. Filter by staging role and expand full evidence. Storage bar is recorded bytes by role, not physical disk consumption. Imported records are not fresh checksum attestations.
- Select an operation in the journal to filter returned events. The existing raw ledger text remains available. The server returns at most 100 archive records, 30 jobs and 100 events. This is not an unlimited or tamper-proof log.
- Existing typed confirmation remains required. Changing ledger generation, staging pointers, operation availability or selected target clears the old confirmation. An interrupted job blocks normal action buttons until reviewed; recovery still requires explicit confirmation. No changes to the server-side authorization or execution policy.

## Verification
- Backend: 86/86 tests passed with `node --test --test-concurrency=1 tests/*.test.mjs` on Node 22.16.0. Initial parallel baseline run returned 85/86: the existing concurrency test asserted 4 successful requests and observed 5 (the assertion may be timing sensitive, because requests can finish before others arrive). This was not resolved or dismissed as a backend defect without investigation; no backend code was modified. Parallel reliability remains to be checked.
- Browser: original orchestration, new premium orchestration, shared UI, portfolio rendering and Activity Archive passed. New suite covers graph interaction, archive filters and byte proportions, job-specific journal, generation invalidation, interruption, unavailable ledger and 320/390/768/1024/1440 widths. These tests use isolated fixture responses. The inherited orchestration test exercises only simulated API calls. No actual remote workflow or deployment was requested.
- Only frontend files index.html/app.js, new browser test and documentation changed. Other specialized browser suites and native Windows acceptance have not been rerun in this phase. Production deployment remains locked.
