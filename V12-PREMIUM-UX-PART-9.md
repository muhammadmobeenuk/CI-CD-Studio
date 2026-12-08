# V12 Premium UX — Part 9: Activity Archive

## Install
Stop the previous monitor and tray processes. Preserve the existing SQLite data and full local-delivery directory; do not overwrite an active database. Extract this cumulative package to `D:\WorkStation\RepX-CI-Studio-v12-Premium-UX-Part9\`. Launch `Start-CI-Monitor.cmd`, then select Activity archive. All prior UX phases are included.

## New workspace
- Four ledger KPIs: retained attempts, observed failed attempts, returned events and background observer status.
- Selectable stacked daily activity chart for the last 14 UTC dates; empty dates are unobserved within the returned event sample, not proof of zero activity.
- Attempt-outcome distribution from the latest retained snapshot per run/attempt.
- Search, outcome and attempt filters, sort order and 20-row attempt pagination.
- Expandable full commit SHA, exact GitHub attempt links and direct event filtering by run ID plus attempt.
- Sequence-descending event journal with event-kind, text, date and attempt filters, 12-event pagination, and distinct requested/accepted/uncertain retry and cancellation labels. An accepted control request does not prove execution completion.
- Historical ledger remains readable during GitHub disconnection; a failed local ledger fetch clears the UI. History write errors warn of incomplete records.
- Responsive layout, keyboard-selectable calendar, existing SVG icon system, bounded table/journal scrolling.

## Boundaries
The backend and storage schema are unchanged. Archive API returns at most 1,000 retained attempts and the latest 200 events (underlying activity retention 2,000). The calendar only represents returned events. This journal is not tamper-proof and is not a complete GitHub audit trail. Event dates are observation dates in UTC, not execution dates. Displayed event timestamps follow existing local-time formatting. The screenshot uses labeled test fixtures; fixtures are isolated in tests. No paid dependency, GitHub write, production deployment or RepX AI modification.

## Acceptance
86/86 backend tests passed before and after changes. New archive browser suite plus shared UI, portfolio-render and operations browser suites passed. Verified exact attempt scope, filters, date buckets, paging, missing local ledger, escaped text, write error, no POST requests, keyboard and 320/390/768/1024/1440px viewport overflow checks. Other specialized suites and native Windows acceptance remain outstanding. An initial 320px overflow was fixed and retested. Expanded commit details reset when the archive redraws. Run `node --test tests/*.test.mjs`; optional browser regression requires Python Playwright and Chromium. No new runtime dependencies.
