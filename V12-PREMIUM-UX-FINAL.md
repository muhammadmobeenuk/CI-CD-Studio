# RepX DevOps Studio V12 — Premium UX complete

This package is cumulative: all 14 workspace redesigns are included. It supersedes the Part 1–12 UX packages, but preserves the V12 backend and data model. No new runtime dependencies, external fonts, subscriptions, or GitHub actions were introduced. Do not assume that an observed verification result authorizes a merge or deployment.

## Install safely
1. Stop previous monitor and tray processes; do not interrupt an active operation.
2. Extract to a **new, empty** `D:\WorkStation\RepX-CI-Studio-v12-Premium-UX-Final` directory. Keep the previous installation.
3. Preserve the existing shared history databases and companion WAL/SHM files, and copy the complete previous `local-delivery` folder only into an empty destination while all Studio processes are stopped. Never overwrite a more recent ledger or copy RepX AI's database or credentials into Studio. Use the V12 offline backup guide before migration.
4. Launch `Start-CI-Monitor.cmd` and visit `http://127.0.0.1:8787/`. Start with the normal read-only mode; do not activate other modes without reviewing their documented scope.
5. Compare history, release library and staging identities against the previous installation. Complete the final acceptance checklist below. See also `V12-START-HERE.md` for maintenance and `README.md` for operating modes.

## Delivery & Releases (Part 13)
- Flexible four-phase graph, with all 16 required script gates available as a list. Graph positions are visual only; the execution script is unmodified. The graph is a planned sequence, never a completion report.
- KPI cards for returned deployment records, published releases, listed artifacts and combined artifact size (only when every listed size is known). Release state composition uses the bounded GitHub page, not all-time totals. Draft, prerelease and unknown are distinct.
- Search, status filters, 10-row pagination, expandable record evidence, and date/name sorting. Date sorting means creation for deployments, publication for releases, and expiration for artifacts; missing dates are placed last. Deployment records are not deployment success or health observations.
- Existing local SHA-256 comparison and exact-commit command preparation retained. The local browser checksum limit remains 250 MiB. Integrity does not establish provenance. Manual command preparation does not start a job.
- Unavailable inventory is cleared without replacing it with zeros. No production deployment or publishing is enabled.

## Workstation acceptance (not yet performed for this final package)
- Run `node --test --test-concurrency=1 tests/*.test.mjs` with the supported Node version. Record the actual result. Investigate the inherited concurrency-test finding separately: exact admitted request count can vary if HTTP arrivals are staggered; assert the simultaneous peak and accounting independently in a deterministic fixture before classifying as a runtime defect. Do not weaken security limits.
- Run `Start-Workstation-Acceptance.cmd` and supplement its older checklist with all 14 workspaces. Compare exact run IDs, attempts, HEAD SHAs, runner states, and host data against direct read-only observations. Verify the actual portfolio links on localhost ports. Verify graph layout persistence after reload, keyboard navigation, reduced motion, contrast, and mobile behavior. No invented telemetry.
- Test local SHA-256 with a disposable small file and independently calculated digest: matching, mismatching, then changed input. The current browser sandbox blocked localhost navigation; the fixture test covers the unavailable-Web-Crypto path here, not successful hashing in a real secure context.
- Verify true tray notifications on a naturally occurring completion; do not trigger a workflow merely to test them. VM telemetry may remain unavailable without permission; never elevate Studio automatically. Back up and verify recovery into a separate inspection directory. Do not overwrite active operation claims.
- Test deployment only in an authorized isolated fixture; production and backend execution remain locked. Do not change RepX AI source, expert/main, GitHub workflow state or payment settings.

## Validation scope
Development tests use isolated fixtures; the actual Windows/GitHub connection is not exercised by those tests. See `FINAL-VALIDATION.md` for the exact results and outstanding gates. Additional subscriptions: £0; external GitHub billing is not independently verified.
