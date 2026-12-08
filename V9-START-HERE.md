# RepX DevOps Studio V9 — Repository Portfolio

## Upgrade safely

1. Close the V8.1 monitor and tray companion. Confirm ports 8787–8790 are free. Do not terminate unrelated processes.
2. Extract V9 into `D:\WorkStation\RepX-CI-Studio-v9\`. Keep V8.1 unchanged as a rollback copy.
3. Back up `%LOCALAPPDATA%\RepX-CI-Studio-v5\` while the monitor is stopped (include the entire directory and any SQLite sidecar files). Copy the entire previous `local-delivery` directory into V9 if it exists. Do not mix release ledgers with another installation's archives.
4. Run `node --test tests/*.test.mjs` in the new directory. Node 22.13+ with node:sqlite is required; use your existing Node 26 installation. Review scripts before unblocking any downloaded files. Do not change global execution policy.
5. Launch `Start-CI-Monitor.cmd` for the existing RepX-AI-only experience, or `Start-CI-Portfolio.cmd` for multi-repository read-only monitoring.

## Configure additional repositories

`workspaces.json` starts with **only** the known RepX-AI repository. No guessed repository names or test fixtures are configured. To add another project, edit that file locally and append its exact GitHub `owner/repository` as a JSON object with the single `repository` property. Use repositories you are authorized to access with your existing GitHub CLI login. RepX-AI must remain the first entry. Maximum four unique repositories including RepX-AI. Ports 8787–8790 are assigned in list order. No token is stored in the configuration. Close the whole portfolio before editing the file or reordering repositories.

Launch `Start-CI-Portfolio.cmd`. The sidebar shows configured repository links when there are at least two profiles. Each repository has its own localhost origin, process, upstream caches, observed run/job IDs and SQLite history. There is no cross-repository aggregate KPI or browser-based repository editing. Additional repositories have overview, pipeline, history, analytics, runners, operations and archive views; RepX-specific infrastructure, assurance and delivery views are not available there. No mutation controls are enabled in portfolio mode, including for RepX-AI. The legacy specialized launchers still operate solely on RepX-AI. The existing tray companion and workstation acceptance script continue to target RepX-AI on port 8787 only.

Additional databases reside under `%LOCALAPPDATA%\RepX-CI-Studio-v5\repositories\<repository-hash>\history.sqlite`; the primary database location does not change. Stop the portfolio with Ctrl+C in its terminal. Keep the terminal running for background polling. Verify the ports are closed when stopping; do not force-stop unrelated processes.

## Actual workstation acceptance

- Confirm 67/67 regression tests pass on Windows. The symbolic-link rejection test now creates an NTFS junction on Windows instead of requiring elevated symlink privileges.
- Start the primary read-only monitor and run `Start-Workstation-Acceptance.cmd`. Compare real run ID, SHA, attempt, job details and telemetry to GitHub/Windows. The existing acceptance utility still targets RepX-AI only.
- Configure one real additional repository if desired. Start portfolio mode; switch between both in the sidebar and verify repository-specific runs, job logs, PR links, and history. No controls should be available. Check browser console and 320/390/768/1024/1440 widths.
- Verify normal GitHub CI progress while observing an existing run; do not trigger a run merely for testing. Verify the tray alert on a naturally occurring completion. Close the server with browser open and verify the disconnected state.
- Hyper-V telemetry may remain unavailable under normal Windows permissions. Do not elevate Studio or grant broad Hyper-V administrator access. A scoped, separately reviewed collector is future work.
- Older workflows lacking bundle-budget evidence must remain Review required. Do not change the assurance policy just to make an old run pass.
- Confirm no new runs, cache/artifact uploads, deployments, repo edits or paid services were initiated by acceptance. Report any uncertainty.

## Test scope

67 Node tests passed locally (62 inherited + 5 new); three inherited Chromium fixture suites and the new portfolio fixture-rendering suite passed. Two-instance HTTP tests verified scope isolation with simulated GitHub responses. Real browser navigation to local HTTP is blocked by the development environment's Chromium policy (`ERR_BLOCKED_BY_ADMINISTRATOR`), so `tests/browser-portfolio.py` remains a Windows acceptance test (set CHROMIUM_PATH to your installed Chromium executable and install Playwright if needed). No real extra repository, Windows tray, or Hyper-V permissions have been tested here. No claim of full production or penetration-test certification is made.
