# V12 Premium UX — Part 4: Run History

Cumulative upgrade from Part 3. Mission Control, Pipeline Studio, Live Pipeline and Analytics are retained. This phase redesigns Run History, not the persistent Activity Archive.

## Install safely

1. Close the previous Studio instance. Preserve existing SQLite databases and the complete local-delivery directory using the V12 offline maintenance utility; do not overwrite active ledgers or operation claims.
2. Extract the full ZIP to `D:\WorkStation\RepX-CI-Studio-v12-Premium-UX-Part4\`.
3. Use `Start-CI-Monitor.cmd` for read-only monitoring; open Run history from the sidebar.
4. Run `node --test tests/*.test.mjs` with the supported Node runtime. Workstation acceptance is still required; follow V12-START-HERE.md for platform-specific requirements.

## History controls

- Four KPIs: observed latest runs, successful completions, failed completions (including timeout/startup failure), latest attempts greater than one.
- Stacked outcome mix and observation coverage, computed from the entire fresh repository sample; filters narrow the table, not the headline metrics.
- Combine search, status, workflow, branch, and first/rerun attempt filters. Search supports run ID, run:attempt, branch, commit, PR and trigger. Sort newest, oldest or longest. Page size 10/15/25.
- Select the workflow title to inspect the corresponding current attempt in Live Pipeline. The chevron expands full commit, workflow, trigger, start/update times and reported PR numbers. External link opens the explicit attempt on GitHub.
- Duration tracks are relative to the longest matching observed duration. Running durations are elapsed estimates, not billed runner time. Unknown timestamps are not assigned a duration.
- Freshness: on overview polling failure, the redesigned history clears its figures, rows and expandable evidence; no destructive actions are exposed.
- The latest GitHub sample is bounded and does not represent all historical attempts. Use Activity Archive for earlier locally observed attempts. No additional API requests or paid runtime dependencies are introduced.

## Verified in the development environment

- All 86 backend tests passed after the initial frontend changes; backend source is unchanged from Part 3.
- JavaScript syntax passes.
- `tests/browser-history-premium.py`: counts, pagination, combined filters, keyboard expansion, full commit, attempt-specific links/navigation, escaping, 320/390/768/1024/1440px, disconnected-state clearing and no POST requests.
- Shared `browser-ui.py`, `browser-analytics-premium.py` and `browser-portfolio-render.py` passed after the final frontend changes.
- Browser checks used explicitly isolated fixture responses. Other inherited specialized browser suites were not rerun in this phase. Live Windows acceptance remains outstanding.

No changes to RepX AI, remote workflows, backend authorization or deployment logic. Production deployment remains locked.
