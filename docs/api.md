# API Reference — Lost & Found Desk

Base URL: `/api` · JSON envelope: `{ "data": ..., "meta"?: {...} }` on success,
`{ "error": { "code", "message", "details"? } }` on failure.

**Global rules**
- Every endpoint except `POST /auth/login` and `GET /health` requires the session cookie
  (`lost09_sid`, HttpOnly, SameSite=Lax); no session → **401**
- Mutations (POST/PATCH/PUT/DELETE) require the `X-Requested-With: XMLHttpRequest` header
  **and** an `Origin` matching the request host; missing header or foreign origin → **403**
- Query validation failures (e.g. `page=0`, unknown enum) → **400** with issue details
- List endpoints accept `page` (≥1), `pageSize` (1–100) and return
  `meta = { page, pageSize, total, totalPages }`, ordered newest-first
- Rate limits: login **10 / 15 min per (IP + email)** → 429; API **600 / min** → 429
  (both relaxed under test)

## Auth & accounts

| Method | Path | Body | Success | Failures |
| --- | --- | --- | --- | --- |
| POST | `/auth/login` | `{ email, password }` | 201 SafeUser + sets cookie | 400 invalid body · 401 bad credentials (identical message) · 403 deactivated · 429 |
| POST | `/auth/logout` | — | 200 `{ ok: true }`, clears cookie | — |
| GET | `/auth/me` | — | 200 SafeUser | 401 |
| GET | `/auth/users` | — | 200 SafeUser[] | 401 · 403 non-admin |
| POST | `/auth/users` | `{ email, password≥8, displayName, role }` | 201 | 400 · 403 · 409 duplicate email |
| PATCH | `/auth/users/:id` | `{ displayName?, role?, isActive?, password? }` | 200 | 400 self-deactivate / self-re-role · 403 · 404 unknown id |

`SafeUser = { id, email, displayName, role, isActive }` — `password_hash` never leaves the server.
Deactivating an account deletes its live sessions immediately (subsequent requests → 401,
fresh login → 403).

## Lost reports

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/reports?status&category&q&scope=mine\|all&page&pageSize` | `scope=all` is **staff-only (403)**; members always get their own rows |
| POST | `/reports` | `{ title 3–120, description 10–2000, category, locationLastSeen 2–200, lostOn }` → **201** + `created` event. `lostOn` must be `YYYY-MM-DD`, not in the future (400) |
| GET | `/reports/:id` | 200 with `events[]`; foreign id → **404** (never 403); bad uuid → 400 |
| PATCH | `/reports/:id` | content fields and/or `{ status }` |
| GET | `/reports/:id/events` | 200 `events[]`, same 404 policy |

**PATCH rules**
- Content fields (title/description/category/location/lostOn): **reporter only (403 otherwise)**
  and **only while open** — after close → **409**
- `status`: reporter **or staff**; legal moves `open ↔ closed`; same-status or illegal → **409**
- Status change appends a `status_changed` event with actor name; response includes `events[]`

## Found items

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/items?status&category&q&scope=mine\|all&page&pageSize` | Board is shared (default `scope=all`); `claim_count` / `pending_claim_count` are **stripped for non-staff** |
| POST | `/items` | `{ title, description, category, locationFound, foundOn }` → **201** + `created` event; `foundOn` not in the future (400) |
| GET | `/items/:id` | 200 with `claims[]` (members see **only their own**) + `events[]`; unknown id → 404 |
| PATCH | `/items/:id` | content and/or `{ status }` |
| GET | `/items/:id/events` | 200 `events[]` |

**PATCH rules**
- Content fields: **finder only (403)** and **only while `available`** — once a claim is
  approved → **409** (record frozen)
- `status`: **staff only (403)**; `available → claimed` from here → **409** (only claim
  approval may do it); `claimed → returned` is the handover; `returned` is terminal; any
  illegal/same-status move → **409**

## Claims

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/claims?status&scope=mine\|all&page&pageSize` | `scope=all` **staff-only (403)** |
| POST | `/items/:id/claims` | `{ message 10–1000, lostReportId? }` → **201** + `claim_submitted` event |
| GET | `/claims/:id` | 200 with `events[]`; foreign id → **404**; staff/claimant only |
| PATCH | `/claims/:id` | decide (staff) or withdraw (claimant) |

**POST failures (all deterministic)**
- 400 message too short/long · 403 **staff cannot file claims** · 404 unknown item ·
  404 `lostReportId` not owned by the caller
- 409 finder claiming their own find · 409 item not `available` ·
  409 **claim window closed** (`found_on + 30 days`, server clock) ·
  409 linked report not open · 409 duplicate claim by same member (unique pair) ·
  409 **someone else's claim is already pending** (partial unique index decides races)

**PATCH rules**
- `{ status: 'approved' | 'rejected', decisionNote 3–1000 }` — **staff only (403)**, only
  while `pending`, note **required (400)**; approval also flips the item
  `available → claimed` **in the same transaction** — a lost race → **409**
- `{ status: 'withdrawn' }` — **claimant only**, only while `pending`; a decided claim →
  **409**; foreign claim id → **404**
- Decided claims are final: re-deciding → **409**

## Dashboard & meta

| Method | Path | Success |
| --- | --- | --- |
| GET | `/dashboard` | 200 `{ scope: 'network'\|'personal', reports, items, claims, lostByCategory, foundByCategory, pendingClaims, oldestAvailableDays, recentReports, recentItems }` — members get `WHERE … = me` scoping, staff get network totals |
| GET | `/meta/categories` | 200 `data = ['keys','phone','wallet','bag','laptop','document','clothing','jewelry','other']` (9 items) |
| GET | `/health` | 200 `{ status: 'ok', service: 'lost-found' }` (no auth) |

## Categories & statuses

- **Categories** (enum in SQL + Zod, published at `/meta/categories`):
  `keys, phone, wallet, bag, laptop, document, clothing, jewelry, other`
- **Report status**: `open → closed → open` (both directions legal, same-status 409)
- **Item status**: `available → claimed` (claim approval only) `→ returned` (terminal)
- **Claim status**: `pending → approved | rejected | withdrawn` (all terminal)
