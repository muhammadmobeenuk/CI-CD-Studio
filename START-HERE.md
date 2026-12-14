# RepX CI-CD Studio V19.5 · Checkpointed execution

Read [V19.5.md](V19.5.md) and [V19.4.1.md](V19.4.1.md). Stop the older managed dashboard before updating files. Python 3 is required by the new offline script tests. Use `START.cmd` for supervised startup, and `Verify-V19.cmd` for Windows acceptance.

---

# RepX CI-CD Studio V19.4 · Cloud-first verification

Read [V19.4.md](V19.4.md) first for installation, limits, Antigravity and GitHub. Use START.cmd for the dashboard and Verify-V19.cmd for Windows checks. This preview requires live acceptance on your account and workstation.

---

## Previous release reference

# Studio V18.0.0-preview.4 • RepX AI and Google Colab
For opt-in direct execution read V18.md. This preview shares monitor data with V17. Close V17 before launching it. Your existing manual notebook remains available.

## Install Windows automation

Use INSTALL.cmd in the extracted folder. Read AUTOMATION.md for Google consent, clean commits, spending limits, and the report-only Antigravity hook. For the portable dashboard alone, use the steps below.

## Start on Windows

1. Extract into a fresh folder such as D:\WorkStation\CI-CD-Studio-V18. Keep V16 intact. Close its preview before reusing port 8795. Use Node.js 24 and Git for Windows.
2. Double-click START.cmd. Studio checks the packaged files and opens http://127.0.0.1:8795 in your browser. The local dashboard samples CPU and memory and reads the local queue. It makes no GitHub requests, sends no files and starts no jobs. Keep the window open. Stop with Ctrl+C.
3. Run Verify-V18.cmd as a standard Windows user with Edge or Chrome available. Leave ports 18793 and 18794 free during the checks. In Workstation, open the generated summary.json. A summary from another build is rejected. The report binds to a manifest digest, not a digital signature. Treat it as a local diagnostic.
4. In Queue, copy a command to PowerShell in a trusted clean checkout. Change the suggested Studio folder when applicable. Run only code you trust. Child scripts have your normal account permissions and may use the network.
5. In Colab, select a reviewed export receipt and enter current balance, rate and time before copying a plan. Open Colab only if you intend to share the reviewed archive with Google. Local mode works without Google or GitHub credentials.

## Full Studio and rollback

Start-CI-Monitor.cmd starts the full dashboard on port 8787 with GitHub CLI access. The Orchestration workspace includes the queue and Colab panels. Other launcher modes can perform real actions. Use them only when needed. Avoid running another monitor on the same port. No startup task or deployment is enabled automatically. The V18 preview monitor uses %LOCALAPPDATA%\RepX-CI-Studio-v17 for history and local-delivery. Legacy history and staged artifacts are not copied. Optional Windows startup uses the distinct RepX-DevOps-Studio-V17 task name. Keep the prior installation and backups. Stop V17 before switching back. Do not run older schedulers concurrently. The local queue remains shared with V16 to preserve pending work and the one-job limit.

## How local execution works

Studio samples host CPU and RAM before claiming a job. CPU at 65% or above, memory at 80% or above, less than 3 GiB free RAM or invalid data defers execution. Vitest uses at most two workers and falls back to one from 40% CPU, 65% RAM or below 6 GiB free. These are starting thresholds, not measured savings. TypeScript runs as one command. Independent processes such as Hyper-V and other agents are outside this queue.

Within one Windows user profile the scheduler persists job records in %USERPROFILE%\Studio-Colab\queue-v16.sqlite. This is separate from in-memory preview history and contains worktree paths and commit IDs. The local monitor shows up to twelve records across worktrees without paths. It refreshes every 15 seconds in the visible queue view. Closing the preview does not stop CLI tasks. The V17 monitor stores its history separately. No previous history is migrated. Keep your old installation for rollback.

A single active slot and a unique pending request per checkout, SHA, mode and base protect against duplicate execution. Finished results are never silently reused as passes. Targeted mode requires a full ancestor SHA and selects related tests for up to 32 eligible source files. Deletions, configuration and wider changes select the full suite. Use full verification before release. See ANTIGRAVITY.md for scheduling, JSON output and crash recovery.

## Read Vitest outcomes
Studio requests the default console reporter plus an aggregate summary from Vitest JSON. Local queue results show the selected scope, pass count, total, failed, skipped and todo. TypeScript checks are separate. A targeted pass covers only the related tests that ran. No check proves that the expected full set of tests was discovered.

A zero exit with missing, empty, inconsistent, skipped or todo results cannot produce a complete pass. Local missing or partial evidence is marked incomplete and exits 1. A failing command or explicit failing test result is marked failed. The notebook uses Studio code 65 to stop when a successful test command produces missing, invalid, zero or failed evidence. Skipped or todo tests may allow the build to run but the final report remains incomplete. Older reports remain readable. Without aggregate counts they may say commandsComplete but never complete. Rerun using the bundled notebook for the new format.

The JSON reporter file has a 64 MiB read limit and is temporary. Studio stores aggregate counts only. Raw Vitest console output and any locally captured logs can contain private information. Reports remain unsigned. No GitHub writes are enabled by these checks.

## Optional Colab verification

In the Colab workspace enter the current runtime rate, balance and expected duration. The estimate reserves a 20% margin. This is a planning aid only. No account connection, rotation, automatic dispatch or spending cap is implemented. Use one authorised session and check actual consumption before and during work.

## Verify one commit
Run Export-RepX.cmd for D:\WorkStation\RepX-AI. For another worktree, open PowerShell at its root and invoke node with the absolute path to colab\export.mjs. Confirm the printed commit is the intended revision. Only tracked committed files from HEAD enter the archive. Untracked changes, submodule contents and export-ignore paths are omitted. A clean checkout and expected GitHub origin are required. Verified existing exports for the same commit are reused. Use node colab/export.mjs --fresh with an absolute script path from the checkout to force a new export. Outputs go to a folder under %USERPROFILE%\Studio-Colab.

Review the entire archive before sharing any code with Google. The filename filter cannot detect embedded secrets. Do not upload any personal records, database, secrets, credentials or untrusted code. If review fails, stop. Keep receipt.json local. The tool never sends the archive.

Download the notebook from the panel or use colab/RepX-Colab.ipynb. Upload it to Colab. Use a fresh hosted CPU runtime with Python 3.11+, Node 22+ and no mounted Drive or credentials. Run both cells and select type-check first. Select receipt.json in Studio and confirm that the displayed commit matches your export. Copy the plan into the first notebook prompt. Without a receipt you must paste the SHA256 separately. Choose source.zip on the first run. Dependency and project scripts execute in Colab. The runtime npm may differ from the project's pinned version. Choose test to add Vitest with four workers or build for all four stages. The plan accepts 1 to 120 whole minutes. Time starts when you submit the plan. The notebook checks the deadline before each npm step and stops the active command at the earlier of that deadline or 30 minutes. Upload, extraction and the Colab session itself may continue beyond the deadline. Shut down the runtime manually. No browser or Windows checks run in Colab.

Download the JSON before disconnecting and deleting the runtime. Select receipt.json and the downloaded JSON in Studio. The panel compares the exported revision and archive digest, checks step order and shows elapsed times. It does not fetch the current branch tip. Re-export after changes. Files stay in the browser and are cleared on reload. Reports are unsigned, editable diagnostics. Never use them alone for merge or deployment approval.

## Reuse a reviewed source archive
Enable keep_source before the first upload to retain one compressed source archive in the current Python session. It is disabled by default. Studio copies only commit, digest, minutes, units and rate into a combined plan. No source code or credentials are in that text. Check your available balance, rate and revision before each run. A new digest triggers a fresh upload. Do not paste a prior plan after your checkout changes. The notebook cannot see local changes or verify your local HEAD.

A retained archive uses RAM. The notebook hashes it on every run and, for combined plans, validates the commit inside the Git ZIP. A mismatch clears the retained reference and blocks execution. Every run extracts into a fresh temporary directory. This convenience feature does not authenticate unsigned reports. To drop the reference now run clear_studio_source() in an idle cell. Delete the runtime when finished. No persistent memory erasure guarantee is provided. For a different trust boundary use a new runtime.

Select keep_source independently from reuse_downloads. The optional acceptance/check-source.py script exercises wrong revisions, wrong file names, changed archives and cache removal with no Google connection.

## Reuse downloads for trusted reruns
Set reuse_downloads to True in the notebook for repeated checks on the same trusted project. It defaults to False. The first run creates a temporary npm cache. Subsequent runs in the same Python session prefer cached downloads. Each run still needs reviewed source, a current plan, clean extraction and npm ci. The notebook never reuses node_modules or test results. A missing package can still require the network.

A change in package.json, package-lock.json, Node version or npm version replaces the cache. Failed installs clear it. To clear immediately, run clear_studio_cache() in an idle notebook cell, or delete the runtime. This is temporary runtime storage, not shared between Google accounts. Start a fresh runtime for a different project or trust boundary.

Studio shows how long a successful install took. A comparison appears only after a previous successful installation of the same archive with reuse enabled. Available means the previous cache directory exists. It does not establish a cache hit, reduced spending or a speedup. Delays can depend on load, scripts and registry conditions. The CLI returns install.deltaSeconds when comparable. Negative means a shorter installation.

Optional offline test on Linux with Python 3.11+, Node 24 and npm 11: run python acceptance/check-cache.py from the Studio directory. A temporary loopback server provides one synthetic package and shuts down before a second clean install. The test also checks cache replacement after a lockfile change.

## If a notebook stops
In the notebook set save_checkpoints to True before starting. The default is False. Each intermediate success requests a separate JSON download. Confirm downloads are allowed and check the file was saved. No Google Drive mount is used. If a download fails while the runtime is active, use the Files pane and the printed path under /content. Runtime-only files can disappear when a session is deleted.

Select the original receipt and a checkpoint in Studio. It shows confirmed steps, the next unconfirmed command and the run ID prefix. Use one final report from the same run. A checkpoint never counts as a full pass. The original source archive is still required for local HEAD checks. A new runtime requires a fresh run and dependency installation. The files are editable diagnostic records.

To test the notebook control flow without Google access, run python acceptance/check-notebook.py with Python 3.11+ and Node 24 from this directory. This optional test simulates subprocess outcomes without installing npm packages.

## Check the current checkout with Antigravity or PowerShell

From a clean RepX AI worktree, use the actual file paths in this example.

    node "D:\WorkStation\CI-CD-Studio-V18\colab\check.mjs" "C:\path\to\receipt.json" "C:\path\to\repx-report.json"

Or use Check-RepX.cmd with the two quoted file paths for the default checkout. Keep source.zip next to its receipt and the report outside the checkout. Exit 0 requires matching local HEAD and archive bytes, four successful commands and a nonempty all-passing Vitest count. Exit 1 means failed or partial. Exit 2 means invalid input or checkout mismatch. Read the JSON from stdout for 0 or 1 and stderr for 2. Do not auto-merge, push or repeat a cloud run. The remote branch may have advanced. The local receipt and report are unsigned. The check assumes the local export folder is trustworthy.

## Review verification results
Run Verify-V18.cmd in the extracted folder. Each run creates a new directory under %USERPROFILE%\Studio-Colab\verification. Open report.html locally. The matching summary.json contains version, platform, Node version, timings, counts and stage status. Neither file includes your source code, checkout paths or test logs. Keep any .local.log files private. Exit code 0 means all workstation checks passed, 1 means a failure and 2 means incomplete. Windows-only checks are not counted as successful on Linux. A pass is local evidence only.

## Compare checks
The fourth successful measured run gets a comparison against the previous three successful measurements with matching worktree, commit, mode, base SHA and worker count. The dashboard shows wall time change as a percentage, and CPU and peak RAM changes in percentage points. Each metric uses its own median. Positive means higher. Host load, dependency caches, thermal conditions and Node version can change independently of Studio. Comparisons do not prove causation.

## Measure laptop workload
Run the same quick check on the same clean commit under similar conditions. Repeat three times. Compare durations, average CPU, peak sampled CPU and peak memory in Verification queue. For longer workloads, compare the same suite and worker count. Other processes influence these numbers. No automatic speedup or battery savings are assumed.

The CLI host field contains elapsed milliseconds, CPU percentages mean and peak, memory percentage ram and interval count. Values are sampled once per second and at completion. The measured interval covers child execution, while the queue duration includes Git checks. Readings are absent for older jobs, invalid telemetry and child runs shorter than 500 ms. Measurements persist in a separate table alongside the V16 queue. Back up the closed queue before switching versions. Only one Studio scheduler version should be active at once.

## Validation

The Windows launcher expects 265 tests and checks both dashboards at 390 and 1440 CSS pixels using local fixtures. A missing browser, omitted tests or failure prevents a pass. A Linux run cannot confirm Windows acceptance. The optional Colab simulations live in acceptance. Results from simulated projects do not establish a successful live RepX AI run or measured laptop savings. Historical release notes under docs/history describe earlier builds and may name obsolete launchers or paths.
