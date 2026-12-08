# V12 Premium UX — Part 7: Security Evidence

Install into a separate directory (recommended `D:\WorkStation\RepX-CI-Studio-v12-Premium-UX-Part7`). Stop previous Studio processes first. Preserve the shared history databases and complete `local-delivery` directory; follow the existing V12 upgrade and maintenance instructions. Start `Start-CI-Monitor.cmd` and select Security evidence. Use Choose run to select a run in Live Pipeline.

## Evidence model

The seven existing named-step matching rules are unchanged. The graph shows associations between the selected run and gate categories, not verified execution prerequisites. A gate is failed if any matching completed step reports failure, timeout, startup failure or action required. A gate is passed only if every matching step reports completed success. Running, other/incomplete (including skipped/cancelled), and not observed are distinct. Counts are category counts, not vulnerability counts or individual step counts. Partial job lists are explicitly marked. Passed means reported named-step outcomes only, not a certification, independent audit, or proof of zero vulnerabilities.

The graph is draggable and supports pan, zoom, fit, reset, lock, keyboard movement and a node inspector. Search and filter individual evidence rows, expand timestamps and conclusions. Data is scoped to the selected repository, run and attempt. Unavailable or mismatched observations clear the new graph, figures and evidence table. Layout-only browser storage does not modify CI definitions. A fresh job response may redraw the evidence table and reset open details.

## Verification

- Node backend suite: 86/86 passed.
- Browser suites run: browser-security-premium.py, browser-ui.py, browser-infrastructure-premium.py, browser-portfolio-render.py; all passed using isolated fixtures.
- New suite: mixed audit outcomes, missing and skipped checks, partial results, exact attempt fencing, escaped labels, filtering, keyboard movement, disconnected state, no POST requests and 320/390/768/1024/1440 px widths.
- `node --check app.js` passed.
- Native Windows acceptance, independent accessibility/security audit and other specialized browser suites not rerun in this phase.
- No new dependencies or changes to backend source or remote operations. Screenshots use labeled fixtures, not live security data.
