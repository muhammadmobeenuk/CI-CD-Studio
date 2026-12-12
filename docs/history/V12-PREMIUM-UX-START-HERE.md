# RepX DevOps Studio V12 — Premium UX Edition, Part 1

This package is the original V12 application with the Mission Control and Pipeline Studio presentation layer redesigned using the supplied near-black node-canvas reference. It is not a new backend release. All original server, database, maintenance, deployment, portfolio and security modules are unchanged.

## Install

1. Stop the earlier Studio instance and tray companion. Preserve the previous installation, databases, WAL files and complete `local-delivery` directory. Follow `V12-START-HERE.md` for storage and migration rules. Do not overwrite existing ledgers.
2. Extract this package into `D:\WorkStation\RepX-CI-Studio-v12-Premium-UX\`.
3. Use the normal `Start-CI-Monitor.cmd` read-only launcher. Open `http://127.0.0.1:8787`.
4. Mission Control shows the example planned DAG and live metrics only after observation. Select Open designer to inspect or edit the actual draft dependency definition. Select a saved execution in Pipeline Studio's journal to inspect its separate recorded topology.

## Graph controls

- Drag nodes to arrange them. Drag blank canvas to pan. The connector positions update immediately.
- Zoom in/out, fit entire graph, reset node layout and lock node positions are the five toolbar controls.
- Keyboard: Tab to the canvas; arrows pan, +/− zoom, 0 fits. Tab to a node; Enter/Space selects it and arrow keys move it when unlocked. Node focus reveals an off-screen node.
- Compact screens start with a readable zoom and may require panning. Fit displays the entire graph at a smaller scale.
- Layout positions are browser-local, scoped by repository and graph purpose, and restored for matching graph signatures when localStorage is available. They are not saved pipeline dependencies or server state. Reset returns to deterministic layout.
- Draft dependencies are still edited using the existing checked prerequisite controls. Existing cycle detection and server validation are unchanged. Layout manipulation cannot execute a pipeline or alter dependency semantics.
- The Mission Control graph is an illustrative planned topology, not the active run. Node colors identify stage categories, not success. The execution journal graph displays recorded pass/fail/blocked/unavailable states only from the selected saved definition's report. Missing rows show Not observed. A report is historical evidence, not release authorization.
- Evidence filters affect only table display; export retains the original report.

## Data boundaries

KPI cards and activity use the existing GitHub overview endpoint; resource meters and measured history use the existing local infrastructure endpoint. Disconnected data is identified; no unavailable values are manufactured. On the primary repository, Mission Control now requests existing local infrastructure and health endpoints on entry and the existing 20-second refresh cycle. No additional GitHub API calls are introduced by the graph or its controls. Secondary repositories do not receive primary-only graph, infrastructure or assurance controls.

## Verify

`node --test tests/*.test.mjs` (86 inherited backend tests). Browser checks: the seven inherited fixture suites plus `python tests/browser-premium-ux.py` (Python Playwright and Chromium needed for test execution only). See the supplied V12 workstation checklist, also verify this edition's graphs at 320/390/768/1024/1440/1920 px, actual localStorage restoration on reload, source timestamps, stale/empty states, mobile panning, keyboard focus, and actual API parity. The development environment blocks native browser navigation to test origins, so browser fixture checks do not constitute native Windows or live GitHub acceptance. Native layout reload persistence, full accessibility audit and multi-port navigation remain workstation checks. No new npm dependencies, privileges, remote mutations, or production deployment.

## Change scope

- `index.html`: shared visual tokens, navigation tiles, Mission Control canvas and cards, recorded graph and evidence controls, table styles.
- `app.js`: SVG dependency graph layout, pointer/keyboard movement and zoom, browser-local layout storage, evidence binding, local resource panel and journal filters.
- `tests/browser-pipelines.py`: extends journal test to include recorded graph and literal-safe evidence filtering.
- `tests/browser-premium-ux.py`: new graph, interaction, responsive and data-boundary tests.
- Documentation only otherwise. All other workspaces retain existing functionality and receive shared styling; bespoke workspace-by-workspace redesign is not part of this package.
