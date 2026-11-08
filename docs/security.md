# Security Notes — Lost & Found Desk (project 9)

## Authentication

- **Passwords**: scrypt (`node:crypto`, N=16384, r=8, p=1, 16-byte salt per hash); a failed
  login still runs a dummy verification so unknown-email and wrong-password paths take the
  same time.
- **Sessions**: random 256-bit token, stored **hashed** (`sha256`) in `sessions`; cookie
  `lost09_sid` is `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production, 7-day TTL.
  `last_seen_at` is refreshed at most every 5 minutes.
- **Revocation**: logout deletes the row; deactivating an account deletes **all** of its
  sessions in the same request, so the cookie dies immediately (subsequent request → 401,
  fresh login → 403 — both asserted by tests).
- **No user enumeration**: unknown email and wrong password return the identical
  `401 "Invalid email or password"`.

## Authorisation (two layers, always server-side)

1. **Role gate first** (`requireRole`): admin-only user management → **403** for everyone
   else; staff-only decisions (`scope=all`, claim decisions, item status, report status by
   staff) → **403** for members; members are route-guarded off `/users` in the SPA as
   convenience only — the API refuses regardless.
2. **Ownership next, as 404**: a well-formed report/claim id outside the caller's scope
   answers **404, never 403**, so ids cannot be probed (the tests read, patch and trail-fetch
   foreign ids and an unauthenticated id, expecting 404/404/404/401). The found-item board
   is intentionally visible to all signed-in users, but **content edits are finder-only
   (403)** and claim counters are stripped from list/detail payloads for non-staff.
3. **The finder cannot claim their own find** and **staff never file claims** (409/403).

## CSRF (double barrier for cookie-authenticated mutations)

1. Custom header `X-Requested-With: XMLHttpRequest` — cross-site forms cannot set it;
   missing → **403**.
2. If an `Origin` is present it must match the request `Host` exactly; foreign origin →
   **403**. CORS is an explicit allowlist with credentials, so a browser cannot even
   preflight a foreign origin.

Both layers are covered by dedicated tests and replayed against the production build.

## Abuse controls

- **Login limiter**: 10 attempts / 15 min keyed per **(IP + email)** → 429
  `rate_limited`; verified live: 12 bad attempts → 429 while other accounts still sign in.
- **API limiter**: 600/min per IP → 429 (relaxed under test only).
- **Payload limits**: `express.json({ limit: '100kb' })` → 413 on oversized bodies;
  malformed JSON → 400.

## Injection & data handling

- SQL: **parameterised queries only** (no ORM, no string interpolation of values); dynamic
  `SET` lists are built from fixed column names, never user input.
- Validation: every body/query/params goes through Zod (`lib/validate.ts`) — enums, lengths,
  uuids, non-future dates — before touching SQL; failures → 400 with issue details.
- Errors are an envelope `{ code, message, details? }`; no stack traces in responses,
  `X-Powered-By` disabled.

## Headers (Helmet, verified on the live build)

- `Content-Security-Policy`: `default-src 'self'`, `script-src 'self'` in production
  (no `unsafe-inline` scripts), `frame-ancestors 'none'`, `object-src 'none'`,
  `form-action 'self'`, `connect-src 'self'`
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
  `X-Frame-Options`, HSTS in production; unauthenticated responses never set a session cookie.

## Secrets

- `.env` is gitignored (`git check-ignore` verified); `.env.example` carries placeholders
  only. gitleaks 8.30.1 over the **77-file commit payload**: **0 findings**; the single
  tree-level hit is the generic-API-key rule matching inside gitignored `.env` (excluded by
  gitignore, not missed) and a fresh GitHub-PAT canary confirms the scanner detects.

## Residual risks (accepted for this scope)

- Single-instance deployment: rate-limit state is in-memory (restart clears it — a known,
  documented operational property, not a bypass, because the shipped limits stay strict).
- No password-reset flow; accounts are provisioned by admins or the seed script.
- Session token is long-lived (7 days) without rotation per request.
