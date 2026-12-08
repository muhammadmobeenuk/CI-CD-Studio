# RepX DevOps Studio V10 — Pipeline Studio

## Upgrade
1. Close prior Studio and tray instances without stopping unrelated processes. Back up the entire `%LOCALAPPDATA%\RepX-CI-Studio-v5` directory (including SQLite sidecars) while stopped. Keep the previous installation for rollback.
2. Extract into `D:\WorkStation\RepX-CI-Studio-v10`. Copy the previous complete `local-delivery` directory if used, and preserve the explicitly configured `workspaces.json` if you changed it. Do not merge partial SQLite stores.
3. Use the existing Node 26 installation and authenticated GitHub CLI. Node 22.13+ with `node:sqlite` is required. Review local scripts before unblocking; do not elevate Studio or change global execution policy.
4. Run `node --test tests/*.test.mjs` (72 expected). Launch `Start-CI-Monitor.cmd` or `Start-CI-Portfolio.cmd` as described in V9-START-HERE.md. Open Pipeline Studio in the primary repository sidebar.

## Compose and execute
- Enter a name, choose one to four approved checks (workflow routing, CI quality gates, runner readiness, archive integrity), and select prerequisites. The graph previews the draft, not the selected saved definition. Draft stages are definitions, not real run results.
- Save creates an immutable definition with a unique ID. Load as draft to create a revised definition. An unused definition can be removed; a definition referenced by retained execution records cannot.
- Refresh sources and choose the saved definition and an observed run attempt. If archive integrity is selected, choose an imported archive matching the commit. Review the selected definition summary before executing.
- The engine executes supported checks sequentially in dependency order. A failed or unavailable prerequisite blocks its dependent stage without making its upstream request. Independent checks continue. Run identity and final consistency fences are mandatory; a mismatched initial run stops inspection. Selected checks passing does not certify a release, signed provenance, branch protection or production deployment.
- Read the journal and export the selected JSON evidence. Results are returned after the inspection; no live step streaming. An interrupted operation stays unconfirmed, never automatically retried. The local ledger is bounded to 50 plans, 100 completed records and 50 unconfirmed records. Unconfirmed capacity exhaustion stops new executions; preserve the ledger and seek review rather than deleting unknown outcomes.

## Data and security
The new SQLite ledger resides alongside the primary history as `history.sqlite.pipelines.sqlite` (and its SQLite sidecars). Saves and inspections are local ledger writes, not remote mutations. Additional repositories have no Pipeline Studio access. All GitHub reads pass through the existing rate-limited API adapter. No arbitrary commands, workflow dispatches, merges or production deployments are enabled by this feature. Existing optional cancellation/reviewed-retry modes remain unchanged. Do not treat localhost as an authentication boundary against other local processes. No new npm dependencies.

## Acceptance on Windows
Run the existing acceptance tool; verify the new designer with an existing observed run: save a plan, reject a cycle, inspect exact attempt and SHA, confirm blocked dependent stages where a prerequisite fails, export the result, restart and confirm persistence. Use an existing archive if present; do not fabricate one. Verify primary-only navigation and no new GitHub run IDs. Confirm 320/390/768/1024/1440 layouts. Existing limitations remain: Hyper-V permissions may prevent VM metrics, running-job raw logs are not streamed, desktop alerts need an actual natural completion, older workflow revisions may lack budget evidence. Do not weaken security or gates to make these pass. V11 deployment requires a specific approved target and separate review.

## Verified in development
72/72 Node tests (67 inherited + 5 new), five Chromium fixture suites, JavaScript syntax, local HTTP API and actual SQLite persistence. Browser fixtures simulate upstream observations; no live Windows, GitHub or Hyper-V execution was performed for V10. Real Windows acceptance is outstanding. No additional paid services or remote changes.
