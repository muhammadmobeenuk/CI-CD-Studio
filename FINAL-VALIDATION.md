# V21 engineering preview validation

The baseline is the supplied V19.6.0-preview.1 full package. Linux x64 with Node 24.24.0 verified all 346 baseline files and ran 391 tests, with 387 passes and four Windows skips.

The preview adds 35 Node tests. The Linux suite contains 426 tests with 422 passes, four Windows-only lifecycle skips and zero failures. The process group cancellation test is included. Linux process checks distinguish zombies from active descendants and test a child surviving its leader. The previously reported failure did not reproduce on this baseline. These tests do not cover processes escaping their original group.

The controlled upgrade was tested using an isolated clean copy of the V19.6 checkout, with empty profile storage. It successfully applied, rolled back from the snapshot, and matched the original recursively. The separate SQLite restore test checks the centre database only. The December job settlement was replayed in a private test ledger, not a real user profile. The dashboard test calls all 30 render branches with empty and populated records using a simulated DOM. The monitor endpoint, local headers, worker snapshots and private field omission have dedicated checks.

## Open acceptance work

- No supported Windows machine was attached. Real PowerShell lifecycle, startup, tray, shortcuts, installation policy and power-loss behaviour remain unverified.
- Chromium was unavailable here. From the extracted root use Python with Playwright and installed Edge to run python acceptance/centre-browser.py. This checks empty-profile routing, overflow and palette handling across 90 combinations. It does not prove visual quality, screen reader support or WCAG compliance.
- No real Colab allocation, remote reattachment, remote Git change, independent review, live agent dispatch or live VM execution was attempted. The existing VM and cloud engines are separate from the new local batch runner. Hybrid recommendations do not provide transparent cross-environment execution or proof of equivalent gates.
- Missing or partial features include automatic reattachment after worker loss, verified dependency reuse, universal project profiles, vulnerability feed monitoring, full disaster recovery, release signing infrastructure, per-project credential isolation, automated delivery and rollback of external deployments, full analytics and UI depth, long-duration benchmarks and production fault injection. The 30 views include focused tables, command guides and links to existing tools. Some roadmap screen components remain outstanding.
- The roadmap summary counts 17 release gates, while its detailed table lists 18. All 206 line items are retained. The scope matrix is a review aid, not an acceptance certificate. Existing component references indicate where to inspect capability. No production readiness score is claimed.
