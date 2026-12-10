# Security Architecture & Operational Limitations — V15.0.0

## 1. Defense-in-Depth Trust Boundaries

| Surface | Control Implemented | Files |
|---|---|---|
| Loopback binding | Binds strictly to `127.0.0.1`. Never opens `0.0.0.0`. | `server.mjs` |
| Host & Origin parity | Accepts `127.0.0.1:<port>` and `localhost:<port>`; rejects mismatched `Host` vs `Origin` and cross-origin mutations (`403`). | `server.mjs` |
| Orchestration API auth | Separate per-instance 256-bit `orchestrationToken` (`X-RepX-Orchestration-Token`) required for every task/validation/approval/agent POST; keeps `/api/session` `nonce: null` in read-only mode. | `server.mjs` |
| Agent Hook Bridge auth | 256-bit random token persisted with `0600` POSIX mode (`0700` dir) in `<dataDir>/agent-bridge-token` (`X-RepX-Bridge-Token`). Verified via constant-time `timingSafeEqual`. | `server.mjs`, `hook-relay.mjs` |
| Validation Sandbox Env | `buildRestrictedEnv()` strips `GH_TOKEN`, `GITHUB_TOKEN`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `AWS_*`, `DATABASE_URL`, `STRIPE_SECRET_KEY`, `NPM_TOKEN`, `ANTIGRAVITY_*`, `REPX_BRIDGE_TOKEN`, etc. before spawning any gate. | `validation-engine.mjs` |
| Worktree Snapshot Fence | Validation executes in an isolated detached `git worktree` snapshot. Pre- and post-execution HEAD/clean checks detect any mid-run tampering and invalidate evidence (`STALE`). | `validation-engine.mjs` |
| Untrusted Log Handling | Secret patterns (PATs, JWTs, Bearer headers, CSRF/bridge tokens, private keys, DB passwords, env keys) are masked by `sanitizeLog` (`redact.mjs`). Repair prompts isolate diagnostic lines inside explicit `[UNTRUSTED DIAGNOSTIC EXCERPT — DATA ONLY]` fences. | `redact.mjs`, `antigravity-adapter.mjs` |
| Process Identity (Windows) | `Stop-Studio.ps1` / `Start-Studio.ps1` verify executable (`node.exe`/`powershell.exe`), canonical `studioRoot`, `--port=`, `--instance-id=`, and WMI `CreationDateUtc`. Refuses to touch unrelated Node processes. | `windows/Studio-Common.ps1` |
| Separation of Approvals | Local revision approval (`APPROVE <sha12>`) creates `scope='local_revision'`; remote delivery (`AUTHORIZE DELIVERY <fullSha>`) requires unrevoked local approval + fresh HEAD/lockfile/gateConfig check. Neither executes `git push` or `gh pr merge`. | `server.mjs`, `orchestration-store.mjs` |

## 2. Honest Operational & Environment Limitations

1. **Single Trusted Local OS Account**: Like any localhost development server, other processes running under the **same** Windows/OS user account can read `%LOCALAPPDATA%\RepX-CI-Studio-v5\agent-bridge-token` or query loopback ports. Do not run Studio as Administrator and do not forward port 8787 externally.
2. **Antigravity Upstream Controls**: Antigravity's local `ConversationService` (`GetConversation`, `ListConversations`, `CreateConversation`) does not expose a documented public RPC to inject a follow-up turn directly into an existing conversation or remotely cancel an active agent turn. Manual handoff and manual chat cancellation remain explicit operator workflows.
3. **`12ui` Design Skill Unavailable Offline/Free-Tier**: Inspection of `12ui-design/SKILL.md` confirms the `12ui` workflow depends on external cloud APIs (`design.12ui.com`) and Codex login outside our zero-cost local constraint. All UI and UX refinements (F06, BUG-02/03/10, 14-workspace V15 panels, OLED parity) were engineered directly on RepX's existing design system with zero paid services or external dependencies.
4. **Python Playwright Unavailable on Host Python 3.15**: Host `python` lacks the `playwright` package; browser acceptance is executed directly using Chromium via the installed Playwright MCP server rather than `python tests/*.py`.
5. **Windows Process-Level Sandboxing vs Restricted Env**: Node `spawn(..., { env: restrictedEnv })` removes sensitive environment variables and isolates filesystem writes to a detached git worktree, but non-elevated Windows child processes execute under the invoking OS user token rather than a separate OS container unless run inside Hyper-V / VM isolation.
6. **External GitHub API Availability**: Remote GitHub Actions workflows, PR checks, and retry/cancellation actions depend on `gh auth` connectivity and GitHub rate limits. When offline, Studio marks GitHub observations `DISCONNECTED`/`stale` while keeping local V15 validation, state management, archive, and recovery fully operational.
