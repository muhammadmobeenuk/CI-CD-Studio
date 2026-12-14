# RepX Studio 21.0.0-preview.3

This Windows candidate upgrades the exact 21.0.0-preview.2 checkout. Keep the accepted Preview 2 ZIP, private profile backups and the printed rollback path. Use a normal non-administrator PowerShell session. The new wizard does not run a cloud job, change Windows policies or remove download markers.

## Recommended path for your Windows installation

1. Extract this ZIP to a new folder such as D:\WorkStation\Studio-P3-Installer. Keep it separate from D:\WorkStation\CI-CD-Studio. Run all setup commands from the extracted installer, never from the destination.
2. Have Node 24+, Git, Python 3 with Playwright 1.66.0 visible to isolated Python (the existing %LOCALAPPDATA%\RepX-Studio-Python environment is discovered automatically), and Microsoft Edge installed. No dependencies are downloaded automatically. Finish active jobs and temporarily pause any independent scheduled launchers. Leave an idle managed Preview 2 supervisor running if desired.
3. Open Setup-V21.cmd and choose upgrade, then enter the checkout path. Alternatively use the following commands one at a time.

~~~powershell
Set-Location 'D:\WorkStation\Studio-P3-Installer'
node tools/verify-release.mjs
node tools/setup.mjs inspect 'D:\WorkStation\CI-CD-Studio'
node tools/setup.mjs upgrade 'D:\WorkStation\CI-CD-Studio'
~~~

Review the inspected profiles. Type UPGRADE only when the target and affected supervisors are correct. The wizard stops matching idle supervisors through their own verified launcher, snapshots the application files, installs Preview 3 and runs checks. It offers START for the primary profile only after acceptance. Secondary profiles stay stopped. A failed acceptance attempts verified application rollback and leaves the supervisor stopped. Preserve any backup and transaction records if a rollback is blocked.

If the package has Windows download markers, policy restrictions, a parsing issue, a foreign port or an uncertain owner, stop and review the message. Obtain a trusted distribution permitted by your Windows policy. The wizard never bypasses those protections. Script inspection checks the shipped manifest inventory only. Package hashes do not authenticate the publisher.

## Other supported actions

- For a fresh Windows folder choose install and specify a nonexistent directory under an existing parent. A failed fresh acceptance leaves that new folder for inspection. It does not overwrite another installation.
- To run acceptance alone, open the installed folder and run node tools/setup.mjs accept. It checks integrity, frontend, Windows script readiness, 462 tests and a real browser pass. The Windows gate requires zero skipped tests. This does not certify Colab or your live account.
- Open http://127.0.0.1:8795/centre#v24 for the last setup record and supervisor status, #v17 for incidents and #v28 for diagnostics. Use Refresh after changes. The wizard shows progress in the terminal while Studio is stopped.
- For rollback from the extracted preview run node tools/setup.mjs rollback 'D:\WorkStation\CI-CD-Studio'. An interrupted transaction is detected automatically. For a completed upgrade supply the printed backup directory when prompted. Type RESTORE to confirm. The restored build remains stopped. Verify it before restarting with node local/lifecycle.mjs start primary --open in the restored checkout.
- Preview 2 source archives, audit data, runtime history and private credentials are outside the application snapshot. Back them up separately. No automatic restore of external data is attempted.

Read FINAL-VALIDATION.md for tested scope. docs/OPERATIONS.md describes the existing local workflows. Older guides apply to their respective versions only.

## Try the preview without touching existing profile data

In a new temporary PowerShell window, run the following from the extracted folder. The dashboard uses a separate, empty automation directory. Use this for local inspection only. Leave accounts disconnected. Close the server with Ctrl+C and close the shell after testing.

~~~powershell
$env:LOCALAPPDATA = Join-Path $env:TEMP ("Studio-preview-" + [guid]::NewGuid())
$env:REPX_AUTOMATION_HOME = Join-Path $env:LOCALAPPDATA 'RepX-Studio-Automation'
node local/server.mjs --port=8895 --open
~~~

Open http://127.0.0.1:8895/centre for Command centre. The regular supervised dashboard uses http://127.0.0.1:8795/centre. Ctrl K opens the view finder. No cloud allocation is needed. Onboarding and docs/OPERATIONS.md explain registration and local runs.


## Preview 3 recovery and environment controls

- Run `node tools/setup.mjs environment` to inspect the selected isolated interpreter. Studio first honors an explicit absolute STUDIO_PYTHON override, then detects the existing managed Windows virtual environment, then uses PATH. No installs or global changes occur. If missing, use a trusted Python interpreter to create the virtual environment and install Playwright 1.66.0; keep `-I` enabled.
- If you accidentally replaced the old files while its supervisor was running, pause independent launchers and run `node tools/setup.mjs migrate` **from the installed folder**. Review the printed profiles; type MIGRATE. Only exact known prior-release identities (or the current build), verified idle supervisors and a fresh matching HTTP instance may be stopped. Unknown ownership or unresolved jobs block migration. This is not an application-file installer.
- After full acceptance, start the primary profile normally and run `node tools/setup.mjs operational`. This requires a matching persisted offline receipt and managed local supervisor. `node autopilot/cli.mjs doctor --live` is a separate read-only provider check.
- `node tools/centre.mjs recovery-plan` compares local job/archive/session/stage identity and prints a review token. `node tools/centre.mjs recovery-plan --confirm TOKEN` records only acknowledgment, never authorization to replay or allocate. Legacy evidence is explicitly incomplete. Provider reattachment after complete worker loss remains unimplemented; use the existing reviewed settlement path for eligible terminal reservations.
