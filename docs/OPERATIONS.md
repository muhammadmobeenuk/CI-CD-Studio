# Command centre operator guide

The existing dashboard, supervisor, multi-profile budget, verification engine, VM integration and legacy local orchestration server remain in the package. The new centre is a read-only dashboard on /centre with its own local command interface. It does not control the separate legacy service on 8787. Each centre database resides under its active automation home. Run commands from the verified installation and do not mix profile environments.

## Local workflow

~~~powershell
node tools/centre.mjs register repx "D:\WorkStation\RepX-AI"
node tools/centre.mjs plan repx
node tools/centre.mjs queue
~~~

Use a lowercase project ID starting with a letter. Add optional upstream IDs after the path. Registration binds one canonical Git root to each ID. The plan reports clean status, changed-file count for HEAD, worktrees, local ahead/behind counts where available, exact-name test matches, lockfile and environment digest, available resources and gate order. It never fetches.

Review project scripts, dependencies and Git configuration before trusting a checkout. The runner executes code with your account's filesystem and network permissions. Offline npm mode cannot prevent project code from opening network connections or reading credentials. Use only trusted local projects, never arbitrary pull requests. Do not register a project with deployment or billable side effects in verification scripts. There is no dependency installation. The calculated lock key does not attest to installed node_modules.

~~~powershell
node tools/centre.mjs run repx FULL_SHA --trust-local --focused
node tools/centre.mjs run repx FULL_SHA --trust-local
node tools/centre.mjs handoff repx RUN_UUID
node tools/centre.mjs handoff repx NEW_RUN_UUID TASK_UUID
node tools/centre.mjs draft repx RUN_UUID
~~~

Substitute exact identifiers. Focused checks require matching tests/*.test.mjs paths. The local profile runs Git whitespace checks, available typecheck/type-check and lint scripts, top-level Node test files, test and build scripts. The first failure ends the run. It does not claim that every project-specific release gate is covered. The runner checks HEAD and worktree cleanliness before and after gates. Output is reduced to gate labels, exit status, duration, bounded diagnostic codes, a constrained file location and fingerprints. Fresh coverage/coverage-summary.json and dist files can supply measurements. Command centre stores no full process output. A local pass permits preparation of a review packet only.

For a dependency batch, create a JSON object outside the installations with project IDs as keys and exact 40-character Git revisions as values. Include all upstreams. Run node tools/centre.mjs batch PATH_TO_JSON --trust-local. The scheduler runs one project at a time in dependency order, favouring least-recently-run peers. Failures block dependent runs. A batch does not lock every checkout between stages.

Ctrl+C requests cancellation. If a worker vanishes, inspect the recorded lease, verify its entire process tree is gone, then use node tools/centre.mjs retire RUN_UUID --confirmed-no-descendants. The operation refuses a live owner. Never remove a lease to bypass an active check.

## Agent and release boundary

The Stop hook only journals eligible idle events for configured, trusted workspaces. Conversation IDs are hashed. Automatic cloud launches from that hook are disabled in this preview. Manual handoff prints a bounded brief for eligible type or code failures. No paid agent call is made. Submit subsequent results with the same task ID. A repeated fingerprint within 24 hours, ambiguous failure, or exhausted repair allowance requires human review. No merge, delivery or approval is implied. Existing legacy approval workflows remain separate.

## Recovery

Startup records a deduplicated local decision when a latest job exists. Use node tools/centre.mjs review to review or record the current state. Checkpoints require matching job, revision, stage and execution identifiers. They are advisory metadata and cannot reconstruct a PASS. The review never replays work. Reattachment after complete worker loss needs provider verification. For the existing controlled orphan workflow inspect node autopilot/recovery.mjs before considering any confirmed action. This conservative workflow can retain the preliminary reservation estimate.

For a terminal CANCELLED CPU job with matching history, confirmed release, outstanding same-day reservation and no lock or pending work, run node tools/centre.mjs settlement. Review the duration, original hourly rate, resulting totals and job identity. Independently confirm remote cleanup. Only with approval use node tools/centre.mjs settlement --confirm TOKEN. The token binds the ledger, job, rate and UTC day. The operation verifies a backup and recomputes under the normal locks. Uncertain records, changed rates, GPU usage and cross-day cases need manual review. Never settle twice.

## Storage and integrity

- node tools/centre.mjs audit checks SQLite integrity and the chained event digests. A local hash chain is not immutable against an administrator.
- node tools/centre.mjs backup creates a verified SQLite snapshot for the new centre only. Record its SHA-256 separately. Keep the snapshot private.
- node tools/centre.mjs restore-drill SNAPSHOT SHA256 NEW_DIRECTORY creates an isolated restored copy. It never selects a live destination automatically.
- node tools/centre.mjs signature TRUSTED_PUBLIC_KEY SIGNATURE checks an externally supplied Ed25519 signature over RELEASE-MANIFEST.json. Establish trust in the key separately.
- node tools/centre.mjs archive repx FULL_SHA --reviewed-source creates an optional private source ZIP after a limited credential pattern scan and a path screen. Review contents independently. The cache is scoped by project and digest, capped at 128 MiB per object, and never uploaded by the centre. Repeated requests verify bytes before reuse. It excludes generated directories, rejects tracked attribute files and does not replace provider-side verification.
- node tools/centre.mjs cache repx previews cache entries over 30 days old. Add --prune DIGEST only after review. Unknown files are preserved.

The summary worker limits each local/cloud history selection to 200 records. Analytics use observed results only. Pass rate counts PASS and FAIL. Recovery intervals measure first failure to next pass per project, scope and route. Estimates use median successful full cloud observations across the selected profile. They do not establish the provider balance. Historical rows and archived reports remain private. Access is scoped to the selected Studio profile, not per operating-system user inside that profile.

Preview 3: recovery-plan compares the exact local checkpoint metadata and journal, and records a review-only acknowledgment after token confirmation. It does not verify provider-side data, dispatch, release resources or certify completion. The new inspector explicitly shows whether local identity is corroborated.
