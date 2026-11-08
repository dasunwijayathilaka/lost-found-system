# Test Plan — Lost & Found Desk (project 9)

## 1. Scope

Verify that the server, not the browser, owns every rule of the lost & found lifecycle:
report and item status machines, the 30-day claim window, claim exclusivity, ownership
visibility, RBAC, and the desk's decision workflow — plus the SPA that drives them.

**In scope:** API contract, server-enforced business rules, concurrency at the claim slot,
security posture (CSRF/RBAC/IDOR/rate limits), the production build's runtime behaviour,
and the full browser workflow at desktop and mobile widths.

**Out of scope:** load/performance testing, multi-instance deployment, email delivery
(none exists), cross-browser coverage beyond Chromium.

## 2. Levels & tools

| Level | Tool | Count | Runs against |
| --- | --- | --- | --- |
| Integration (API) | Vitest 5 + Supertest | 54 | real HTTP + real PostgreSQL (`lost09_found_test`, schema rebuilt per run) |
| Runtime smoke | curl against the production build | ~20 assertions | `NODE_ENV=production`, port 3009 |
| Browser E2E | Playwright (Chromium, headless) | 50 checks | the production build through its real UI |

## 3. Environment

- PostgreSQL 16 (user-space cluster, `127.0.0.1:55432`): `lost09_found` (dev/demo) and
  `lost09_found_test` (schema recreated by Vitest `globalSetup` before every run).
- The suite sets `NODE_ENV=test`, which selects `TEST_DATABASE_URL` and relaxes only the
  rate limits; every other rule runs exactly as in production.
- Production runtime: built artifacts only (`dist/server`, `client/dist`), port 3009.

## 4. Risk areas → coverage

| Risk | Coverage |
| --- | --- |
| Claim window not enforced (clock/driver quirks) | claims suite pins an expired `found_on` → 409 + live replay (BUG-001 regression) |
| Two members claiming at once | partial unique index test: 1st claim 201, rival 409 while pending; freed slot re-opens after withdraw/reject |
| Duplicate claim forever | unique-pair test: withdraw then re-claim → 409 |
| Approval half-applies (claim decided, item still available) | approval test asserts the item flips in the same response; lost-race → 409 |
| IDOR on reports/claims | security suite: foreign id 404 on read/patch/trail, anon 401, staff 200 |
| Privilege escalation | member → `scope=all` 403, user list 403, claim decision 403, item status 403, staff content edit 403 |
| CSRF | missing header 403, foreign origin 403 (both layers), live replay |
| Frozen records edited late | content-after-close 409, content-after-approval 409, terminal-state 409s |
| Login abuse | dedicated app instance with limit 3 → 429; live 12×401 → 429 |
| SPA regressions the API can't see | browser E2E: filters/deep links, modal errors, route guard, off-canvas nav, layout at 390×844 |

## 5. Entry / exit criteria

- **Entry:** `npm ci` from the lockfile, database reachable, migrations applied.
- **Exit (met for this release):** typecheck 0 errors; build exit 0; 54/54 tests green on
  3 consecutive runs; smoke assertions pass against the production build; 50/50 E2E checks
  ×3 runs with 0 console/page errors; screenshots visually reviewed; `npm audit` 0;
  gitleaks 0 on the commit payload.

## 6. Data management

- The integration suite creates its own users/items per test (unique emails, markers) and
  the schema is dropped/recreated per run — no cross-run state.
- The E2E is **self-marking** (`E2E<epoch>` titles/emails) and **self-cleaning**: it deletes
  only its marker rows afterwards, verified back to the seed counts
  (5 users / 4 reports / 6 items / 3 claims / 19 events).
- The production login limiter is restarted between E2E runs (in-memory store) so repeat
  runs don't flake — the shipped limit itself is never weakened.
