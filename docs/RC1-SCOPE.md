# V21.0 RC1 — local engineering candidate, 14 December 2026

Baseline: exact V21.0.0-preview.4 manifest e243b1e4395b49ef4e3d24878fffe5ea975d8f8f0814d20fdb42544619368b0d. User-reported Windows acceptance 481/481, browser 90/90, live doctor 10/10, twice. Those results do not certify RC1.

| Workstream | Actual change | Remaining |
|---|---|---|
| RC-01 installation | Destination manifest pin and real Git-root check when verifying from external installer. Strict ZIP inventory remains default. Upgrade manager pins Preview 4, supports post-copy migration. | Real Windows external upgrade, interruption and power-loss acceptance |
| RC-02 agent intelligence | Agent Command Centre guides observed idle review, explicitly authorized local execution and durable one-use claim; reclaims of the same revision/plan blocked across conversations; handoff enforces exact full evidence. | Live hook connection, automatic dispatch and repair feedback loop; existing hook remains observation-only |
| RC-03 hybrid | Existing local runner exercised by new agent path; unsupported Linux-only gates blocked. | Actual hybrid VM/cloud dispatch, environment-specific gate equivalence |
| RC-04 recovery | Durable claim survives interruption and prevents replay; existing recovery and settlement review retained. | Complete worker-loss remote reattachment and provider settlement |
| RC-05 optimization | Prevent redundant agent receipt runs for exact project/revision/plan; prior local cache retained. | Verified dependency cache and adaptive benchmarks |
| RC-06 security | External checkout verification is explicit, digest pinned and rejects unknown files; stricter handoff eligibility. | Independent signing and disaster recovery/power loss drills |
| RC-07 UI | Agent Command Centre workflow guidance added, 30 prior views retained. | Full visual redesign, interactive pipeline refinement, full accessibility audit |
| RC-08 analytics | Existing observed gate latency analytics retained, claim/result events in audit. | Repair effectiveness and performance benchmarks |
| RC-09 release | Exact full local evidence required for verified handoff; no delivery authorization. | Cross-environment evidence and independent release signing |
| RC-10 QA | New tests, prior suite, local integration checks as reported in FINAL-VALIDATION.md. | Windows RC1 acceptance, live providers and long-duration stability |

The master 206-item ROADMAP.csv remains an inventory, not a completion claim. All previous functionality is included in one full ZIP. No GitHub mutation, cloud allocation or paid service is needed for offline installation. No auto-push or delivery authorization is added.

## Explicit local IDE verification

Register the exact canonical checkout once (review its scripts first):

```
node tools/centre.mjs register repx D:\WorkStation\RepX-AI
```

Inspect the current hook (`node autopilot/cli.mjs hook-status`). Only install a hook if you choose to change IDE configuration, after reviewing supported events, scope and existing hooks. The existing hook is observation-only; `fullyIdle`, workspace, execution and termination guards still apply. It emits no conversation text to the local audit. A manual mode without an idle receipt cannot use `agent-verify`. Use `plan`/`run` for ordinary local verification if desired.

After a legitimate eligible IDE Stop event, review the exact current clean Git SHA:

```
node tools/centre.mjs agent-review repx FULL_SHA
node tools/centre.mjs agent-verify repx FULL_SHA RECEIPT --trust-local
```

Replace FULL_SHA and RECEIPT with the values you have reviewed. The latest matching workspace event must be at most one hour old. The claim is durable; no automatic retry if claimed, interrupted or uncertain. The runner checks current clean revision and mandatory gates, profile admission and resource pressure. A verified local result is not release authorization, and does not imply equivalence to all RepX-specific release gates. Inspect `evidence` and use existing `handoff` for an explicitly reviewed brief after failure. No implicit repair dispatch, provider allocation or GitHub write. Local repository scripts run under the current OS account; review them before trust. A consumed receipt cannot be reset through this command; a new revision or explicit ordinary local run is needed. No live IDE integration was tested here.
