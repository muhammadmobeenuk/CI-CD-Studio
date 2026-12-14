# RepX Studio V21.0 RC1 — consolidated local engineering candidate

Upgrade only from the exact accepted Consolidated Preview 4 manifest. Keep the Consolidated Preview 4 ZIP and separately back up private profile data. Use normal non-admin PowerShell, Node 24+, Git, managed isolated Python/Playwright 1.66.0 and Microsoft Edge. Do not overwrite a running installation.

Extract this package to a new folder (for example `D:\WorkStation\Studio-RC1-Installer`). Pause Antigravity automation and independent launchers; finish active jobs. From the new folder run:

~~~powershell
node tools/verify-release.mjs
node tools/setup.mjs upgrade 'D:\WorkStation\CI-CD-Studio'
~~~

The wizard verifies the package and reviewable scripts, prompts PREPARE if needed, UPGRADE for an actual migration, and prepares the destination scripts after applying the verified files. It validates integrity, frontend, Windows scripts, full regression and 90 browser layouts. Type START to start and verify the primary supervisor; type LIVE only if you want read-only live account checks. No runtime allocation. If the target already has this exact version, it instead resumes in the destination (no new backup or file overwrite). If already installed, use `node tools/setup.mjs complete` there. Do not accept an unknown owner, foreign port, unsafe script policy or untrusted package. Manifest verification does not prove publisher authenticity.

A failed actual upgrade acceptance attempts application-file rollback. For an interrupted transaction run `node tools/setup.mjs rollback 'D:\WorkStation\CI-CD-Studio'` from this separate installer; for a completed upgrade supply the printed backup directory as the third argument. Type RESTORE after review. It does not restore profile data. Do not delete transaction or backup records. An already-copied installation has no automatically reconstructed prior snapshot.

After offline acceptance and START, inspect http://127.0.0.1:8795/centre. `node tools/setup.mjs operational` checks the persisted offline receipt and running build. `node autopilot/cli.mjs doctor --live` separately verifies account connectivity without allocating a job. `node tools/centre.mjs route PROJECT` and `node tools/centre.mjs evidence PROJECT` are local review commands, not execution or delivery authorization.

Read docs/RC1-SCOPE.md, docs/CONSOLIDATED-SCOPE.md, docs/OPERATIONS.md and FINAL-VALIDATION.md. The master 206-item roadmap is not complete; live remote worker recovery, live hybrid execution and Antigravity automation are not certified. This is an engineering candidate, not a stable production release.

For local agent-event processing see docs/RC1-SCOPE.md. This is explicit local execution of trusted repository code, not a sandbox or automatic remote agent dispatcher.
