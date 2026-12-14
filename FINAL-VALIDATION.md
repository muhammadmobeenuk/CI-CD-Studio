# V21.0.0-preview.4 — engineering verification

## Baseline
Exact V21.0.0-preview.3 ZIP (manifest SHA-256 693e7e8ce28063289ee21ba05621c7ac0e18cc9130220d3dce3adf5d0d925f77). Its Windows 462/462 tests, 90/90 browser layouts and local operational acceptance are prior-version evidence supplied by the operator; not credited to Preview 4.

## Executed for Preview 4
- Linux Node.js 22.16.0 full regression: 481 tests, 477 passed, 0 failed, 4 skipped (Windows-only), 0 cancelled and 0 todo, exit 0. Runtime 43.663 seconds. First full run found a stale release title; fixed it and reran the full suite.
- 19 new tests passed; existing 30-view DOM harness passed in the regression. The source/frontend consistency check passed.
- Actual isolated Linux controlled upgrade: start the original Preview 3 supervisor, apply the new release, verify all 376 shipped files, start the new supervisor and confirm MATCH, stop cleanly, restore the verified backup, verify all 373 original files, start Preview 3 with MATCH, then stop.
- Actual isolated Linux post-replacement recovery: started Preview 3, replaced only the fixture's application bytes with Preview 4, obtained exact known-version migration review token, confirmed native migration, verified no blockers, started Preview 4 with MATCH, then stopped cleanly. This exercises the native migration engine, not a Windows interactive prompt.
- No real profile state, paid services, Google credentials, Colab allocation, GitHub write, merge or deployment used.

## Required on Windows before acceptance
Use Node 24+, the managed isolated Python/Playwright 1.66.0 environment and Edge. Require all 481 tests to pass with zero skips, 90/90 browser layouts and local operational receipt with the matching managed supervisor. Preview 4's Windows script-marker approval, interactive same-version resume flow and actual browser tests have not been executed in this Linux environment. Live doctor can be performed separately or after START with explicit LIVE confirmation. A live doctor verifies connectivity, not full cloud recovery.

This is not an RC or a production certificate. See docs/CONSOLIDATED-SCOPE.md for the implemented changes and outstanding live-provider, agent, security, performance, UX and release work. The 206-item roadmap is not complete. No new production-readiness score is assigned from test counts alone.
