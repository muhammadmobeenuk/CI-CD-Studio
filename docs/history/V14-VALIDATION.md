# V14.0 validation — independently executed offline

Baseline: V13.10 final release candidate. Node 22.16.0.

- Parallel Node regression: 153/153 pass; 0 fail, 0 skipped.
- Serial Node regression (`--test-concurrency=1`): 153/153 pass; 0 fail, 0 skipped.
- Frontend generated bundle matches source.
- New `browser-adaptive-overview.py`: pass, keyboard, three mobile viewports, desktop parity, no POSTs or page errors. 390×844 disconnected fixture summary document height: 1,388px versus 4,291px in V13.10 under the same harness (67.7% reduction). This is not a universal mobile height guarantee or user study.
- Nine inherited browser suites passed: premium UX, integrated premium, UI, diagnostics premium, analytics intelligence, performance accessibility, state races, interaction premium and portfolio render. Integrated premium: 98/98 navigation checks, 14 workspaces × 7 widths; zero page errors and zero POST requests. The encompassing parallel command timed out, but each of the eight individual processes in that sweep recorded exit code 0 and its own pass output. Premium UX and adaptive overview were executed independently.
- New regression cases cover stable workflow-ID correlation, rejection of missing attempts, old SQLite schema compatibility, strict package inventory, release version consistency, rejection of mismatched workflow IDs and rejection of the wrong release by the acceptance checker. Existing backup/recovery, authorization and concurrency tests remained passing.
- No GitHub writes, live deployment, Windows acceptance or actual user data migration performed. Not all inherited browser suites were rerun. No independent security or WCAG certification.
