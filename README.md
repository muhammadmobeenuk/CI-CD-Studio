# RepX Studio 21.0.0-preview.1

This is an engineering preview based on the full V19.6.0-preview.1 package. Keep your accepted release until the Windows and live gates pass. See FINAL-VALIDATION.md and docs/ROADMAP.csv. Earlier version guides describe their own releases only.

## Inspect before installation

Extract this entire ZIP to a new directory outside your checkout. Do not paste it over an active installation. Use Node 24+ and Git in a normal, non-elevated PowerShell window. Run these commands from the new folder.

~~~powershell
node tools/verify-release.mjs
node tools/build-frontend.mjs --check
node --test --test-concurrency=1 tests/*.test.mjs
~~~

The expected count is 426. Investigate failures or platform skips before treating Windows as accepted. The manifest checks local integrity. No publisher signature accompanies this preview.

## Try the preview without touching existing profile data

In a new temporary PowerShell window, run the following from the extracted folder. The dashboard uses a separate, empty automation directory. Use this for local inspection only. Leave accounts disconnected. Close the server with Ctrl+C and close the shell after testing.

~~~powershell
$env:LOCALAPPDATA = Join-Path $env:TEMP ("Studio-preview-" + [guid]::NewGuid())
$env:REPX_AUTOMATION_HOME = Join-Path $env:LOCALAPPDATA 'RepX-Studio-Automation'
node local/server.mjs --port=8895 --open
~~~

Open http://127.0.0.1:8895/centre for Command centre. The regular supervised dashboard uses http://127.0.0.1:8795/centre. Ctrl K opens the view finder. No cloud allocation is needed. Onboarding and docs/OPERATIONS.md explain registration and local runs.

## Controlled checkout upgrade

Only use this route from an exact, verified, accepted V19.6.0-preview.1 baseline. V19.3 and V19.5 are not direct targets. Back up private data separately, including the automation directory and the legacy SQLite home. Stop all Studio profiles, disable outside launchers during the upgrade, and confirm no active jobs, pending recovery or cloud resources. Leave modified repositories intact if verification refuses them.

From a fresh PowerShell window with the normal profile environment, in the independently extracted preview directory, run the following.

~~~powershell
$target = 'D:\WorkStation\CI-CD-Studio'
node tools/checkout-upgrade.mjs apply $target
if ($LASTEXITCODE) { throw 'Stop and review upgrade diagnostics' }
~~~

Save the printed backup location. Run the three inspection commands from the upgraded checkout and check the profile status before starting. Use START.cmd or run the supported supervisor directly.

~~~powershell
node local/lifecycle.mjs start primary --open
~~~

For optional shortcuts inspect windows/Connect-Centre.ps1 with -WhatIf before running it. The script adds a separate named shortcut for Desktop and Start Menu. Logon startup requires -Logon. The legacy shortcuts may still run an older folder or the unsupervised server. Do not run both simultaneously.

## Rollback

Stop the new supervisor with node local/lifecycle.mjs stop primary and stop any other profiles first. From the separately extracted preview directory use the actual backup path saved during upgrade.

~~~powershell
node tools/checkout-upgrade.mjs rollback $target 'D:\WorkStation\Studio-upgrade-backup-REPLACE-WITH-ID'
~~~

For an interrupted transaction, inspect with node tools/checkout-upgrade.mjs status $target and use rollback $target without a backup argument only when that matching transaction exists. The application rollback preserves local state and does not reverse a provider action. Remove preview shortcuts separately. Keep the backup until the restored installation passes its own verification.
