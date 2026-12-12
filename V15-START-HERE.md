# RepX DevOps Studio V15.0.2 — Installation & Operations Guide

Studio V15.0.2 upgrades RepX DevOps Studio into a local-first, human-controlled AI engineering and CI/CD orchestration console for Windows and Linux workstations without external npm runtime dependencies or paid AI APIs.

## Prerequisites

- **Node.js**: v22.13+ recommended (verified on Node.js v26.13.0 with built-in `node:sqlite`, `node:test`, `node:crypto`). Zero external npm dependencies are used or required.
- **Git**: `git` on `PATH` for isolated `git worktree` snapshot validation (`validation-engine.mjs`).
- **GitHub CLI (`gh`)**: Authenticated (`gh auth status --hostname github.com`) for GitHub Actions observation and manual/guarded controls.
- **Windows PowerShell 5.1**: Included on Windows 10/11 for background lifecycle management (`windows/*.ps1`).

## Clean Installation

1. **Before running or copying data**, inspect the extracted release integrity using the clean manifest verifier:
   ```cmd
   Start-V15-Release-Check.cmd
   ```
   Or directly:
   ```powershell
   node tools/verify-release.mjs
   ```
2. Install from `dist-staging/RepX-CI-Studio-V15.0.2.zip` into a dedicated clean directory outside repositories under validation (for example `D:\WorkStation\RepX-CI-Studio-V15.0.2`).
3. Runtime databases (`history.sqlite`, `orchestration/orchestration.sqlite`, `local-delivery/release-ledger.sqlite`), logs, and `agent-bridge-token` live outside the checkout directory by default under `%LOCALAPPDATA%\RepX-CI-Studio-v5\` (or `--data-dir=<path>`).

## Starting, Inspecting, Restarting, and Stopping (Windows)

Use the hardened PowerShell scripts in `windows/` (strict canonical-path + `--port=` + `--instance-id=` + creation-time identity verification; never terminates unrelated `node.exe` or `powershell.exe` processes):

- **Start (default port 8787, read-only GitHub mode + local V15 orchestration)**:
  ```powershell
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File windows\Start-Studio.ps1 -Open
  ```
- **Check Status**:
  ```powershell
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File windows\Get-StudioStatus.ps1 -Json
  ```
- **Restart Cleanly**:
  ```powershell
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File windows\Restart-Studio.ps1
  ```
- **Stop Intentionally** (writes `stopped_intentionally` state metadata so acceptance checks distinguish intentional stop from startup failure):
  ```powershell
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File windows\Stop-Studio.ps1
  ```
- **Optional System Tray Companion** (`Open CI Studio`, `Restart Studio`, `Stop Studio`, desktop alerts while browser closed):
  ```powershell
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File windows\CI-Tray.ps1
  ```
- **Optional User-Level Auto-Start** (scheduled task `RepX-DevOps-Studio-V15`, standard user, never Administrator):
  ```powershell
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File windows\Install-StudioStartup.ps1
  ```

## Operating Modes & Isolation

| Launcher / Mode | GitHub Writes | Local V15 Validation & Approval | Deployment Preview (`:8791`) |
|---|---|---|---|
| Read-only Monitor (`Start-Studio.ps1` / `Start-CI-Monitor.cmd`) | Disabled (`nonce: null`) | Enabled for primary repo (`X-RepX-Orchestration-Token`) | Disabled |
| Controls (`--controls` / `Start-CI-Controls.cmd`) | Cancellation + local delivery ops (typed confirmation) | Enabled | Disabled |
| Deployment (`--deployment` / `Start-CI-Deployment.cmd`) | Disabled | Enabled | Local static preview only |
| Portfolio (`--workspace-port=8788..8790`) | Strictly read-only | Blocked (`403`) | Disabled |

## Antigravity Integration Setup

1. Ensure Studio is running on `http://127.0.0.1:8787`.
2. Read the auto-generated `0600` bridge token at:
   `%LOCALAPPDATA%\RepX-CI-Studio-v5\agent-bridge-token`
3. Configure official Antigravity hooks using `antigravity/hooks.example.json` targeting `node ../antigravity/hook-relay.mjs` inside `.agents/` (reading protojson stdin payloads and emitting strict protojson responses) with environment variables:
   - `REPX_STUDIO_PORT=8787` (or override `REPX_DATA_DIR` / `REPX_BRIDGE_TOKEN_FILE`)
   - `REPX_BRIDGE_TOKEN=<contents of agent-bridge-token>` (optional if `agent-bridge-token` is readable at default `dataDir`)
4. Optionally probe an active loopback Antigravity Language Server (`ConversationService`) from **Orchestration -> Agent connections & handoff**.

## Validation Isolation & Delivery Separation (V15.0.2)

- Validation defaults to `repx-ci-vm` isolated VM execution via SSH when online (`isolated_vm`). When `repx-ci-vm` is offline (e.g. non-elevated workstation where Hyper-V start requires Administrator privilege), operators must explicitly confirm `trustedLocalExecution` (`trusted_local`) — local git worktrees strip sensitive env vars and isolate appdata/temp directories, **NOT** OS-level process sandboxing.
- Gate profile repository bindings are enforced strictly on task creation and rebinding; cross-repository hook events and cross-task approvals are rejected (`403`/`409`).
- Only release-eligible profiles satisfying mandatory categories (`identity`, `dependency`, `static`, `build`, `tests`, plus `security`/`release`) can authorize local approval or delivery.
- Remote delivery authorization moves a task to `DELIVERY_AUTHORIZED` (`delivered: false`); recording the external PR/push reference via **Confirm Delivery** (`CONFIRM DELIVERED <fullSha>`) moves it to `COMPLETE`.

## Workstation Verification Commands

```powershell
# Frontend bundle parity
node tools/build-frontend.mjs --check

# Full automated test suite (serial and parallel)
node --test --test-concurrency=1 tests/*.test.mjs
node --test tests/*.test.mjs

# Live HTTP + runtime acceptance (writes reports outside git to dataDir/acceptance-reports)
node acceptance/check.mjs --port=8787

# Clean staging integrity + ZIP package
node tools/stage-release.mjs --write-manifest --zip=dist-staging/RepX-CI-Studio-V15.0.2.zip
```
