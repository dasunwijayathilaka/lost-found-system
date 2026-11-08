# Known Issues / Limitations — Lost & Found Desk (project 9)

Accepted scope trade-offs, not hidden defects. Each entry says what happens today and what
a production hardening pass would add.

## Product scope

1. **No hard deletes for reports/items/claims.** The lifecycle is status-based
   (`open ↔ closed`, `available → claimed → returned`, `pending → approved|rejected|withdrawn`);
   records are kept for audit. There is no "delete my report" endpoint — a member closes it
   instead. Deletion exists only for admin-managed **users** (deactivate; row survives).
2. **No notifications.** The desk does not email/push anyone when a claim is filed or
   decided; the dashboard's pending queue is the notification surface.
3. **No file attachments / photos.** Reports and claims are text-only, so matching relies on
   written descriptions.
4. **No password reset or self-service profile.** Accounts are created by admins or the
   seed script; members cannot change their own password through the UI (admin can).
5. **Claim window is fixed at 30 days** (`CLAIM_WINDOW_DAYS` in `lib/access.ts`). It is a
   constant, not per-category policy; changing it requires a code change + migration of
   expectations (tests pin the number's behaviour, not the literal).

## Operational

6. **Rate-limit state is in-memory** (express-rate-limit, single process). Restarting the
   server clears the login window — correct for a single-instance deployment, wrong for
   multi-instance (needs a shared store). The E2E runner deliberately restarts the process
   between runs to get a fresh window rather than weakening the shipped limit.
7. **Sessions are not rotated per request** and there is no idle timeout; the 7-day TTL and
   `last_seen_at` bookkeeping are the only lifetimes. Logout and deactivation revoke
   immediately.
8. **PostgreSQL must be running** (`tools/postgres/start.sh`); the cluster has died on
   session restore three times now (data intact each time — see `bug-reports.md` ENV-001).
   Connection failures should be diagnosed there first.
9. **Vitest schema drop** (`DROP SCHEMA public CASCADE`) owns `lost09_found_test` entirely —
   never point a shared database at `TEST_DATABASE_URL`.

## Frontend

10. **Chromium-only E2E.** No Firefox/WebKit runs; layout is verified at 1440×900 and
    390×844 only.
11. **The SPA route guard is convenience, not security** — `/users` hiding for members is
    mirrored by API 403s; all real enforcement is server-side.
12. **No optimistic UI.** Mutations wait for the server response before updating, so a slow
    API shows the button's busy state rather than speculatively rendering.

## Non-goals

- Multi-tenant sites/branches (single desk per deployment).
- Barcode/QR or hardware integration for tagging items.
- Public (signed-out) browsing — everything except `/login` and `/health` requires a session
  by design, so the board can't be scraped anonymously.
