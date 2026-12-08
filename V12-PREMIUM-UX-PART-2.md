# RepX DevOps Studio — Premium UX Part 2

## Install

Extract the complete ZIP into a separate directory such as `D:\WorkStation\RepX-CI-Studio-v12-Premium-UX-Part2`. Stop existing monitor/portfolio/tray processes before migration. Preserve existing SQLite databases and the complete `local-delivery` directory (including archive bytes and journals). Follow the V12 recovery and upgrade guidance; never overwrite newer operation claims with an older backup. Start with `Start-CI-Monitor.cmd` and browse to `http://127.0.0.1:8787`.

## Live Pipeline

Select an observed workflow run/attempt using the existing run picker, then select a job in the Job sequence canvas. The graph shows the first 48 reported steps in their API order, not inferred dependencies between jobs. The evidence table includes all steps reported for that job, subject to the existing upstream data limits. The run-wide counters count observed steps; “Completed steps” includes all reported completed outcomes (including skipped/failed), not just passes. When observations are stale or unavailable, the new visualization clears and its metrics show an em dash.

Drag nodes or use their arrow keys to arrange. Tab to select a node and inspect its reported outcome and timestamps. Pan the background or use arrow keys on the canvas; zoom with the toolbar or plus/minus; fit, reset or lock layout using the toolbar. Layout edits are presentation-only and stored in browser-local storage when available. A changing observed step list may reset the current canvas view; layouts are scoped to the observed run/attempt/job and node topology, with one stored live layout per repository. Use the evidence search and state filter to locate individual steps. “Select completed job log” selects the existing console job; you must explicitly press Load log. Raw running-job logs remain on GitHub. Console Top/Bottom buttons affect scrolling only.

## Verification

The original 86 backend tests and all inherited browser fixture suites were run; the Premium UX and new Live Premium suites cover interactive graphs, attempt changes, job switching, filter behavior, literal untrusted text, disconnect clearing, and 320–1440px responsive widths. These are simulated GitHub responses used only in tests. No runtime fixture or new runtime dependency was added. Backend modules are identical to the original Premium UX ZIP. Native Windows, real GitHub live observations, persistent browser storage and complete accessibility review still require workstation acceptance. The included fixture screenshot is explicitly labeled and is not evidence of a real run.
