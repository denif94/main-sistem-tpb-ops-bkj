# PT TPB OMS — Local Development App (Tasks 01–10)

Local-only implementation of **Customer Master & Work Location** (Task 01), **Ticketing Core & Ticket Lifecycle** (Task 02), **Mobilization Batch** (Task 03), **Authentication, Users & Location Scopes** (Task 04), **Evidence, Photo Workflow & Offline Synchronization** (Task 05), **Integration, Backup & Recovery** (Task 06), **Activation Race Fix & CI** (Task 08), **WITA Scheduler Hardening** (Task 09), and **Final Consolidated Remediation** (Task 10) for PT Trisatria Persada Borneo (PT TPB). Task 10 remains incomplete for owner-decision/hosted items documented in its handover; it is not an independent audit or production-readiness claim.

> **Important:** This is a local development implementation only. It is **not** approved for production, uses application-owned D1 credentials/sessions (no external identity provider), and does **not** deploy any hosted cloud resources.

## Architecture (Rp0 Target Stack)

- **Backend API:** Cloudflare Workers (`src/`) — zero runtime dependencies.
- **Database:** Cloudflare D1 / SQLite (`migrations/0001_customer_and_work_locations.sql` … `migrations/0006_task10_remediation.sql`).
- **Private evidence storage:** local Cloudflare R2 binding `ATTACHMENTS` (`pttpb-oms-local-attachments`); no hosted bucket is created or deployed.
- **Frontend UI:** Responsive vanilla ES-module SPA compatible with Cloudflare Pages (`public/`), with IndexedDB offline queue (`public/js/offline-store.js`, `public/js/sync-engine.js`).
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
npm test                    # Full Vitest suite
npm run build:check         # wrangler deploy --dry-run
```

## Authentication and Session Security (Task 04)

- Production/default mode uses application-owned D1 credentials: username + password hashed with PBKDF2-HMAC-SHA256 (Web Crypto, 100,000 iterations, per-user salt). Plaintext passwords are never stored or logged.
- Login creates an opaque session token delivered in an `HttpOnly; SameSite=Strict` cookie (secure on HTTPS); only a SHA-256 token hash is stored in `user_sessions`. Absolute expiry 8 hours, idle expiry 30 minutes; logout and account deactivation revoke sessions; password change revokes other sessions.
- Login failures are rate-limited (5 failures per 15 minutes locks the username for 15 minutes).
- Superuser creates accounts and issues single-use 24-hour activation codes; the user sets their own password.
- By default in `wrangler.jsonc`, `ENVIRONMENT` is `"production"` and `ALLOW_DEV_AUTH_ADAPTER` is `"false"` — client-supplied identity headers are ignored and unauthenticated requests fail closed with `401 UNAUTHENTICATED`.
- Enabling `ALLOW_DEV_AUTH_ADAPTER="true"` outside `ENVIRONMENT="development"` is explicitly rejected with `500 AUTH_CONFIG_INVALID`.
- The legacy dev header role switcher remains only in explicit development mode (`npm run dev`) for Task 01–03 regression personas. It is not production security. Real D1 users always have enforced location scopes.
- Local development first Superuser: `POST /api/v1/auth/bootstrap-superuser` works only when no users exist and only in explicit development mode.
- Work Location scopes are enforced by the backend for non-Superuser roles on Customers, Locations, Tickets (queue, mine, history, search, detail, events, commands), and Batches (list, detail, suggestions, create, commands). Superuser has global scope; other roles have assigned locations only.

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

### Task 04 Authentication, Users & Location Scopes endpoints

- `POST /api/v1/auth/login` — username/password login; sets session cookie.
- `POST /api/v1/auth/logout` — revoke current session and clear cookie.
- `GET /api/v1/auth/session` — authenticated own profile + capabilities.
- `POST /api/v1/auth/activate` — username + activation code + new password.
- `POST /api/v1/auth/change-password` — authenticated password change (revokes other sessions).
- `POST /api/v1/auth/bootstrap-superuser` — development-only first Superuser when `users` is empty.
- `GET /api/v1/admin/users` — list/search users (Superuser only).
- `POST /api/v1/admin/users` — create user with optional Work Location scopes (Superuser only; no password accepted).
- `GET /api/v1/admin/users/:userId` — user detail, credential status, scope history (Superuser only).
- `PATCH /api/v1/admin/users/:userId` — edit profile/role/status with `expectedVersion` (Superuser only; self role/status change blocked).
- `PUT /api/v1/admin/users/:userId/location-scopes` — replace active Work Location assignments with history preserved (Superuser only).
- `POST /api/v1/admin/users/:userId/activation-code` — issue single-use 24-hour activation code shown once (Superuser only).
- `DELETE /api/v1/admin/users/:userId` → `405 USER_HARD_DELETE_FORBIDDEN`.
- All `/api/v1/me`, Customer, Location, Ticket, Batch endpoints now resolve D1 sessions and enforce location scope (out-of-scope records return not-found).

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

Batch photo evidence remains an interim reference string; batch photo upload through the Task 05 attachment/R2 flow is not implemented. `GET /api/v1/me` now also returns `batchCapabilities`. Batch membership never grants Ticket claim/execution rights; one physical trip covers one Customer and one exact Work Location; Report Tickets cannot join a Batch.

### Task 05 Evidence, Photo Workflow & Offline Synchronization endpoints

Evidence is private: R2 objects are accessed only through authenticated, scope-checked API endpoints; there are no public object URLs. Photos are JPEG only (max 960×960 px / 1 MB), PDFs are allowed only for Report Tickets (max 5 MB), max 20 photos + 5 PDFs per Ticket, and files are validated by size, SHA-256 and basic JPEG/PDF structure before verification.

- `POST /api/v1/attachments/upload-intents` — create/replay an idempotent upload intent for the active execution owner while Ticket is `IN_PROGRESS`; server generates attachment ID, private object key and scoped upload token.
- `PUT /api/v1/attachments/:attachmentId/content` — upload raw bytes (session or `X-Upload-Token`); validates size, SHA-256, JPEG/PDF integrity/dimensions, writes to private R2 and reads back.
- `POST /api/v1/attachments/:attachmentId/confirm` — reads object from R2, recalculates SHA-256 and marks `VERIFIED` (idempotent).
- `GET /api/v1/attachments/:attachmentId` — scoped metadata; `GET /api/v1/attachments/:attachmentId/content` — scoped private download (`Cache-Control: private, no-store`, `nosniff`).
- `DELETE /api/v1/attachments/:attachmentId` → `405 ATTACHMENT_HARD_DELETE_FORBIDDEN`.
- `POST /api/v1/tickets/:ticketId/work-stages` — complete the next ordered stage (`PREPARE`, `ARRIVE_CHECK`, `BASELINE`, `EXECUTE`, `TEST`, `HANDOVER`) with structured checklist, verified evidence and optional SN/IMEI/GSM old/new identity evidence; appends `WORK_STAGE_COMPLETED` event and audit record.
- `POST /api/v1/sync/commands` — offline sync batch (1–10 commands), only `COMPLETE_WORK_STAGE`, `SUBMIT_PENDING`, `SUBMIT_COMPLETION`; each command is idempotent by `commandId`, returns per-command `ACCEPTED`/`CONFLICT`/`REJECTED`/`FAILED` result and never treats queued work as accepted. Online-only operations are rejected with `OFFLINE_OPERATION_FORBIDDEN`.
- `GET /api/v1/sync/changes?cursor=...` — bounded, location-scoped Ticket change feed with opaque cursor.
- Completion requires all six stage records with verified evidence; Report completion requires a verified `FINAL_DOCUMENT` PDF at `HANDOVER` and a final `.pdf` output reference/attachment.
- Frontend: Ticket Detail has Evidence & Work Stages, online upload/complete and “Save Offline (Sync Later)”; `#/sync` shows the local IndexedDB queue with `Waiting to Sync`, `Syncing`, `Synced`, `Failed`, `Requires Review`, local file verification, auto backoff retry, manual retry and stale-version requeue with local evidence preserved. Locally saved, uploaded/verified and workflow-accepted states are shown separately.

Known Task 05 limits: local offline data is not encrypted at rest, no device registration/revocation or 24-hour offline lease, no hosted R2 bucket, batch photos are not migrated to attachments, and no browser/Playwright E2E was run. See `docs/handover/TASK-05-EVIDENCE-OFFLINE-SYNC-HANDOVER.md`.

WITA day-boundary Pending transition logic lives in `src/jobs/wita-boundary.js` and is exported through the Worker `scheduled` entry. Task 09 prepared the production Cron Trigger `0 16 * * *` UTC (00:00 WITA; no DST) in `wrangler.jsonc`; no Worker, Cron Trigger, or other production resource has been deployed or created. Local `wrangler dev` does not execute Cron Triggers unless `--test-scheduled` is used. The scheduled handler enforces a 00:00-00:05 WITA time guard, processes all eligible Tickets in bounded keyset chunks, records progress in `scheduler_runs`, and leaves stale-claim cleanup as a separate, explicitly authorized operation. See `docs/handover/TASK-09-WITA-MIDNIGHT-SCHEDULER-HARDENING-HANDOVER.md`.
