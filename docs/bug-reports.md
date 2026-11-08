# Bug Reports — Lost & Found Desk (project 9)

Captured during the build/QA session of 2026-10-20. Each entry records how it was found,
the root cause, the fix, and how the fix was re-verified.

## BUG-001 — 30-day claim window silently never closed (product, critical)

- **Found by:** an integration test asserting `found_on = 2025-01-01` refuses a claim with
  409; it came back **201**. Root-caused with a direct API replay, not by guessing.
- **Root cause:** `node-postgres` parses `date` (OID 1082) into a JS `Date`, so the API
  returned `found_on = "2025-01-01T00:00:00.000Z"`. `claimWindowClosed()` built
  `new Date("2025-01-01T00:00:00.000Z" + "T00:00:00Z")` → **NaN** → `Date.now() > NaN` is
  always false → **items stayed claimable forever after the window**, and the same leak put
  non-conforming timestamps in front of the browser (`input[type=date]` rejects them, the
  list tables rendered `2025-01-01T00:00:00.000Z`).
- **Fix:** `server/db/pool.ts` sets `types.setTypeParser(1082, v => v)` so `date` columns
  travel as plain `YYYY-MM-DD` end-to-end (matching the API's own validation format), and
  `claimWindowClosed()` defensively takes `slice(0, 10)` and bails out on an unparseable
  date rather than pretending the window is open.
- **Re-verified:** test `enforces the 30-day claim window` now passes; live production build
  replay returns `409 {"message":"The claim window closed 30 days after the item was found"}`.
  This is the class of bug the E2E cannot see (it never claims an expired item), which is
  exactly why the rule is pinned in the test suite.

## BUG-002 — modal errors rendered behind the modal overlay (product, high)

- **Found by:** writing the rival-claim E2E probe: the claim was correctly refused with 409,
  but the first run's error banner rendered in the page body, *underneath* the modal's
  backdrop — the user would see the claim "silently" do nothing.
- **Root cause:** pages rendered one `ErrorBanner` above the content; modals mount in a fixed
  overlay above it, so any failure raised while a modal was open was invisible.
- **Fix:** every modal form now renders its own `ErrorBanner` inside the dialog
  (Reports, Items, ReportDetail, ItemDetail claim/edit/decide, Claims withdraw, Users
  create/edit). Success paths still update the page-level banner after the modal closes.
- **Re-verified:** E2E asserts `.modal .alert-error` appears with the rival-claim message;
  screenshot `docs/screenshots/rival-claim-refused.png` shows the banner inside the dialog.

## BUG-003 — list pages ignored URL query params on load (product, medium)

- **Found by:** the E2E's own filter checks: `/items?status=available&q=<marker>` still showed
  the returned item (46/48 — the checks had passed earlier only by luck of sort order).
- **Root cause:** `useState('')` on all filter fields; the URL was never read, so deep links
  and refreshes reset to unfiltered views even though the API honoured the params.
- **Fix:** `ReportsPage`, `ItemsPage`, `ClaimsPage` initialise `status/category/q/scope` from
  `useSearchParams()` on mount (P8's pages already behaved this way — parity restored).
- **Re-verified:** the two failing checks pass; share/reload of `?q=` / `?status=` views now
  reproduces the filtered list. 50/50 ×3 runs after the fix.

## BUG-004 — scaffold CSS missing the classes the pages use (product, medium)

- **Found by:** diffing the class names in `pages/*.tsx` against `styles.css` before writing
  the remaining pages: `page-header`, `page-actions`, `seg-toggle`, `card-header`,
  `activity-list`, `stat-grid` had **zero** CSS, and the table rules only matched
  `table.data` while every list page renders a bare `<table>`.
- **Impact:** unstyled headers/segmented toggles and **unstyled table cells** (no padding,
  no borders, no hover) — the same defect class as P8's BUG-002, which a 33/33 check count
  could not catch and only a screenshot review did.
- **Fix:** added the six classes (aliased to their `.page-head` / `.card-head` / `.stats-grid`
  siblings where equivalent) plus `.seg-toggle` and `.activity-list` styles, and broadened
  the table selectors to `.table-wrap table, table.data`.
- **Re-verified:** all 15 screenshots reviewed visually; tables and headers render correctly
  at 1440×900 and 390×844.

## Test-side defects found & fixed (4)

1. **Event-order assertion** claimed `created → status_changed → claim_submitted →
   claim_approved`; approval actually appends `status_changed` *after* `claim_submitted`
   (the item flip happens inside the claim-approval transaction). Assertion corrected to the
   real, chronological order.
2. **Zod message assertion:** `future` date rejection asserts on `error.message`
   ("Validation failed") — the per-issue text lives in `error.details`. Assertion now checks
   the serialized details.
3. **Cleanup arity bug:** `DELETE … WHERE id IN ($1, $2)` with one parameter → pg bind error
   at the end of the security suite. Reduced to the actual predicate.
4. **`/reports/events` expectation:** the path parses `events` as `:id`, so uuid validation
   answers **400** (not 404) — correct behaviour (it never reaches the DB); expectation fixed.

## E2E script defects found & fixed (2)

1. **Rival logged in as the finder:** the second claim was filed by `member2`, who *created*
   the item — finders can't claim their own finds, so the claim button never rendered and
   the run aborted at 22/48. Restructured: the admin creates a dedicated rival/observer
   account first, which is also reused for the route-guard and deactivated-login checks.
2. **Mid-transition mobile screenshot:** `eventually(.sidebar.open)` passes the instant the
   class lands, catching the 0.2s slide mid-flight — the first mobile shot showed a 44px
   clipped strip that looked like broken navigation. The check now waits 400ms and asserts
   the settled **216px** width plus 4 nav links before screenshotting.

## Environment defects (not product)

- **ENV-001 — PostgreSQL process dead on restore** (data intact): restarted with
  `tools/postgres/start.sh`; all 10 project databases intact. This is the third occurrence
  across sessions — check `ss -ltn | grep 55432` before trusting a connection failure.
- **ENV-002 — dependencies and browser wiped:** `node_modules` gone (`npm ci` restores from
  the lockfile) and the Playwright browser cache gone (`npx playwright install chromium`);
  fonts were present this time. The production login limiter was also tripped by my own
  smoke test, so the E2E runner restarts the server first — the shipped limit stays strict.
