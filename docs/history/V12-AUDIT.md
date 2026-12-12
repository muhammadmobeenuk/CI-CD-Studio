# V12 focused engineering audit

| Finding in V11 | V12 change | Verification |
|---|---|---|
| Direct retry/cancel requests bypassed read polling admission limits. | All upstream calls share per-process request and concurrency limits; existing durable claims remain. | Exhausted-budget rejection and concurrent HTTP request tests. |
| Upstream cache was bounded by entry count, not payload size. | 16 MiB serialized-response admission cap with oldest-entry eviction; no retention of zero-TTL evidence or logs. | Runtime diagnostics tests; existing cache and rerun regression tests. |
| JSON request limits counted UTF-16 characters rather than bytes. | Byte-based limits, including multibyte text. | Oversized Unicode JSON rejected. |
| Preview had no explicit idle socket timeout or request-count bound. | Preview and monitor have explicit socket timeout and keepalive/request limits. | Existing HTTP preview and rollback regression tests. |
| Log endpoint did not mask recognizable credentials. | Best-effort GitHub token, authorization header and PEM private-key masking; explicitly scope GitHub CLI log retrieval to github.com. | Pattern-masking test; existing literal-content log test. |
| Offline DB/library backup and recovery lacked a dedicated implementation. | SQLite snapshot API, integrity checks, manifest, exact archive ledger verification, bounded files, redirected-path rejection and non-overwriting recovery export. | Five new tests with actual temporary files and SQLite stores. |

## Validation
- Baseline from V11 ZIP: 76/76 Node backend tests passed.
- V12: 86/86 Node backend tests passed (10 new tests).
- Seven browser fixture suites passed, including new runtime diagnostic metrics and unavailable states at widths 320, 390, 768, 1024 and 1440.
- No production or real GitHub write requests were made. No packages installed for the monitor.

## Residual risks and deferred work
- No independent local authentication boundary for hostile local processes; localhost protection is intended for the trusted workstation account. Do not expose ports or run elevated.
- Self-hosted workflow trust remains tied to explicitly reviewed content; account-level settings and untrusted same-repository code must be managed independently. No automatic allowlist expansion.
- Request admission is per process, not a global GitHub API budget. Timeouts and durable claims intentionally prefer uncertain outcomes over repeating remote mutations.
- Backup requires operator-enforced offline maintenance; a multi-database snapshot is not a global transaction. Recovery is inspection-only. Full active restore, newer claim reconciliation and disaster-recovery rehearsal remain manual.
- Masking cannot detect arbitrary secrets. Build checksums are not signed provenance. Dependency audit evidence is not a comprehensive vulnerability inventory.
- Full keyboard/screen-reader and independent accessibility/security audit, real Windows V12 acceptance, actual guest telemetry permissions and service-level full-stack deployment remain outstanding. V12 preserves the existing static-only preview.
