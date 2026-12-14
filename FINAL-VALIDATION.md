# V21.0.0-rc.1 — engineering verification

Baseline: exact V21.0.0-preview.4 full archive (user-reported Windows acceptance 481/481, browser 90/90 and live doctor 10/10). Prior acceptance is not RC1 acceptance.

## Actual checks in the development environment

- Node.js 22.16.0 on Linux; the intended Windows acceptance still requires Node 24+.
- Focused suite: 46/46 passed, including all 11 new tests and prior Command Centre tests.
- Full sequential suite: 492 tests; 488 passed, zero failures, four Windows-only skips, zero cancellations and todo, exit 0; duration 45.975 seconds. An initial full-suite attempt timed out while executing the supervisor lifecycle file (460 reported results, no reported failures); independent lifecycle rerun passed 9/9, then the complete rerun passed. Do not treat the initial timeout as a pass or a proven root-cause fix.
- Real isolated Git-managed checkout extracted from the exact Preview 4 full archive: initial manifest verified (376 files), old supervisor started, controlled upgrade stopped it and created a backup, external installed checkout verified 379 files, new managed RC1 supervisor reached MATCH/RUNNING, controlled rollback restored Preview 4 and its manifest. Git HEAD and an existing generated log were preserved across apply and rollback. This exercised the actual checkout manager and installed verifier, not the Windows wizard's interactive path.
- Frontend reproducibility check and strict final manifest verification performed after source changes. Packaging re-verifies each manifest entry; final ZIP contains no Git metadata, private profile data, or runtime databases.
- No live Antigravity event, VM dispatch, Colab allocation, GitHub mutation, paid service, or independent production certification was performed. Agent integration fixture tests do not prove a live connection. Browser and Windows RC1 acceptance remain pending. Existing browser regression harness included in the full suite; no claim of RC1 real browser acceptance.

## Windows gate

Use the separate extracted RC1 installer, Node 24+, existing managed isolated Python/Playwright and Edge. Preserve the Preview 4 ZIP and a separate private-profile backup. Require 492/492 tests with zero skips, 90/90 real-browser layouts, exact managed supervisor MATCH and operational receipt. Live doctor is optional read-only and separate from live provider execution. See START-HERE.md and docs/RC1-SCOPE.md.
