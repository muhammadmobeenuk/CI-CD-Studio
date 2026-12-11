# Antigravity Integration Architecture & Capabilities — V15.0.2

Studio V15 integrates with the installed Antigravity environment exclusively via officially documented local interfaces. Zero speculative APIs or fabricated telemetry are implemented.

## 1. Officially Supported Integration Surfaces

### A. Official Lifecycle Hooks (`antigravity/hook-relay.mjs`, `antigravity/hooks.example.json`)
- Supported hook events: `SessionStart`, `PreToolUse`, `PostToolUse`, `PreInvocation`, `PostInvocation`, `Stop`.
- `antigravity/hook-relay.mjs` reads stdin protojson payloads, enforces a bounded payload limit, emits strict protojson responses (`PreToolUse -> {"decision":"allow"}`, `Stop -> {"decision":"stop"}`, others `{}`), authenticates to Studio `POST /api/agent/events` using `X-RepX-Bridge-Token` read from `REPX_BRIDGE_TOKEN` or `REPX_BRIDGE_TOKEN_FILE` (`dataDir/agent-bridge-token`), and **fails open (exits 0)** when Studio is offline so coding turns are never blocked.
- All hook event payloads are stripped of recognized secrets (`redact.mjs`), duplicate `eventId` deliveries are idempotently ignored, and explicit-`taskId` hook events validate normalized `workspacePaths` against `task.repoPath` (auditing and rejecting cross-repo mismatches). Live Antigravity `CreateConversation` verification (`bc6ad153-3d0e-42fa-899c-944d6475878e` in V15.0.2 and `a8728b7e-a266-4b07-b20d-c22659dfa5b7` in V15.0.1) confirmed real `SessionStart` and `Stop` events arriving end-to-end through `.agents/hooks.json` -> `hook-relay.mjs` -> Studio and cleanly driving task handoff (`HANDOFF`).

### B. Loopback Language Server `ConversationService` Connect API (`antigravity-adapter.mjs`)
- Connects strictly to validated loopback endpoints (`127.0.0.1:<port>` or `localhost:<port>`) with in-memory `x-antigravity-csrf-token` header forwarding (`CSRF` tokens are never written to SQLite).
- Supported RPC methods probed/used:
  - `GetConversation` (`probeConnection`)
  - `ListConversations`
  - `CreateConversation` (`dispatchRepair` creates a bounded repair handoff session with `taskObjective`, exact `revisionSha`, failed gates, extracted errors flagged explicitly as **untrusted data**, and previous attempt count). Studio claims a transactional `claimKey` (`repair_packages` unique `idx_repair_claim`, `dispatch_status='claiming'`) plus in-memory lock before calling `CreateConversation`, blocking duplicate concurrent dispatches (`409`) and moving uncertain external dispatch outcomes to `RECOVERY_REQUIRED` (`502`).

## 2. Explicit Capability & Control Matrix

| Capability | Status in V15 | Notes / Honest Boundary |
|---|---|---|
| Connection registration & heartbeat tracking | Supported | Explicit `stateSource`: `hook`, `api`, `manual`, or `inferred`. |
| Disconnection & timeout detection | Supported | Periodic sweep marks silent sessions `DISCONNECTED`; validates inactivity independently. |
| Quota / cancellation / error hook detection | Supported | `Stop` hook with `terminationReason: MAX_TOKEN_BUDGET_EXCEEDED` transitions task to `BLOCKED`; `USER_CANCELED` -> `CANCELLED`; `ERROR` -> `FAILED`. |
| Completion handoff guard (`fullyIdle`) | Supported | `Stop` with `fullyIdle === false` records background/subagent activity and **withholds** automatic `HANDOFF`. Even with `fullyIdle === true`, task stops at `HANDOFF` for independent Studio validation — NEVER auto-marks `COMPLETE`. |
| Programmatic in-place resume into existing conversation | Not supported upstream | Antigravity does not expose a public in-place turn injection RPC on `ConversationService`. Repair dispatch either starts a fresh `CreateConversation` session (when LS configured) or generates a copyable manual repair prompt. |
| Programmatic remote abort of running Antigravity agent | Not supported upstream | Studio's **Emergency Stop** immediately halts Studio validation processes, revokes active local approvals, cancels active Studio tasks, and notifies the operator to stop any running chat turn in the Antigravity UI. |
| Exact LLM token / credit metering | Unavailable unless exposed | Studio never invents token counts or fake progress percentages. |
| Crash recovery & restart reconciliation | Supported | On restart, Studio resets stale `connected`/`active` sessions to `unknown` (`inferred`) and marks interrupted `VALIDATING`/`REPAIR_AUTHORIZED` tasks as `RECOVERY_REQUIRED`. |
