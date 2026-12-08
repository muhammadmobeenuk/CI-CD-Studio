# V11 — Local deployment control

This release preserves V10, including its verification DAGs and all repository-specific security boundaries. V11 adds an **opt-in static frontend preview deployment service**, not a production application server. No repository mutation, GitHub write operation, VM mutation, or cloud service is needed for preview activation. No backend executable, package lifecycle script, database, or secret is loaded or executed by the preview.

## Upgrade on Windows

1. Stop all previous Studio monitors and tray companions. Keep your previous installation and backups.
2. Extract the new ZIP to `D:\WorkStation\RepX-CI-Studio-v11\`.
3. If a previous version has local archives, copy the complete `local-delivery` directory, including its SQLite ledger, while the old server is stopped. Preserve the original backup. Shared history and saved pipeline databases remain under their existing LocalAppData paths. Do not overwrite existing data blindly.
4. Run `node --test tests/*.test.mjs` from this directory using your existing compatible Node installation. The release was tested on Node v22.16.0 in Linux; Windows integration remains an acceptance requirement.
5. Start `Start-CI-Monitor.cmd` and run `Start-Workstation-Acceptance.cmd` for the normal read-only session.

## Activate a local preview

- First use the existing reviewed local delivery pipeline in your isolated VM to produce a build and checksum. Transfer the build archive and manifests to the local inbox as documented in the existing README. Review provenance: a matching checksum proves integrity, not authorship or successful remote CI.
- Use `Start-CI-Orchestrator.cmd` to import and promote the exact reviewed archive to the existing **staging pointer**. Stop that monitor before the next step. Do not run two monitors against the same local delivery store.
- Run `Start-CI-Deployment.cmd`, confirm the opt-in prompt, and navigate to **Deployment control**. This launcher enables only the preview operations, not GitHub cancellation or reruns.
- Select **Activate staged archive**. Type the exact confirmation displayed by the interface and execute. The journal reports the actual outcome; an accepted request is not a successful deployment.
- On success, open `http://127.0.0.1:8791/` using the preview link. Only approved static file types under `dist/` are served. The control interface remains on `127.0.0.1:8787`. Do not forward either port, change the bind address, or run the monitor elevated.
- To deploy another release, stop Studio, stage a different verified build with the orchestrator, and then restart in deployment mode and activate it. The recorded prior release remains available for rollback. A restart does **not** serve a release automatically.
- **Rollback** revalidates the previous activated archive, then switches the served static version. **Resume** revalidates and serves the last activation after restart. **Stop** unpublishes the preview; closing Studio also stops it.

## Security and functional boundaries

The preview parser reads gzip/tar data in a bounded stream, verifies the full compressed SHA-256, and retains allowed static assets in memory. It never extracts the archive to the filesystem. It rejects links, device entries, unsupported tar extension records, unsafe paths, duplicates, invalid headers, incomplete archives and missing `dist/index.html`. It accepts ordinary GNU/USTAR headers; archives using PAX/GNU long-name extensions must be reviewed and repackaged by the trusted build environment rather than bypassing the checks.

Limits: 128 MiB compressed, 384 MiB expanded, 96 MiB retained static assets, 24 MiB per served file and 12,000 tar members. The active and candidate preview may coexist during validation; sufficient free RAM is required. The operation journal retains up to 500 entries; once full, new operations are refused until reviewed maintenance. No automatic audit deletion.

The preview has a separate origin, strict Host/origin validation, a restrictive content-security policy and no network API connections or service-worker registration. It is **not a security sandbox for arbitrary untrusted browser code**; only activate trusted reviewed frontend builds. Frontend features requiring APIs, workers, large assets, WASM compilation or non-root deep-link routing may not work in this preview. The preview does not provide a running RepX backend, PGlite service, production service health test, or real production rollback.

The deployment ledger is `local-delivery/preview-ledger.sqlite`. Generation checks reject stale changes; a failed candidate does not replace the in-memory active release. Successful pointer and journal updates are transactional. After a crash or restart, previous records persist but the preview is inactive until explicit resume or activation. Keep the ledger and original archive backups together.

## Workstation acceptance

Verify the normal read-only session first. Then, using a reviewed disposable build and no production data, verify:

- Preview port starts on loopback only; if occupied, controls remain unavailable.
- No service is exposed in normal monitor mode; deployment mode does not enable remote cancellation, retry, dispatch, merge, or production operations.
- Activate a reviewed staged archive; check actual frontend HTTP response and journal. Use a second reviewed archive and verify the served page changes. Roll back and verify the previous bytes return.
- Confirm a bad/missing archive fails without switching the current served version. Check incorrect confirmation, old generation and cross-origin POST are rejected.
- Stop and restart; verify preview is not automatically activated. Resume only after explicit confirmation.
- Verify no GitHub workflow was triggered and no RepX application files, databases, or VM settings were changed.

No paid dependency is added. Normal network, electricity and local storage usage still apply. Production deployment remains locked until an approved target, service lifecycle, authentication and rollback/health-check policy are defined and verified.
