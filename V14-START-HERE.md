# RepX DevOps Studio V14.0 — Enterprise Operations, verified remediation release

## Scope
V14.0 is a cumulative upgrade of V13.10, retaining all 14 workspaces and existing execution restrictions. It addresses five verified audit findings plus the initial-view visibility defect. It is not a certified 9.5+ release.

- Workflow IDs are validated at the API boundary, preserved in the bounded history ledger and used for diagnostics and statistical grouping. Known IDs never mix with label-only peers; missing IDs remain unknown. The advanced analytics engine rejects missing attempts rather than inferring attempt one.
- History uses a separate additive `attempt_workflows` metadata table. Existing `attempts` columns and positional inserts are unchanged. Metadata is read only when its observation timestamp matches the underlying row, and orphan metadata is pruned. Legacy database migration and positional inserts were exercised in isolated SQLite fixtures, not on your workstation. Back up before starting the new version. Do not run different Studio releases against the same live ledger concurrently.
- Release and API protocol versions are distinct (`14.0` and `12`). The browser title and brand agree with the release version, enforced by regression testing. The acceptance checker validates the version and compares the workflow ID, run ID, SHA and attempt independently. Missing workflow IDs require review.
- The strict package verifier rejects unexpected files, directories and links in addition to digest and manifest validation. Run on a pristine extraction **before** migration, custom configuration or generating reports. The manifest/checksum are integrity aids, not publisher signatures.
- Remote read-only mode is explicitly distinguished from permitted local workspace edits. Existing authorization, security scope and deployment restrictions are not relaxed.
- At widths up to 820px, Mission Control has Summary, Topology and Run details controls; the summary puts status, activity, resources and evidence shortcuts first. All existing desktop panels and full workspace navigation are retained. Four pipeline-only panels no longer incorrectly appear on initial Overview render.

## Installation and verification
1. Stop all Studio processes without interrupting operations. Preserve the previous version and use `V12-START-HERE.md` for offline backup and restore instructions.
2. Extract into a new empty directory, e.g. `D:\WorkStation\RepX-CI-Studio-v14.0`. Do not overwrite an active installation.
3. Run `Start-V14-Release-Check.cmd` before copying any local data or modifying configuration. Node 22.16.0 was used in the offline test environment.
4. Follow the original safe migration instructions, then launch `Start-CI-Monitor.cmd`. Open http://127.0.0.1:8787/.
5. Run `Start-Workstation-Acceptance.cmd` and follow `V13.10-WORKSTATION-ACCEPTANCE.md` plus the V14 additions below. Review actual GitHub observations; no live mutation is needed.

## V14 workstation acceptance additions
- Verify the UI and `/api/health` release version 14.0 and protocol version 12; verify stable workflow ID against an exact GitHub run. Review missing IDs, do not infer them.
- Back up and restore a copy of the previous history database into a separate inspection directory; confirm old records still exist, metadata appears only for newly observed valid IDs, and operation claims have not changed.
- On a real phone or mobile emulator, inspect Summary, Topology and Run details at 320, 390 and 768 CSS pixels. Verify meaningful graph movement, zoom, focus, keyboard and touch targets; check that returning to desktop exposes the full overview.
- Repeat all 14 workspace acceptance checks, actual localhost cross-port navigation, live telemetry, tray notifications, keyboard/screen reader and long-running profiling. Do not enable production deployment or change GitHub permissions to test this release.

## Remaining target gaps
True isolated workspace modules, global evidence/incident correlation, grouped navigation and saved table configurations remain future work. Full independent security review, native Windows, live GitHub, real migration and assistive-technology acceptance are still outstanding. See `V14-VALIDATION.md` for test evidence. Do not treat any provisional numerical rating as a verified release gate.
