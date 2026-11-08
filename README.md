<div align="center">

![Lost & Found — Project 09](docs/readme/hero-banner.png)

# Lost & Found System

**A role-based platform to report lost belongings, register found items, and manage item claims with an auditable trail.**

![TypeScript](https://img.shields.io/badge/TypeScript-Full--Stack-3178C6?style=flat-square) ![React](https://img.shields.io/badge/React-19-149ECA?style=flat-square) ![Express](https://img.shields.io/badge/Express-5-172B4D?style=flat-square) ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square) ![QA](https://img.shields.io/badge/Automated_Tests-54%2F54_Passing-008B74?style=flat-square) ![License](https://img.shields.io/badge/License-MIT-DB3557?style=flat-square)

*QA Portfolio · Project 09 · Private repository*

</div>

---

## Product preview

![Lost & Found product showcase](docs/readme/product-showcase.png)

The app provides distinct workflows for **administrators**, **staff**, and **members**. The screenshots below are captured from the functioning local application using seeded **fictional demo data**; no passwords, database credentials or API keys are included in this documentation.

## What the app does

| Capability | Description |
|---|---|
| Lost reports | Members create and manage lost-item reports; open/closed status and ownership checks |
| Found-item board | Browse and search found items, filter by status and category, view details |
| Claims workflow | Submit a claim for an available item; staff approve or reject with a decision note |
| Ownership & roles | Member-scoped data; staff desk-wide visibility; administrator account management |
| Activity history | Audit events for creation, claim filing, decisions and item status changes |
| Dashboard | Personal statistics for members and network-wide operational summaries for staff/admins |
| Validation & security | Input validation, session-based auth, CSRF-related mutation header checks and rate limiting |

### Claim lifecycle

```text
Available found item
     |
     +-- Member files claim --> Pending
                                   |
                           +-------+-------+
                           |               |
                       Approved         Rejected
                           |               |
                     Item claimed      Available
                           |
                      Returned (handover)

Member can withdraw a claim while it is still pending.
The claim window is restricted to 30 days from the date found.
```

## Gallery

### Administrator

| Network overview | Lost reports |
|:---:|:---:|
| ![Admin dashboard](docs/showcase/admin/dashboard.png) | ![All lost reports](docs/showcase/admin/lost-reports.png) |
| Found items board | Claims desk |
| ![Found items](docs/showcase/admin/found-items.png) | ![All claims](docs/showcase/admin/claims.png) |

![Administrator user management](docs/showcase/admin/users.png)

### Member

| Personal dashboard | Personal reports |
|:---:|:---:|
| ![Member dashboard](docs/showcase/member/dashboard.png) | ![Member lost reports](docs/showcase/member/lost-reports.png) |
| Found items | My claims |
| ![Member found items](docs/showcase/member/found-items.png) | ![Member claims](docs/showcase/member/claims.png) |

### Staff

| Operational dashboard | Claims overview |
|:---:|:---:|
| ![Staff dashboard](docs/showcase/staff/dashboard.png) | ![Staff claims](docs/showcase/staff/claims.png) |
| Lost reports | Found item register |
| ![Staff lost reports](docs/showcase/staff/lost-reports.png) | ![Staff found items](docs/showcase/staff/found-items.png) |

The `docs/showcase/` directory includes **16 original UI screenshot files** covering the above screens and item detail views.

## Technology

- **Client:** React 19, TypeScript, React Router, Vite 8
- **API:** Node.js, Express 5, TypeScript, Zod
- **Data:** PostgreSQL and SQL migrations
- **Auth:** Cookie-backed sessions and password hashes via Node `scrypt`
- **Quality:** Vitest 5, Supertest, TypeScript checks, npm audit

## QA & testing

The verified local test run on **8 November 2026** reported **54 passing tests across 6 files**:

| Automated suite | Tests |
|---|---:|
| Claims | 13 |
| Found items | 9 |
| Lost reports | 8 |
| Security | 11 |
| Authentication | 8 |
| Dashboard | 5 |
| **Total** | **54 / 54** |

Test scenarios cover ownership scoping, authorization failures, claim state transitions, 30-day claim limits, session invalidation, validation, rate limits and activity logs. Screenshot walkthroughs also verified navigation and page rendering for admin, member and staff roles. **Screenshots alone do not prove every create/update operation**; automated tests provide the deeper workflow coverage.

Run checks:

```powershell
npm ci
npm audit --audit-level=low
npm run typecheck
npm run build
npm test
```

**Caution:** Automated tests reset the configured *test* schema. Never point `TEST_DATABASE_URL` at a development, production, or unrelated database. The local setup includes checks requiring the dedicated Project 09 test database and role.

## Local development

### Prerequisites

- Node.js **20.19+** (verified on Node 22)
- PostgreSQL (verified on PostgreSQL 16)
- npm and PowerShell/terminal

1. Install dependencies: `npm ci`.
2. Copy `.env.example` to `.env` and replace **all** placeholders with strong local credentials. The `.env` file must never be committed.
3. Create two **separate PostgreSQL databases** with dedicated app roles. The security-repaired local scripts expect the development database `lost_found_p09` owned by `lost_found_p09_app`, and the test database `lost_found_p09_test` owned by `lost_found_p09_test`.
4. Apply migrations with `npm run migrate` only after verifying the configured development database and role.
5. Seed fictional development data with `npm run seed` **only on a disposable Project 09 development database**. This command replaces demo data and is not safe for production.
6. Start both servers using `npm run dev` or separate terminals:

```powershell
npm run dev:server
# In a second terminal
npm run dev:client
```

For localhost-only front-end binding, start Vite directly:

```powershell
.\node_modules\.bin\vite.cmd --host 127.0.0.1 --port 5179 --strictPort
```

The API defaults to `http://localhost:3009`. The frontend port depends on local Vite settings and availability; follow the URL shown in your terminal. `vite.config.ts` may warn about native ESM config loading in newer Vite versions; the recorded build passed despite this warning.

### Environment variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Development PostgreSQL connection string |
| `TEST_DATABASE_URL` | Dedicated test PostgreSQL connection string |
| `SESSION_SECRET` | Random secret for sessions; at least 32 characters |
| `ADMIN_PASSWORD` | Strong local password for seeded demo accounts; never printed |
| `PORT` | API listening port (default `3009`) |
| `APP_ORIGIN` | Backend CORS/origin configuration |
| `NODE_ENV` | `development`, `test`, or `production` |
| `COOKIE_SECURE` | Cookie secure-mode override for local HTTP testing |

> The seed creates fictional demo accounts including `admin@lost.local`, `staff@lost.local` and `member@lost.local`. Their passwords are configured privately in `.env` and intentionally **not provided** in this README. Do not use demo data or passwords in a deployed production system.

## Repository security posture

- `.env`, `.env.local`, dependency directories, build outputs, logs, private keys and credential vaults are excluded from the repository.
- A private `.env` is used locally; the only tracked environment template is `.env.example` with placeholder values.
- Project 09 development/test roles and databases are isolated from other QA projects.
- Local migrations, seed and test-schema reset include database/role identity guards.
- Before publishing, the release process runs Gitleaks and exact-match checks against local private configuration values.
- Source-level checks and tests improve security confidence but do not replace professional independent security testing.

## Project structure

```text
client/                 React frontend
server/                 Express API, DB, auth, tests
migrations/             Versioned SQL migrations
scripts/                Development and QA scripts
docs/                   API and QA documentation
  readme/               Branded README visual assets
  showcase/             16 UI screenshots, grouped by role
.env.example            Public template (placeholders only)
README.md               This documentation
LICENSE                 MIT license
```

More project detail: [`docs/api.md`](docs/api.md) · [`docs/test-plan.md`](docs/test-plan.md) · [`docs/test-cases.md`](docs/test-cases.md) · [`docs/security.md`](docs/security.md) (where available in the project source).

## License

MIT — see [`LICENSE`](LICENSE).

---

<div align="center">

**Project 09 / Lost & Found System**  ·  *Built for QA portfolio demonstration*

</div>
