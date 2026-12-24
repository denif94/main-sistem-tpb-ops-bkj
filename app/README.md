# PT TPB OMS — Local Development App (Task 01)

Local-only vertical slice implementing **Customer Master & Work Location** for PT Trisatria Persada Borneo (PT TPB).

> **Important:** This is a local development implementation only. It is **not** approved for production, has **no** production authentication provider configured, and does **not** deploy any hosted cloud resources.

## Architecture (Rp0 Target Stack)

- **Backend API:** Cloudflare Workers (`src/`) — zero runtime dependencies.
- **Database:** Cloudflare D1 / SQLite (`migrations/0001_customer_and_work_locations.sql`).
- **Frontend UI:** Responsive vanilla ES-module SPA compatible with Cloudflare Pages (`public/`).
- **Tests:** Vitest + `@cloudflare/vitest-plugin` against the local D1/Workers runtime (`test/`).

## Local Setup & Commands

Run from `app/`:

```bash
npm install
npm run db:migrate:local
npm run db:seed:local       # optional synthetic demo data only
npm run dev                 # starts local server with dev-only auth adapter enabled
```

To verify fail-closed default mode (dev auth adapter disabled):

```bash
npm run dev:strict
```

To run automated checks:

```bash
npm test                    # Vitest suite (36 tests)
npm run build:check         # wrangler deploy --dry-run
```

## Security Notice (Development Auth Adapter)

- By default in `wrangler.jsonc`, `ENVIRONMENT` is `"production"` and `ALLOW_DEV_AUTH_ADAPTER` is `"false"` — every protected API endpoint fails closed with `401 UNAUTHENTICATED`.
- Enabling `ALLOW_DEV_AUTH_ADAPTER="true"` outside `ENVIRONMENT="development"` is explicitly rejected with `500 AUTH_CONFIG_INVALID`.
- The local development role switcher (`npm run dev`) is strictly for testing RBAC (`SUPERUSER` vs `SUPERVISOR`, `MANAGER`, `TECHNICIAN`) on a local machine. It does **not** provide production authentication or security.
- Firebase Authentication Spark remains an unapproved candidate only and is not configured here.

## Implemented API Endpoints

- `GET /api/v1/health` — liveness check.
- `GET /api/v1/auth-mode` — reports whether the non-production dev adapter is enabled.
- `GET /api/v1/me` — returns resolved actor identity and `canManageMasterData` flag.
- `GET /api/v1/customers` — search (`?q=`), status filter (`?status=ACTIVE|INACTIVE|ALL`), bounded pagination (`limit`/`offset`), derived `workLocationCount`.
- `POST /api/v1/customers` — create Customer (Superuser only).
- `GET /api/v1/customers/:customerId` — Customer detail with Work Locations, PIC history, and audit trail.
- `PATCH /api/v1/customers/:customerId` — update editable fields or archive/reactivate (`expectedVersion` required; `customerCode` immutable; Superuser only).
- `GET /api/v1/customers/:customerId/locations` — list Work Locations for a Customer.
- `POST /api/v1/customers/:customerId/locations` — create Work Location under Customer (unique `locationCode` per Customer; Superuser only).
- `GET /api/v1/locations/:locationId` — read single Work Location.
- `PATCH /api/v1/locations/:locationId` — update Work Location or deactivate/reactivate (`expectedVersion` required; `customerId` locked; Superuser only).
- `DELETE` endpoints are intentionally blocked (`405 HARD_DELETE_FORBIDDEN`) — use `status: "INACTIVE"` to archive safely.
