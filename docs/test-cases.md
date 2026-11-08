# Test Cases — Lost & Found Desk (project 9)

IDs: `AUTH-*`, `SEC-*`, `REP-*`, `ITM-*`, `CLM-*`, `DASH-*` (integration, Vitest+Supertest,
54 cases) and `E2E-*` (browser, Playwright, 50 checks). Expected results are server answers
(`401/403/404/409/…`), never UI-only assertions, except in the `E2E` group.

## Integration suite (54)

### AUTH (8)
| ID | Case | Expected |
| --- | --- | --- |
| AUTH-01 | login → `/me` → logout → `/me` | 201 + cookie `lost09_sid` HttpOnly SameSite=Lax · 200 · 200 · 401 |
| AUTH-02 | wrong password / unknown email | identical 401 "Invalid email or password" |
| AUTH-03 | invalid login body | 400 `bad_request` |
| AUTH-04 | `/me` without session | 401 |
| AUTH-05 | admin deactivates a signed-in account | patch 200 → live cookie 401, fresh login 403, `sessions` rows deleted |
| AUTH-06 | admin creates user; duplicate email; weak password | 201 · 409 · 400 |
| AUTH-07 | member lists/creates users | 403, 403 |
| AUTH-08 | admin deactivates self / changes own role | 400, 400 |

### SEC (11)
| ID | Case | Expected |
| --- | --- | --- |
| SEC-01 | mutation without `X-Requested-With` | 403 |
| SEC-02 | mutation from foreign `Origin` | 403 "Cross-origin" |
| SEC-03 | hardened headers on `/health` | CSP `default-src 'self'` + `frame-ancestors 'none'`, nosniff, referrer `no-referrer`, no `X-Powered-By` |
| SEC-04 | unauthenticated response sets no cookie | no `set-cookie` |
| SEC-05 | malformed JSON body | 400 |
| SEC-06 | oversized payload (200 kB description) | 413 |
| SEC-07 | login limiter (dedicated app, limit 3) | 429 `rate_limited` |
| SEC-08 | foreign report id: read/patch/trail + anon + staff | 404 · 404 · 404 · 401 · 200 |
| SEC-09 | foreign claim id: read/patch + anon + staff | 404 · 404 · 401 · 200 |
| SEC-10 | member `scope=all` on reports and claims | 403, 403 |
| SEC-11 | deactivated cookie stops working | `/me` 200 → deactivate → 401 |

### REP (8)
| ID | Case | Expected |
| --- | --- | --- |
| REP-01 | all endpoints unauthenticated | 401 ×3 (list, create) |
| REP-02 | create validation: too-short, future date, bad category; then valid create + detail | 400 · 400 (issue detail says future) · 400 · 201 `open`, 1 `created` event |
| REP-03 | filters status/category/q + pagination + `page=0` | 200 filtered · 200 1 row · meta honest · 400 |
| REP-04 | member list = own only; `scope=all` member 403; staff 200 contains row | as stated |
| REP-05 | owner edits open → close → repeat close → edit after close → reopen | 200 · 200 (2 events) · 409 · 409 · 200 |
| REP-06 | non-owner patch 404; staff content patch 403; staff close 200 | 404 · 403 · 200 |
| REP-07 | invalid uuid read/patch; `/reports/events` as :id | 400 · 400 · 400 |
| REP-08 | `/events` after create+close | 200, `['created','status_changed']` |

### ITM (9)
| ID | Case | Expected |
| --- | --- | --- |
| ITM-01 | endpoints unauthenticated | 401 ×2 |
| ITM-02 | create validation (short, future) + valid create | 400 · 400 · 201 `available`, `created` event, `claims: []` |
| ITM-03 | board shared; `scope=mine` narrows; claim counters stripped for members, present for staff | 200 rows · own-only · counters undefined vs number |
| ITM-04 | filters category/status/q + pageSize cap | 200 filtered · 1 row · meta |
| ITM-05 | content edit: stranger 403, staff 403, finder 200 | 403 · 403 · 200 |
| ITM-06 | status: direct `claimed` 409, skip-to-`returned` 409, same-status 409, member status 403, approval flips via claim flow, handover 200, `returned` terminal 409 | as stated |
| ITM-07 | content edit frozen after approval | 409 |
| ITM-08 | invalid uuid / unknown uuid | 400 · 404 (read & events) |
| ITM-09 | link foreign lost report 404; own open report 201; closed report 409 | 404 · 201 · 409 |

### CLM (13)
| ID | Case | Expected |
| --- | --- | --- |
| CLM-01 | file claim + trail + detail enrichment | 201, `claim_submitted` event, item/claimant names |
| CLM-02 | message <10 / >1000 chars | 400, 400 |
| CLM-03 | staff files a claim | 403 |
| CLM-04 | finder claims own find | 409 "logged yourself" |
| CLM-05 | claim a claimed/returned item | 409 "already claimed" |
| CLM-06 | claim an item found 2025-01-01 | 409 "claim window" (BUG-001 regression) |
| CLM-07 | second member while first pending → 409; withdraw → rival 201 | 201 · 409 · 201 |
| CLM-08 | same member re-claims after withdrawing | 409 "already claimed" (unique pair) |
| CLM-09 | approve without note 400; with note 200; item flips; trail order; re-decide 409 | as stated |
| CLM-10 | reject: note required, item stays available, slot freed for rival | 200 · `available` · 201 |
| CLM-11 | member self-approves own claim | 403 |
| CLM-12 | stranger withdraws 404; claimant withdraw 200; twice → 409 | 404 · 200 · 409 |
| CLM-13 | scoping: mine contains claim, stranger's list doesn't, staff `scope=all` contains, `status=pending` filter honest | as stated |

### DASH (5)
| ID | Case | Expected |
| --- | --- | --- |
| DASH-01 | unauthenticated | 401 |
| DASH-02 | member `scope: personal` vs staff `network`; counts ≥ member's own | 200 both |
| DASH-03 | pending queue: staff sees claim, bystander 0, claimant 1 with item title | as stated |
| DASH-04 | category mix + `oldestAvailableDays` ≥ 19 for a 2026-10-01 find | 200 |
| DASH-05 | `/meta/categories` = 9 enum values, anon 401 | 200 · 401 |

## Browser E2E (50 checks, `scripts/e2e-ui.mjs`)

| Group | Checks | What it proves |
| --- | --- | --- |
| Admin setup (2) | users list, created account row | account provisioning through the UI |
| Member: dashboard + report (10) | personal heading, nav guard, stat cards, donuts, create in list + open badge, detail text, Edit visible, `created` trail, edit confirms | file → see → edit a lost report |
| Member: claim flow (6) | claim button, modal offers the open lost report, confirmation, list row, pending badge, Withdraw offered | claim filing incl. report-link evidence |
| Member: close (3) | closed badge, both trail moves (`Status open → closed`), Edit hidden | report lifecycle through the UI |
| Finder member2 (4) | dashboard, log find in list, available badge, Edit disappears after approval | finder flow + frozen record |
| New member: guard + rival (2) | bounced off `/users`, rival claim refused **inside the modal** | SPA guard + BUG-002 regression |
| Staff desk (15) | overview, pending queue, claim counter, Decide, note-gating (disabled→enabled), approval confirmation, claimed badge, atomic trail, handover, returned badge, no further actions, both status filters, decided claim with note | complete desk workflow + filters/deep links (BUG-003) |
| Admin (3) | nav, deactivation badge, login refused "deactivated" | user management + revocation |
| Mobile 390×844 (5) | no horizontal overflow, sidebar hidden, toggle opens, settled 216px width, nav links present | off-canvas nav + BUG-004/mobile-shot guard |

Deliberate negative probes produce the only HTTP failures in the report: `409` rival claim
and `403` deactivated login (both asserted, so they don't fail the run); anything else
unexpected does.
