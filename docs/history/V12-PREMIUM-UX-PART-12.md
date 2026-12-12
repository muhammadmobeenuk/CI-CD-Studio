# V12 Premium UX Part 12 — Deployment Control

Install into a separate directory, e.g. `D:\WorkStation\RepX-CI-Studio-v12-Premium-UX-Part12`. Stop previous Studio processes and preserve their SQLite databases and entire local-delivery library before migrating. Launch `Start-CI-Monitor.cmd` for normal monitoring. Only the existing dedicated `Start-CI-Deployment.cmd` launcher enables local static preview actions; this upgrade does not authorize any deployment or modify RepX AI. Do not run both monitors on port 8787.

## Changes
- Four draggable, keyboard-movable lifecycle nodes for each fixed operation (activate, rollback, resume, stop), with curved edges, zoom, pan, fit, reset, layout lock and a node inspector. Planned topology is always labelled planned; moving nodes does not alter execution order.
- Preview service, served commit, persistent generation and returned journal KPIs. Separate staged, last activated and previous archive IDs; actual serving observation is independently identified.
- Returned journal outcome donut, latest eight journal entries, searchable outcome-filtered evidence table and expandable full archive IDs. Journal coverage is the API's latest 50 records, not all-time deployment reliability.
- Typed confirmation resets on target, generation, pointer, readiness, busy, available, serving identity or session-permission changes. Existing server validation remains authoritative. Unavailable or malformed generation disables execution.
- No production backend execution, no new dependencies, no new remote operations. Archive integrity is not provenance or runtime health. No real deployment was performed in this development session.

## Evidence
- Serial backend: `node --test --test-concurrency=1 tests/*.test.mjs` — 86/86.
- Browser: `browser-deployment.py`, `browser-deployment-premium.py`, `browser-ui.py`, `browser-portfolio-render.py`, `browser-assurance-premium.py` — all passed using isolated fixtures (320/390/768/1024/1440 widths).
- `node --check app.js` passed. Backend modules unchanged relative to base V12.
- Part 10 parallel concurrency assertion remains unresolved; serial pass does not close it. Other browser suites and native Windows acceptance not rerun in this phase. The visual layout is browser-local; journal entries are mutable local SQLite records, not tamper-proof logs. Deployment remains static localhost only.

Next: Delivery & Releases, then full integrated acceptance.
