# CI-CD-Studio — Canonical Antigravity Integration Reference

`tools/studio-agent.mjs` (or `Studio-Agent.cmd`) is the single supported interface between Antigravity and the installed CI-CD-Studio application. Do not write temporary scratch scripts, probe undocumented endpoints, or print private tokens.

## 1. Canonical CLI Commands (`node tools/studio-agent.mjs`)

All commands talk to the installed orchestration service (`http://127.0.0.1:8798`) and primary dashboard (`http://127.0.0.1:8795`) using same-origin headers and in-memory session tokens:

- **Health & capability discovery**:
  `node tools/studio-agent.mjs health`
- **Project registration** (one-time per checkout):
  `node tools/studio-agent.mjs register repx D:\WorkStation\RepX-AI`
- **Resource-aware execution routing** (read-only):
  `node tools/studio-agent.mjs route --path D:\WorkStation\RepX-AI --profile repx-ai --prefer auto`
- **Candidate binding & automatic state classification**:
  `node tools/studio-agent.mjs bind --title "WP04 Task" --path D:\WorkStation\RepX-AI --profile repx-ai`
  Returns one of: `NEW_TASK`, `EXISTING_MATCHING_TASK`, `RUNNING_VALIDATION`, `COMPLETED_VALIDATION`, `FAILED_VALIDATION`, `CORRECTED_REVISION`, `STALE_EVIDENCE`, `RECOVERY_REQUIRED`.
- **Implementation handoff**:
  `node tools/studio-agent.mjs handoff <taskId> --use-head`
- **Validation submission** (duplicate-guarded):
  `node tools/studio-agent.mjs validate <taskId> --mode auto|isolated_vm|trusted_local --trust-local --wait`
- **Progress inspection**:
  `node tools/studio-agent.mjs status <taskId>`
- **Final result retrieval** (mandatory vs advisory summary, Vitest totals, cleanup status):
  `node tools/studio-agent.mjs result <taskId>`
- **Failure evidence & redacted assertions**:
  `node tools/studio-agent.mjs failures <taskId>`
- **Corrected revision rebind**:
  `node tools/studio-agent.mjs rebind <taskId> --use-head`
- **Cancellation & recovery**:
  `node tools/studio-agent.mjs cancel <taskId>`
  `node tools/studio-agent.mjs recover <taskId> --to HANDOFF`

## 2. Supported HTTP API (`127.0.0.1:8798`, `X-RepX-Monitor: 1`)

- `GET /api/health` — service identity, active/validating task counts, memory.
- `GET /api/validation/profiles` — built-in and custom gate profiles.
- `GET /api/orchestration/state[?taskId=...]` — active task selection, validations, gates, repair packages, approvals, session token.
- `GET /api/orchestration/routing?repoPath=...&profileId=...&preference=auto|local|vm|colab` — read-only route evaluation.
- `GET /api/orchestration/validation/:validationId/log/:gateId` — full redacted gate log.
- `POST /api/orchestration/tasks` | `rebind` | `handoff` | `validate` | `check-freshness` | `approve` | `reject` | `repair-authorize` | `authorize-delivery` | `confirm-delivery` | `cancel` | `recover` | `emergency-stop` (requires `Origin: http://127.0.0.1:8798` + `X-RepX-Orchestration-Token`).
- `POST /api/agent/events` — observation-only hook relay (`antigravity/hook-relay.mjs`) authenticated with `X-RepX-Bridge-Token` from `%LOCALAPPDATA%\CI-CD-Studio-RC1-Orchestration\agent-bridge-token`.

## 3. Honest Automation Boundaries

- **Hooks are observation-only**: `antigravity/hook-relay.mjs` fails open (exits 0) and only journals lifecycle observations. It never allocates Google Colab or triggers tests automatically.
- **No programmatic in-place resume or remote abort**: Antigravity does not expose an upstream turn-injection or remote-stop RPC; use manual handoff with `studio-agent.mjs failures` and stop any active UI turn manually on Emergency Stop.
- **Colab execution** is explicit-only via `node autopilot/cli.mjs check` after `node autopilot/cli.mjs doctor --live`.

## 4. Permanent RepX AI Development Workflow

1. Plan the scoped task.
2. Antigravity implements the task.
3. Antigravity runs focused development tests.
4. Antigravity commits the clean candidate.
5. `CI-CD-Studio` independently verifies the candidate (`studio-agent.mjs bind` -> `handoff` -> `validate`).
6. `CI-CD-Studio` returns compact evidence (`studio-agent.mjs result` / `failures`).
7. Antigravity repairs only demonstrated failures and commits.
8. Human approval authorizes remote delivery (`approve` -> `authorize-delivery`).
9. Required remote CI completes on GitHub.
10. Human approval authorizes merge (`confirm-delivery`).
11. Integrated revision becomes the new baseline.
