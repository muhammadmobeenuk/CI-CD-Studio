# CI-CD-Studio V21.0.0

Production-ready Windows desktop CI/CD orchestration, independent revision-bound verification, and release assurance application supporting `muhammadmobeenuk/RepX-AI` and self-verification of `CI-CD-Studio`.

## Quick Start (Normal Windows User — Never Run as Administrator)

- **Launch Desktop Application**: Double-click `START.cmd` or the `CI-CD-Studio` desktop shortcut (`node local/lifecycle.mjs start primary --open`).
  - Automatically starts and supervises the primary dashboard (`http://127.0.0.1:8795`, Command Centre at `/centre`) and orchestration/Assurance Lab (`http://127.0.0.1:8798`).
  - Reuses existing healthy services, waits for readiness before opening the browser, and starts completely idle.
- **Check Status / Stop**:
  - `node local/lifecycle.mjs status primary`
  - `node local/lifecycle.mjs stop primary`
- **Antigravity Native CLI**:
  - See [ANTIGRAVITY.md](ANTIGRAVITY.md) and `node tools/studio-agent.mjs health`.
- **Offline Acceptance & Upgrade**:
  - `node tools/verify-release.mjs`
  - `node tools/build-frontend.mjs --check`
  - `node tools/setup.mjs` (or `Setup-V21.cmd`)

Read [docs/OPERATIONS.md](docs/OPERATIONS.md) for local Command Centre workflows and [ANTIGRAVITY.md](ANTIGRAVITY.md) for agent integration.
