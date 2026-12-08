# V12 Premium UX Part 8 — CI/CD Operations

## Installation
Stop the existing monitor and tray before upgrading. Extract the entire ZIP into a new directory, e.g. `D:\WorkStation\RepX-CI-Studio-v12-Premium-UX-Part8\`. Preserve the existing shared SQLite data and copy the full `local-delivery` directory from the previous installation while all Studio processes are stopped. Start `Start-CI-Monitor.cmd` and select CI/CD operations. Do not elevate Studio or change execution policies.

## Workspace
- Four inventory metrics, observed repository relationship graph, movable nodes, zoom/pan/fit/reset/lock and keyboard navigation.
- Exact HEAD coverage of the bounded open-PR inventory against the latest observed workflow sample. PR number, branch and full SHA must match. No matching run does not establish CI failure.
- Select an inventory type and search its returned page: workflows, pull requests, deployment records, releases, artifacts. Expand PR commit details; inspect observed checks; navigate to matching run and attempt or review on GitHub.
- Check inspector separates check runs and commit statuses, shows reported mergeability and observation timestamp, labels partial results, rejects mismatched HEAD and clears old check evidence when the inventory HEAD changes. No merge authorization is inferred.
- Unavailable inventory displays em dashes. A failed inventory refresh clears prior inventory; an overview failure clears the run matching evidence while retaining separately observed inventory. Deployment records are not deployment success evidence.
- No remote mutation endpoints added; existing server, database and security files are unchanged. Additional repository monitors remain read-only.

## Tests
`node --test tests/*.test.mjs` (Node 24+ recommended; test environment Node 22.16 with `--experimental-sqlite`). 86/86 passed. `python tests/browser-operations-premium.py` passed using isolated fixtures, including all five responsive widths, filtering, graph controls, HEAD changes, mismatched response, partial inventory, exact run-attempt navigation and disconnection. Shared browser-ui, browser-portfolio-render and browser-security-premium passed. No real GitHub mutation or remote request was performed. JavaScript syntax and ZIP integrity checked. All other inherited suites retained, not rerun in this phase. Actual Windows acceptance remains required.

## Limits
The existing API returns bounded pages (100 workflows, 50 open PRs, 30 deployments, 30 releases, 50 artifacts); the chart is not an exhaustive CI coverage measure. Checks may be partial and are time-stamped snapshots. Expanding details may reset on refresh. No independent branch protection, production deployment or required-check evaluation. No additional runtime dependencies.
