# V21.0 Preview 2 validation

The input package is the user-accepted Preview 1 release with manifest SHA-256 d590e6b1b697fdcaad39e1db256be1eb611d8ba815e36b3188742c781a2622a4. The user reported 426 Windows passes for that version. These results do not transfer to Preview 2.

## Linux evidence

- The Preview 2 suite has 443 cases including 17 new installer and failure-mode checks. Linux passed 439 with zero failures. Four Windows lifecycle tests were skipped.
- An isolated Preview 1 managed supervisor was started and migrated by the checkout upgrade engine. Preview 2 started with matching identity. A rollback from the verified snapshot restored the original tree byte for byte.
- Real Qt WebEngine 5.15.2 on Linux rendered all 30 Command Centre views at 1440, 820 and 390 CSS pixels. Empty and seeded profiles were exercised separately. No horizontal document overflow was observed. The palette opened at each width. The seeded diagnostic filter, supervisor panel and installation progress state were exercised. This is a layout and interaction smoke test, not a visual or WCAG certification.
- The separate Windows acceptance harness uses Edge with Playwright. No network services, hosted CI or cloud allocations are required by the installer. Tests run trusted bundled code and use local temporary fixtures.

## Open gates

The Windows script stream scan, execution policy behaviour, interactive wizard, Windows supervisor and Edge acceptance need confirmation on your workstation. No real user state was changed. Unexpected power loss, simultaneous non-cooperating writes, live Colab recovery, remote agent dispatch and external delivery remain outside this verification. The app upgrade transaction protects cooperating processes and compares files before replacement. It cannot guarantee an atomic filesystem-wide swap. The installation progress display is a last-observation report. After an interruption use transaction status and verified backups as the authority.

Preview 2 covers the requested installation phase. The wider roadmap remains open. docs/ROADMAP.csv is the inherited Preview 1 planning inventory. No stable release or independent security certification is claimed.
