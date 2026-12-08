# Current acceptance instructions

Use [V13.10-WORKSTATION-ACCEPTANCE.md](V13.10-WORKSTATION-ACCEPTANCE.md). The V8 checklist below is historical and does not certify the current release.

# V8 workstation acceptance (no remote mutations)

1. Stop V7 and tray, back up the shared history database and V7 local-delivery directory. Copy the full V7 local-delivery directory to V8 before first launch only if there is no existing V8 directory with data. Do not merge libraries.
2. Extract outside RepX AI to D:\WorkStation\RepX-CI-Studio-v8. Start from an ordinary (not Administrator) PowerShell. Use `node --version`, `gh auth status --hostname github.com` and `node --test tests/*.test.mjs`. Do not share tokens or private job logs.
3. Launch Start-CI-Monitor.cmd, open http://127.0.0.1:8787. Confirm live run IDs and exact HEADs match GitHub Actions. Verify runner state when repx-ci-vm is running and when it is off. A permissions error must remain unavailable, not zero or online.
4. Open Pipeline. Select an observed completed run and inspect its steps and one completed job log. Verify the same attempt in GitHub. Close browser, leave server running, reopen, check the archive has updated. Tray alerts require the optional companion to be running.
5. Open Infrastructure. Verify D: free space and host RAM against Task Manager. If Hyper-V queries are denied, do not elevate the dashboard; report the limitation.
6. Open Assurance lab and select a completed observed run. Choose required quality gates, routing and runner readiness; execute. Compare evidence with GitHub. A new workflow blob is expected to be denied by the reviewed routing check. Do not expand trust merely to obtain green status. Add archive integrity only for a matching imported release. Export the JSON for review, keeping it local.
7. Verify V7 imported release counts/staging pointer after migration. Local staging is metadata only. Do not test production deployment, cancellation, or retry on a real run without separate approval. Verify no hosted compute, cloud artifact uploads, or GitHub charges are initiated by monitoring.
8. Test keyboard navigation, Ctrl+K, theme switch and mobile viewport. Confirm failed/disconnected states have no fabricated records. Stop Studio after acceptance if it is not needed. Preserve V7 backup and report exact errors without deleting data.

No elevated commands, app-repository modifications, new GitHub workflows, production deploy, or changes to main are authorized by this checklist. GitHub billing remains an external account setting. Only approved live mutations may follow separate acceptance.
