# V12 Premium UX — Part 6: Infrastructure Intelligence

Extract this cumulative package into `D:\WorkStation\RepX-CI-Studio-v12-Premium-UX-Part6`. Stop the previous monitor and tray companion; preserve the shared SQLite database and complete local-delivery directory before upgrading. Start `Start-CI-Monitor.cmd` and select Infrastructure. No elevation is required or recommended. Existing maintenance and deployment instructions remain applicable.

## New controls
- Topology: drag nodes, pan the background, zoom, fit, reset and lock. Tab to a node and press Enter to inspect; arrow keys move it. Layout is browser-local and does not change host configuration. New measurements may redraw the graph and reset its selection.
- Timeline: choose the last 15, 30 or 60 returned samples and a resource series. The sample selector exposes exact observed CPU, memory and VM CPU values. Missing observations produce gaps.
- Storage: used and available space derived from observed logical D: drive totals; not VM capacity.
- Network: bars compare cumulative sent and received byte shares only. They do not measure bandwidth, VM-only traffic or instantaneous throughput.
- Runtime reliability: existing measured request limits, concurrency and cache usage remain visible. Existing recovery export remains offline and non-destructive.

## Evidence and limitations
The graph groups configured host resources, not physical network connections. VM data may be unavailable without privileges; do not elevate the monitor. GitHub runner availability remains distinct from VM power. CPU/RAM/VM history is bounded to the collector's last 60 samples. Fixture screenshots are not real workstation telemetry. No new backend endpoints or dependencies. Native Windows acceptance remains pending.

## Verification
`node --test tests/*.test.mjs` (86 passed). Browser tests passed: `browser-infrastructure-premium.py`, `browser-ui.py`, `browser-hardening.py`, `browser-analytics-premium.py`, `browser-runner-premium.py`. Other specialized browser suites were not rerun. Existing backend files match the Part 5 ZIP byte-for-byte.
