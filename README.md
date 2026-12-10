# RepX DevOps Studio V15.0.0

Standalone, local-first, human-controlled CI/CD and AI engineering orchestration console for `muhammadmobeenuk/RepX-AI` and multi-repository read-only portfolios. Zero external npm runtime dependencies; runs directly on Node.js 22.13+ (`node:sqlite`, `node:test`, `node:crypto`).

**Start here:** [V15-START-HERE.md](V15-START-HERE.md)

## Key V15 Architecture & Capabilities

- **4-Plane Control Separation**: Antigravity (coding/repair) · Studio (independent worktree validation & ledger) · GitHub (source control & remote CI) · Human Operator (repair authorization, local approval, remote delivery gate). See [docs/ARCHITECTURE-V15.md](docs/ARCHITECTURE-V15.md).
- **16-State Deterministic State Machine**: Persistent SQLite WAL transitions with actor guards, event deduplication, revision fences, and crash recovery (`orchestration-store.mjs`, `state-machine.mjs`).
- **Official Antigravity Integration**: Lifecycle hook relay (`antigravity/hook-relay.mjs`) with fail-open delivery + loopback `ConversationService` Connect client (`antigravity-adapter.mjs`). See [docs/ANTIGRAVITY-INTEGRATION.md](docs/ANTIGRAVITY-INTEGRATION.md).
- **Independent Worktree Validation Engine**: Executes authorized gates inside detached `git worktree` snapshots with stripped credential environments, 10 distinct gate states, canonical SHA-256 `evidenceDigest`, automatic staleness detection, and structured failure intelligence (`validation-engine.mjs`).
- **Human Approval Centre**: All 8 operator controls with typed exact-SHA confirmations and separate local approval vs delivery authorization (`server.mjs`).
- **Windows Workstation Reliability**: Strict canonical process identity verification (`windows/Studio-Common.ps1`), intentional-stop tracking (`Stop-Studio.ps1`), safe non-destructive migration (`maintenance.mjs migrate-delivery`), clean staging manifests & ZIP packaging (`tools/stage-release.mjs`). See [docs/MIGRATION-AND-RECOVERY.md](docs/MIGRATION-AND-RECOVERY.md) and [docs/SECURITY-AND-LIMITATIONS.md](docs/SECURITY-AND-LIMITATIONS.md).

## Historical Notice

Prior V14.x release notes are preserved in [CHANGELOG.md](CHANGELOG.md) and [V14-START-HERE.md](V14-START-HERE.md).
