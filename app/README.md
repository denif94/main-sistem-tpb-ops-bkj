# PT TPB OMS — Local Development App (Tasks 01–03)

Local-only implementation of **Customer Master & Work Location** (Task 01), **Ticketing Core & Ticket Lifecycle** (Task 02) and **Mobilization Batch** (Task 03) for PT Trisatria Persada Borneo (PT TPB).

> **Important:** This is a local development implementation only. It is **not** approved for production, has **no** production authentication provider configured, and does **not** deploy any hosted cloud resources.

## Architecture (Rp0 Target Stack)

- **Backend API:** Cloudflare Workers (`src/`) — zero runtime dependencies.
- **Database:** Cloudflare D1 / SQLite (`migrations/0001_customer_and_work_locations.sql`, `migrations/0002_ticketing_core.sql`, `migrations/0003_mobilization_batches.sql`).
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
npm test                    # Vitest suite (99 tests)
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

### Task 02 Ticketing Core endpoints

Ticket mutations use the canonical command envelope `{ commandId, schemaVersion: 1, expectedVersion?, payload }` and return `{ ok: true, commandId, outcome: "ACCEPTED", entity }`. Ticket errors use the flat contract `{ ok: false, errorCode, message, retryable, commandId, preserveLocalPayload, fieldErrors?, canonical? }`.

- `GET /api/v1/tickets` — canonical actionable queue (`REVISION`, `QUEUED`, `PENDING`), optional `customerId` filter only, fixed page 10, keyset `cursor`, order REVISION then oldest then Ticket ID.
- `GET /api/v1/tickets/mine` — Tickets currently claimed, executing, or awaiting the actor's verification.
- `GET /api/v1/tickets/history` — CLOSED/CANCELLED history with status/ticketType/customerId/workLocationId/`q`/limit/offset filters.
- `POST /api/v1/tickets` — create Operational or Report Ticket online (server-generated `TPB-TKT-YYYY-NNNNNN`).
- `GET /api/v1/tickets/:ticketId` — detail, history, and server-computed `allowedActions`.
- `GET /api/v1/tickets/:ticketId/events` — bounded lifecycle events.
- `POST /api/v1/tickets/:ticketId/claim` — atomic self-claim (status unchanged).
- `POST /api/v1/tickets/:ticketId/release` — release unstarted claim (owner, Supervisor, or Superuser with rules).
- `POST /api/v1/tickets/:ticketId/start` — start execution (`IN_PROGRESS`).
- `POST /api/v1/tickets/:ticketId/pending` — controlled Pending reason; ends execution and releases claim.
- `POST /api/v1/tickets/:ticketId/completion` — submit evidence for verification (`AWAITING_VERIFICATION`); Report requires final `.pdf` output reference.
- `POST /api/v1/tickets/:ticketId/verification` — selected Supervisor `APPROVE` (→ `CLOSED`) or `RETURN` with controlled reason (→ `REVISION`).
- `POST /api/v1/tickets/:ticketId/cancel` — Superuser-only terminal cancellation with reason.
- `POST /api/v1/tickets/:ticketId/cancel-request` — any role logs a reasoned cancellation request (status unchanged).
- `GET /api/v1/supervisors` — local synthetic eligible Supervisor list.
- `DELETE /api/v1/tickets/:ticketId` → `405 TICKET_HARD_DELETE_FORBIDDEN`.

### Task 03 Mobilization Batch endpoints

Batch mutations use the same canonical command envelope `{ commandId, schemaVersion: 1, expectedVersion?, payload }` and flat error contract. `expectedVersion` is required for commands on an existing Batch and forbidden on create. Batch commands are online-only, idempotent and version-checked.

- `GET /api/v1/mobilization-batches` — list Batches with `status`, `customerId`, `workLocationId`, `limit` (1–100), `offset`.
- `POST /api/v1/mobilization-batches` — create Batch (`customerId`, `workLocationId`, optional `picUserId`, optional initial `ticketIds[]` max 50). Server allocates `TPB-BAT-YYYY-NNNNNN`; creator is default PIC. Technician/Supervisor/Superuser only.
- `GET /api/v1/mobilization-batches/suggestions?ticketId=...` — read-only eligible same-Customer/exact-Work-Location suggestions; no auto-claim or auto-attach. `batchId` may replace `ticketId`.
- `GET /api/v1/mobilization-batches/:batchId` — Batch detail with `activeMembers`, `memberships`, `events`, `progress`, `allowedActions`.
- `GET /api/v1/mobilization-batches/:batchId/suggestions` — read-only eligible suggestions for the Batch scope.
- `POST /api/v1/mobilization-batches/:batchId/tickets` — add eligible Ticket while Batch is `OPEN`/`IN_PROGRESS` (does not claim it).
- `DELETE /api/v1/mobilization-batches/:batchId/tickets/:ticketId` — detach Ticket with command-envelope body while `OPEN`/`IN_PROGRESS`/`RETURNING`; blocked during active execution.
- `POST /api/v1/mobilization-batches/:batchId/start` — `OPEN` → `IN_PROGRESS`; requires `departurePhotoRef` (or `photoRef`).
- `POST /api/v1/mobilization-batches/:batchId/return` — `IN_PROGRESS` → `RETURNING`; requires `returnPhotoRef` (or `photoRef`).
- `POST /api/v1/mobilization-batches/:batchId/close` — `RETURNING` → `CLOSED`; blocked by active execution or claimed-unstarted member Tickets; non-PIC Superuser needs `reason`. Does not change Ticket status.
- `POST /api/v1/mobilization-batches/:batchId/cancel` — non-terminal → `CANCELLED`; Superuser only, mandatory reason; leaves Ticket status/claims/executions unchanged.
- `POST /api/v1/mobilization-batches/:batchId/pic` — reassign PIC; Supervisor/Superuser only.
- `DELETE /api/v1/mobilization-batches/:batchId` → `405 BATCH_HARD_DELETE_FORBIDDEN`.

Batch photo evidence is stored as interim reference strings until the R2/attachment module is implemented. `GET /api/v1/me` now also returns `batchCapabilities`. Batch membership never grants Ticket claim/execution rights; one physical trip covers one Customer and one exact Work Location; Report Tickets cannot join a Batch.

WITA day-boundary Pending transition logic lives in `src/jobs/wita-boundary.js` and is exported through the Worker `scheduled` entry. No Cloudflare Cron Trigger is configured in this local-only task. Offline sync, attachments/R2 and production authentication are not implemented.
