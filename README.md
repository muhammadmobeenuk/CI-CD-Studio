# CI-CD-Studio V21.0.0

CI-CD-Studio is a local Windows desktop CI/CD orchestration, verification, and release assurance platform built to support `muhammadmobeenuk/RepX-AI` without interfering with its repository or triggering unintended executions.

## Architecture & Services

- **Primary Dashboard & Command Centre (`127.0.0.1:8795`, `/centre`)**: Supervised by `local/lifecycle.mjs` (`%LOCALAPPDATA%\RepX-Studio-Automation`). Manages Google Colab read-only discovery/execution, local queue, host/VM telemetry, and Command Centre views.
- **Orchestration & Assurance Lab (`127.0.0.1:8798`)**: Co-managed by `local/lifecycle.mjs` (`%LOCALAPPDATA%\CI-CD-Studio-RC1-Orchestration`). Runs revision-bound, worktree-isolated quality gates (`validation-engine.mjs`), classifies failures, stores full redacted logs, and enforces human approval/delivery boundaries.
- **Canonical Agent CLI (`tools/studio-agent.mjs`)**: Single supported command interface for Antigravity (`health`, `register`, `route`, `bind`, `handoff`, `validate`, `status`, `result`, `failures`, `rebind`, `cancel`, `recover`).
- **Execution Router (`centre/execution-router.mjs`)**: Resource-aware routing across `trusted_local`, `isolated_vm`, and `colab` with strict policy boundaries (never silently falls back from blocked cloud to heavy local, never allocates paid compute without authorization).

## Verification & Packaging

```powershell
node tools/verify-release.mjs
node tools/build-frontend.mjs --check
node --test --test-concurrency=1 --test-reporter=tap tests/*.test.mjs
```

See [START-HERE.md](START-HERE.md), [ANTIGRAVITY.md](ANTIGRAVITY.md), and [docs/OPERATIONS.md](docs/OPERATIONS.md).
