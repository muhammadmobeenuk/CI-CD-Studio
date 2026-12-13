# Windows lifecycle repair · 19.0.1 preview 1

Apply the contents of COPY_TO_STUDIO to a clean 19.0.0-preview.1 Studio folder only. The archive is a patch. Keep a backup first. Close Studio when idle. Preserve your local data directories. Use Node 24 or later in a normal, non-elevated Windows PowerShell window.

1. Run Verify-Lifecycle.cmd from Studio. Its first step checks the release inventory. It reads the last V19.0.0 preview test log locally when available and prints a category for each lifecycle failure. UNKNOWN means that the old output was inconclusive.
2. If four tests pass with no skips, run Verify-V19.cmd for the complete workstation results. Only a full passing report is acceptance. The previous preview's report belongs to its own manifest.
3. If blocked, share only the short BLOCKED line or STUDIO_LIFECYCLE markers. Keep full logs private. Normal cloud checks and GitHub workflows are separate.

## PowerShell

The runner leaves configured machine, user and group policies intact. If every policy scope is undefined and Windows defaults to Restricted, the launcher asks before using RemoteSigned for that verification and its child processes. Decline if you have not reviewed the scripts. There is no permanent execution policy change. This option does not enable ordinary scheduled startup.

For Internet-marked files, inspect the original source and the named PowerShell scripts. A local manifest establishes file consistency only. If you have independently verified and trust a named file, Windows may offer Properties → General → Unblock → Apply for that individual file. Do not unblock folders or unknown downloads. Managed environments may require administrator-approved signatures. Rerun the targeted check after addressing the blocker.

## Changes

The dry run checks a unique scheduled task name before, between and after the two WhatIf calls. The tests select available loopback ports, isolate temporary data, suppress background polling during the test and verify specific refusal messages. A policy error cannot satisfy a port-conflict refusal. The detached supervisor uses the explicit Windows PowerShell path. The conflict test still requires the unrelated HTTP listener to serve its original response. All four Windows tests and the full 316-test requirement remain in place.
