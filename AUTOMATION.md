# RepX CI-CD Studio V19.1 · Cloud-first verification

Read [V19.1.md](V19.1.md) first for installation, limits, Antigravity and GitHub. Use START.cmd for the dashboard and Verify-V19.cmd for Windows checks. This preview requires live acceptance on your account and workstation.

---

## Previous release reference

# RepX Studio Cloud • 18.0.0-preview.4

## Install for the current Windows user

Close the earlier Studio terminal on port 8795. Extract the entire ZIP into a fresh folder outside your repositories. Run INSTALL.cmd. The installer requires Node.js 24 or newer, Git for Windows and Windows PowerShell. It copies the manifest-checked package into %LOCALAPPDATA%\Programs\RepX Studio Cloud and adds a desktop shortcut, Start menu entries and an uninstall entry in Windows Settings. The dashboard opens in the default browser. Closing it does not remove the hook. This preview is unsigned. Review the included installer source and only install a copy you trust.

## Connect once

1. In the Google Cloud console use your own project with the [Colab API](https://console.cloud.google.com/apis/library/colaboratory.googleapis.com) and [hosted MCP access](https://developers.google.com/colab/api/reference/mcp). Use the Google account with the intended Colab entitlement. If prompted to buy credits or enable billing, stop. No billing setup is part of Studio.
2. In [Google Auth Platform](https://console.cloud.google.com/auth/clients) set up OAuth consent, add yourself as a test user if needed and create a Desktop app client. Download the client JSON outside the application and checkout. Keep the file and authorization link private. Use the full colaboratory scope for executing checks. API access may be unavailable for some accounts.
3. Choose Start → RepX Studio Cloud → Connect. Select the real Antigravity project root (normally D:\WorkStation\RepX-AI). Avoid an old detached export. Enter the external client JSON path, a small total allowance in units, the current CPU units/hour and a daily limit. Choose HIGH for high memory or STANDARD. Read the consent summary, then type CONNECT. Open the printed sign-in URL in your browser on the same PC and authorize Google. The wizard checks CPU eligibility. Reconnect on grant expiry or revocation.
4. Open a new Antigravity conversation in that root. Confirm repx-studio-cloud-v18 appears under Customizations → Hooks. Setup merges only this named Stop handler into %USERPROFILE%\.gemini\config\hooks.json and saves a backup if the file exists. It filters events by the configured checkout. Existing hooks continue independently. Check other agents and hooks for separate push or CI rules.
5. For a first test, use Check now on a clean trusted revision. Watch the dashboard and Google Resources. Confirm the new studio- runtime disappears after the job. A previous manual notebook runtime is independent. Stop it yourself when finished.

## Routine operation

The first setup records the current commit as a baseline. At a normal, fully idle Stop, a changed clean revision triggers one job. No polling service or open dashboard is required. Skips cancellation, background work, unrelated checkouts and Stop continuations. If the working tree has edits or untracked files, no code is uploaded. Commit only reviewed work you want verified. Studio never commits, stashes or cleans a checkout. It sends the full Git archive, including tracked private files. The filename filter cannot detect every secret. Only authorize a repository safe to share with Google. Do not use on untrusted branches.

Studio checks the SHA and ZIP digest, creates a dedicated eligible CPU runtime, transfers the ZIP in chunks and runs npm ci, type-check, Vitest (four workers) and the production build. It closes its own session and requests deletion of only its own runtime. Builds are disposable. No deployment or release approval is performed. Additional project-specific gates such as browser, device or security suites are outside these four checks. Passing requires nonempty matching test totals, no failures, skips or todos and an unchanged clean checkout. Antigravity receives one continuation with the result and a command for reading the detailed JSON. Its own settings govern whether it reads the report or performs repairs. There is no automatic retry or duplicate Stop loop. Use Check now to retry a blocked job.

## Costs, limits and recovery

Report only is the default. No GitHub API call is required by the automation in this mode. The optional full monitor is separate. Google usage can consume compute units. Studio never purchases units, changes accounts or configures billing. The estimate reserves 15 minutes at the entered hourly rate plus 20% per attempt. At 0.26 units/hour that is 0.078 units per attempt. Total setup allowance and daily UTC reservations must both suffice. Up to ten admissions per UTC day. Reservations remain after failed attempts. There is no live balance lookup or provider billing cap. Real usage may differ. No free service guarantee.

One job at a time. ZIP limit 512 MiB, transfer window four minutes, verification deadline nine minutes and Stop timeout 25 minutes. If Studio loses the connection during creation or shutdown it may leave an active runtime. Check Colab immediately. Remove only the indicated studio- runtime after confirming ownership. Use Recovery only after the process is stopped and Google cleanup is confirmed. Never reset a live job.

Status, job JSON and the Windows current-user encrypted credential live under %LOCALAPPDATA%\RepX-Studio-Automation. Reports may contain sensitive diagnostic excerpts. Treat these as untrusted. Keep reports and hook backups private. Disconnect disables automatic uploads, removes the named hook and clears the local credential. Revoke consent at [Google](https://myaccount.google.com/connections) for account-side removal. Stop active jobs before uninstalling. Windows Settings → Apps → RepX Studio Cloud → Uninstall retains local reports.

## Optional later delivery

Only enable Delivery settings → FEATURE if you want future clean passes pushed. This requires a signed-in GitHub CLI with permission to read Actions settings and Git push access. Studio checks that repository Actions are disabled and blocks on unknown status. It never changes Actions settings. Only the exact tested commit can be sent by a normal non-force push to the current allowed feature branch. Main, expert and detached HEAD are excluded. Other integrations or manual pushes are outside Studio's control. No push was enabled by installation.

## Verification boundary

Windows installation, actual Antigravity Stop timing, Google OAuth, automatic provisioning, full-size uploads and live runtime cleanup require a first run on your machine. The automated offline suite exercises simulated service responses. Your earlier manual notebook run used a different path.
