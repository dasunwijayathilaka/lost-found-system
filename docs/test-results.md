# Test Results — Lost & Found Desk (project 9)

Run date: **2026-10-20**. All commands executed from the project root; outputs below are
quoted from the captured logs (`.logs/e2e-run*.log`, terminal transcripts).

## 1. Typecheck & build

```
$ npm run typecheck          # tsc --noEmit (server tsconfig) && tsc --noEmit (client tsconfig)
> tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.client.json
exit 0 — no diagnostics

$ npm run build              # typecheck → tsc -p tsconfig.build.json → vite build
client/dist/assets/index-DsVHjlML.js   315.48 kB │ gzip: 93.33 kB
client/dist/assets/index-7jzrgvFA.css   11.22 kB │ gzip:  3.09 kB
✓ built in 261ms            — exit 0
```

## 2. Integration suite (54 cases, real HTTP + real PostgreSQL)

```
$ npm run migrate:test && npm test
Applied migrations: 0001_init.sql

 RUN  v5.0.3 … /project-09-lost-found
 ✓ server/tests/security.test.ts  (11 tests) 1419ms
 ✓ server/tests/reports.test.ts   ( 8 tests) 1112ms
 ✓ server/tests/claims.test.ts    (13 tests) 2799ms
 ✓ server/tests/items.test.ts     ( 9 tests) 1603ms
 ✓ server/tests/auth.test.ts      ( 8 tests) 1004ms
 ✓ server/tests/dashboard.test.ts ( 5 tests)  817ms

 Test Files  6 passed (6)
      Tests  54 passed (54)
   Duration  ~11s
```

**3 consecutive green runs** (09:15 + two immediate repeats): every run
`Test Files 6 passed (6) / Tests 54 passed (54)`.

### Defects caught by this suite before any UI existed
- **BUG-001**: `enforces the 30-day claim window` failed with `expected 201 to be 409` —
  the `date`-parser root cause (see `bug-reports.md`). Fixed at the pool level; the test is
  now the standing regression guard.
- 4 of my own assertion defects were found and corrected in the first red run
  (event order, Zod details shape, cleanup arity, `/reports/events` → 400); the product
  code needed only the BUG-001 fix. First run: 50 passed / 4 failed → final: 54/54.

## 3. Production runtime smoke (NODE_ENV=production, port 3009)

```
$ node dist/server/index.js           → lost-found API listening on http://localhost:3009 (production)
GET /api/health                        → 200 {"status":"ok","service":"lost-found"}
GET /                                  → 200 text/html          GET /reports        → 200 text/html
GET /assets/index-….js                 → 200 text/javascript     GET /assets/….css   → 200 text/css
headers: CSP default-src 'self' + frame-ancestors 'none' · nosniff · Referrer-Policy no-referrer
         X-Frame-Options present · X-Powered-By absent
GET  /api/reports (no session)         → 401
POST /api/reports (no X-Requested-With)→ 403
POST /api/reports (Origin: evil)       → 403
```

**Server-enforced rules replayed against the live build:**

| Probe | Result |
| --- | --- |
| member GET/PATCH a member2-owned report | **404** / **404** (never 403) |
| member `GET /api/reports?scope=all` | **403** |
| member2 claims the item found 2026-09-10 (past window) | **409** `The claim window closed 30 days after the item was found` |
| member claims a `returned` item | **409** |
| staff files a claim | **403** |
| member `GET /api/auth/users` | **403** |
| member files report → close → close → edit-after-close | **200 → 200 → 409 → 409** |
| 12 bad logins for one email | last = **429** (limiter), other accounts still 201 |
| smoke residue deleted; counts re-checked | 4 reports / 6 items / 3 claims = seed state |

## 4. Browser E2E (Playwright, production build)

```
$ ./run-p9-e2e.sh http://localhost:3009      # fonts + fresh server, then scripts/e2e-ui.mjs
```

| Run | Result | Notes |
| --- | --- | --- |
| attempt 1 | aborted at 22 | script bug: rival logged in as the item's finder (see BUG notes) |
| run 2 | **48/48, exit 0** | after deep-link fix (BUG-003) + rebuild |
| run 3 | **48/48, exit 0** | repeat on the same bundle — no collision |
| run 4 | **50/50, exit 0** | after 2 mobile assertions + self-cleanup were added |
| run 5 | **50/50, exit 0** | on the rebuilt bundle with a clean dataset |

Every green run: `"consoleErrors": []`, `"pageErrors": []`, `"failures": []`,
`"unexpectedFailures": []`. The report's `failedRequests` contain exactly the two
**asserted** negatives (`409 /api/items/:id/claims` rival claim, `403 /api/auth/login`
deactivated account); anything unrecognised would fail the run.

**Cleanup verified after run 5:**

```
cleanup: 1 claim(s), 1 item(s), 1 report(s), 1 user(s) removed
database: 5 users · 4 lost reports · 6 found items · 3 claims   ← exact seed state
```

## 5. Screenshots (14, all visually reviewed)

member-dashboard, member-report-created, member-report-detail, member-report-closed,
member-claims, member2-item-logged, finder-item-claimed, rival-claim-refused,
staff-dashboard, staff-approved, staff-returned, admin-users, login-refused,
mobile-dashboard.

The visual review is what caught the mobile drawer shot taken mid-transition (the check
count was already green); the assertion now waits for the settled 216px width before
capturing. Reviewed personally: member dashboard (stats/donuts/tables), staff-approved
(detail + trail + decision table), rival-claim-refused (error banner **inside** the modal —
BUG-002 fix), mobile-dashboard (full-width drawer, no overflow).

## 6. Hygiene

```
$ npm audit --audit-level=moderate      → found 0 vulnerabilities
$ npm audit --include=dev               → found 0 vulnerabilities
$ gitleaks detect (86-file commit payload copy)  → no leaks found
$ gitleaks detect (whole project dir)   → 1 finding: generic-api-key in .env  ← gitignored
  $ git check-ignore -v .env            → .gitignore:4:.env   (excluded by gitignore, not missed)
$ gitleaks self-test (fresh GitHub PAT canary)  → 1 finding: github-pat  (scanner detects)
```

Seed idempotency: `npm run seed` twice in a row → identical counts
(5 users / 4 reports / 6 items / 3 claims / **19 events** before and after).

## 7. Verdict

All exit criteria from `test-plan.md` §5 are met: typecheck 0, build 0, 54/54 ×3,
smoke green on the production build, E2E 50/50 ×2 (plus 48/48 ×2 earlier) with 0 console
errors, screenshots reviewed, audit and gitleaks clean.
