# Handover Report — TASK 02: Ticketing Core & Ticket Lifecycle

> **Important Status Notice:** This is a local development implementation only. It is **not** approved for production. Production authentication, hosted deployment, offline synchronization, Mobilization Batch and the final independent project-wide audit are out of scope. No independent audit has been completed. Normal self-testing is reported below and is not an independent audit.

## 1. Project Identity

| Field | Value |
|---|---|
| Company | PT Trisatria Persada Borneo (PT TPB) |
| Repository | `https://github.com/denif94/main-sistem-tpb-ops-bkj` |
| Active branch | `main` (`Arsip` is historical only and was not touched) |
| Baseline commit SHA (Task 01 tip verified before work) | `c4ca31e2f050bd2b4bd70e8e6a35ade158cdeeeb` |
| Task 02 implementation commit SHA | `058db3246085c5795d9ef172a9d731401fa34265` |
| Handover SHA-update commit SHA | Created directly after this file update; exact remote `main` tip verified via `git ls-remote origin main` and reported in the final response |
| Environment | Local development only; Rp0; no hosted or production resources created |
| Data | Synthetic data only in tests and seeds |

### Specification conflicts identified and resolution

| Conflict | Canonical resolution used |
|---|---|
| Task prompt words `SUBMITTED_FOR_VERIFICATION` / `VERIFIED` vs canonical status list | Canonical PRD v2.0, State Machine v2.0 and Data Dictionary v2.0 define exactly: `QUEUED`, `IN_PROGRESS`, `PENDING`, `AWAITING_VERIFICATION`, `REVISION`, `CLOSED`, `CANCELLED`. Completion submit sets `AWAITING_VERIFICATION`. Supervisor approval sets `CLOSED`. No `VERIFIED` status exists. |
| Task prompt asks "Status filters, search, etc." on ticket listing vs canonical Queue contract | `GET /api/v1/tickets` remains the canonical actionable queue: `REVISION`/`QUEUED`/`PENDING` only, optional `customerId` filter only, fixed page size 10, keyset cursor, no search/status/sort. Filter/search/history capabilities are implemented on `GET /api/v1/tickets/history` (CLOSED and CANCELLED), and assigned/owned view on `GET /api/v1/tickets/mine`. |
| Prompt says "Close" as a separate action vs canonical | Canonical `CLOSED` happens only through selected-Supervisor `APPROVE` on `POST /api/v1/tickets/{ticketId}/verification`. No separate close endpoint exists. |
| Prompt says ticket type "Maintenance — PM / Unplanned" | Implemented canonical codes `MAINTENANCE_PM`, `MAINTENANCE_UNPLANNED`. Report Ticket type code is `REPORT`. |
| Report category in OpenAPI draft includes `CUSTOM` vs Final Decisions v1.0 / Report Ticket v2.0 | Binding value is `AD_HOC`; canonical categories implemented: `DAILY`, `WEEKLY`, `MONTHLY`, `AD_HOC`. |
| Priority values in Data Dictionary are "to be frozen" | Interim controlled values `NORMAL` and `URGENT` (the UI wireframe shows URGENT). Priority is stored but never used for queue ordering. This is documented as a gap, not an approved final list. |

## 2. Database and Migration Changes

Migration: `app/migrations/0002_ticketing_core.sql` (applied after Task 01 `0001_customer_and_work_locations.sql`). No existing table or column in `0001` was altered.

| Table | Purpose / Key invariants |
|---|---|
| `reference_sequences` | Atomic per-key sequence row; `TICKET:<WITA year>` allocates ticket numbers with `INSERT ... ON CONFLICT DO UPDATE ... RETURNING`. |
| `tickets` | Canonical Ticket records. Status CHECK for seven canonical statuses. Operational vs Report CHECK: Operational requires `work_location_id` + non-empty free-text `vehicle_id`; Report requires `work_location_id IS NULL`, `vehicle_id IS NULL`, Report Title/Category/Period. Composite FK `(work_location_id, customer_id)` references `work_locations(work_location_id, customer_id)` to enforce Customer–Location match. `verifier_user_id <> created_by` CHECK. Unique case-insensitive `ticket_ref`. Version, created/updated timestamps, pending/revision reasons, submit/verify/close/cancel fields. No hard delete; ticket identity and reference immutable triggers. |
| `ticket_claims` | Separate claim history (`SELF_CLAIM`; `ACTIVE`/`RELEASED`/`SUPERSEDED`), partial unique index guarantees at most one ACTIVE claim per Ticket. No hard delete. |
| `ticket_executions` | Separate execution history with start/end timestamps, partial unique index guarantees at most one active execution per Ticket. No hard delete. |
| `ticket_submissions` | Immutable completion submission evidence metadata (`evidence_refs_json`, `final_output_ref`, note, submitter, timestamp). Trigger requires final output reference for REPORT Ticket submissions. Prior submissions preserved across Revision. |
| `ticket_events` | Append-only lifecycle events (actor id/role, prior/new status, ticket version, command id, reason, metadata). Update/delete blocked by triggers. |
| `command_receipts` | Idempotent command receipts: command id PK, actor, command type, entity, canonical payload SHA-256 hash, original result status/JSON, committed time, 30-day detail expiry, permanent tombstone flag. |
| `scheduler_runs` | Per-job per-WITA-business-date run record for the boundary job. |

Indexes: `idx_tickets_queue(status, created_at, ticket_id)`, `idx_tickets_customer_status`, `idx_tickets_verifier_status`, `idx_tickets_status_updated`, plus claim/execution/submission/event/receipt lookup indexes. No Vehicle Master, Batch, GPS/Dashcam or Ticket Group table was created.

`app/test/setup.js` now loads both migrations. `npm run db:migrate:local` applied `0001` (17 commands) and `0002` (30 commands) cleanly.

## 3. API Endpoints and Contracts

All Ticket endpoints require authentication. Ticket mutation and Ticket error responses use the canonical flat command contract:

- Success: `{ ok: true, commandId, outcome: "ACCEPTED", entity: { id, version, status, ... } }`
- Error: `{ ok: false, errorCode, message, retryable, commandId, preserveLocalPayload, fieldErrors?, canonical?, correlationId? }`
- Mutation request envelope: `{ commandId, schemaVersion: 1, expectedVersion?, payload }`. `commandId` is client-generated immutable, 1–128 safe characters. `expectedVersion` is required for existing Ticket commands and forbidden for create.

| Method & path | Purpose | Authorization / notes |
|---|---|---|
| `POST /api/v1/tickets` | Create Ticket online | All four roles. Operational payload: `ticketKind`, `customerId`, `workLocationId`, `vehicleId` (free text, no Vehicle Master), `ticketType`, `priority`, `summary`, `verifierUserId`. Report payload: `ticketKind`, `customerId`, `reportTitle`, `reportingCategory`, `reportingPeriod{startDate,endDate}` WITA dates, optional `requestSource`, `requestorName`, `requestorContact`, `summary`, `verifierUserId`. Report rejects Vehicle ID/Work Location fields. Returns 201 with `ticketRef`. |
| `GET /api/v1/tickets` | Canonical actionable queue | All authenticated roles. Query: optional `customerId`, optional `cursor` only; duplicate/unknown params rejected. Fixed page 10. Order: REVISION first, oldest `created_at`, stable `ticket_id`. |
| `GET /api/v1/tickets/mine` | My Work view | Authenticated; Tickets with active claim, active execution, or awaiting verification for the actor. |
| `GET /api/v1/tickets/history` | Closed/History list | Authenticated; only CLOSED and CANCELLED. Optional `status=ALL|CLOSED|CANCELLED`, `ticketType`, `customerId`, `workLocationId`, `q` (ticket ref/vehicle/report title/summary/customer), `limit` (1–100), `offset`. |
| `GET /api/v1/tickets/{ticketId}` | Ticket detail and permitted history | Authenticated. Returns `data` with overview, active claim/execution, claims, executions, submissions, events, and server-computed `allowedActions`. |
| `GET /api/v1/tickets/{ticketId}/events` | Lifecycle event page | Authenticated; `limit` 1–200, `offset`. |
| `POST /api/v1/tickets/{ticketId}/claim` | Self-claim online | TECHNICIAN, SUPERVISOR, SUPERUSER (not MANAGER); selected verifier cannot claim own verification Ticket; no active claim. Status unchanged; version increments. |
| `POST /api/v1/tickets/{ticketId}/release` | Release unstarted claim | Claim owner, or SUPERVISOR/SUPERUSER (reason required for non-owner). Active execution returns `409 EXECUTION_ACTIVE`. |
| `POST /api/v1/tickets/{ticketId}/start` | Start work | Active claim owner only. Sets `IN_PROGRESS`, creates execution record. |
| `POST /api/v1/tickets/{ticketId}/pending` | Submit Pending | Active execution owner; controlled Pending reason required. Sets `PENDING`, ends execution and releases claim atomically. |
| `POST /api/v1/tickets/{ticketId}/completion` | Submit for verification | Active execution owner; payload `evidenceRefs[]` required; Report requires `finalOutputRef` ending `.pdf`; optional `note`. Sets `AWAITING_VERIFICATION`, stores immutable submission, ends execution and releases claim atomically. |
| `POST /api/v1/tickets/{ticketId}/verification` | Approve to CLOSED or return to REVISION | Selected Supervisor (`verifierUserId`) with role SUPERVISOR; independent of creator and execution owner. Payload `decision: APPROVE|RETURN`, `reasonCode` required for RETURN from controlled list. Automatic validation must pass. |
| `POST /api/v1/tickets/{ticketId}/cancel` | Final cancellation | SUPERUSER only; mandatory reason. Terminal `CANCELLED`; ends active execution and releases active claim atomically. |
| `POST /api/v1/tickets/{ticketId}/cancel-request` | Request cancellation | Any authenticated role; reason required; status unchanged; audited event. |
| `GET /api/v1/supervisors` | Local-development eligible Supervisor list | Authenticated; static local synthetic directory only. |
| `DELETE /api/v1/tickets/{ticketId}` | Not allowed | `405 TICKET_HARD_DELETE_FORBIDDEN`. |
| `GET /api/v1/me` | Existing profile endpoint extended with `ticketCapabilities` | Authenticated. |
| `POST /api/v1/tickets/{ticketId}/dispatch`, `/reassign` | Not implemented | Documented gap; Task 02 uses self-claim only. |

Idempotency: payload hash is SHA-256 of a canonical JSON object containing command type, ticket id, expected version and payload. Same `commandId` + same actor + same hash replays the stored original response without new writes/events. Same `commandId` with different payload hash or different actor returns `409 IDEMPOTENCY_KEY_REUSED` with `preserveLocalPayload: true`.

## 4. Ticket Numbering Design

- Format: `TPB-TKT-YYYY-NNNNNN`, where `YYYY` is the WITA business year and `NNNNNN` is zero-padded to 6 digits.
- Allocation: server-side only, inside `reference_sequences` using one atomic `INSERT ... ON CONFLICT(seq_key) DO UPDATE SET last_value = last_value + 1 RETURNING last_value`.
- `tickets.ticket_ref` has a case-insensitive UNIQUE constraint and an immutability trigger.
- A failed create can consume a sequence value; numbers are never reused. No frontend-generated number is accepted.
- Concurrency test: 12 parallel creates produced 12 accepted Tickets and 12 distinct `ticket_ref` values.

## 5. Lifecycle State Machine Implemented

Canonical statuses: `QUEUED`, `IN_PROGRESS`, `PENDING`, `AWAITING_VERIFICATION`, `REVISION`, `CLOSED`, `CANCELLED`.

| Current | Command / event | Next | Effects / guards |
|---|---|---|---|
| — | Create | `QUEUED` | Online; type-specific validation; selected independent Supervisor; reference allocation; audit + event + receipt. |
| `QUEUED` / `PENDING` / `REVISION` | Claim | unchanged | Active claim created; version increments; no active claim allowed; selected verifier blocked. |
| `QUEUED` / `PENDING` / `REVISION` | Start | `IN_PROGRESS` | Active claim owner only; execution record created; claim stays active until submission/cancel. |
| `IN_PROGRESS` | Submit Pending | `PENDING` | Controlled reason; execution ended; claim released; reason stored. |
| `PENDING` / `REVISION` | Claim then Start | `IN_PROGRESS` | New claim required; revision/pending reason cleared on start (event history preserves prior). |
| `IN_PROGRESS` | Submit Completion | `AWAITING_VERIFICATION` | Execution owner; evidence required; Report final PDF reference required; submission stored immutably; execution ended; claim released. |
| `AWAITING_VERIFICATION` | Verification RETURN | `REVISION` | Selected Supervisor; controlled reason; automatic validation; prior submission retained; event/audit. |
| `AWAITING_VERIFICATION` | Verification APPROVE | `CLOSED` | Selected Supervisor; automatic validation; verification/closure fields recorded; read-only terminal. |
| any non-terminal | Cancel (Superuser) | `CANCELLED` | Reason required; active execution ended and claim released atomically; terminal; retained in history. |
| any non-terminal | Cancel request | unchanged | Event `CANCELLATION_REQUESTED` + audit; does not execute cancellation. |
| `CLOSED` / `CANCELLED` | ordinary mutation | — | Rejected (`409 INVALID_STATE_TRANSITION` or role/claim guard). |

Automatic verification validation checks: status is `AWAITING_VERIFICATION`; completion submission exists with evidence; Report submission has `.pdf` final output; no active claim; no active execution; verifier is not creator, submitter, or execution owner. Failure returns `409 AUTOMATIC_VALIDATION_FAILED`.

All transitions update `tickets.version` optimistically and commit ticket change + dependent claim/execution/submission rows + immutable event + audit + command receipt in one `DB.batch()` transaction. A stale `expectedVersion` returns `409 STALE_VERSION` with canonical `{entityId, version, status}` and `preserveLocalPayload: true`.

## 6. Authorization Matrix Actually Implemented

| Capability | Technician | Supervisor | Manager | Superuser |
|---|---:|---:|---:|---:|
| Create Ticket online | Yes | Yes | Yes | Yes |
| View Ticket / queue / history / mine | Yes | Yes | Yes | Yes |
| Claim Ticket | Yes | Yes | No (`403`) | Yes |
| Start / submit Pending / submit Completion (active claim/execution owner) | Yes | Yes | No | Yes |
| Release own unstarted claim | Yes | Yes | No | Yes |
| Release another user's unstarted claim | No | Yes (reason) | No | Yes (reason) |
| Release active execution | No | No | No | No (not implemented in Task 02; returns `409 EXECUTION_ACTIVE`) |
| Verify APPROVE/RETURN | No | Selected Supervisor only, independent, no self-verification | No | No routine override implemented |
| Execute final cancellation | No | No | No | Yes (reason + audit) |
| Request cancellation | Yes | Yes | Yes | Yes (via cancel endpoint) |
| Official Customer/Location Master write | No | No | No | Yes (Task 01 unchanged) |

The local authorization boundary is the existing Task 01 `defaultAuthAdapter`: fail-closed by default (`401`), dev headers accepted only when `ENVIRONMENT=development` and `ALLOW_DEV_AUTH_ADAPTER=true`, rejected in production mode. No production authentication provider is configured. No secrets are stored or logged. SQL is parameterized throughout.

## 7. WITA Time Handling and Scheduling

- `app/src/lib/wita.js` derives WITA calendar dates with `Intl.DateTimeFormat` using `Asia/Makassar`; `witaDayStartUtcMs(witaDate)` converts 00:00 WITA (UTC+8) to UTC epoch ms. Timestamps are stored as UTC epoch milliseconds; all business dates use WITA.
- Ticket reference year uses the WITA year. Report period dates are validated as real `YYYY-MM-DD` WITA dates with `start <= end`.
- `app/src/jobs/wita-boundary.js` implements `runWitaBoundaryPending(db, { now, businessDate })`:
  - `IN_PROGRESS` with active claim → `PENDING`, reason `AUTO_PENDING_DAY_BOUNDARY`, ends active execution, releases active claim, increments version, appends SYSTEM event + audit + receipt.
  - `QUEUED` with active claim but not started → `PENDING`, releases claim, same reason/event/audit/receipt (no execution existed).
  - `PENDING` / `REVISION` with an active unstarted claim → releases claim, status unchanged, event `AUTO_CLAIM_RELEASED` (prevents hidden reservation).
  - `AWAITING_VERIFICATION`, `QUEUED` without claim, `CLOSED`, `CANCELLED`, `PENDING`/`REVISION` without claim → unchanged.
  - Idempotent per WITA business date: `scheduler_runs` blocks a second completed run on the same date; each Ticket uses deterministic receipt command id `sys-wita-<businessDate>-<pending|release>-<ticketId>`; event/audit/receipt writes are gated by ticket version.
- `export default { fetch, scheduled }` includes a Worker `scheduled(event, env)` entry that calls the job with `event.scheduledTime`.
- **Limitation:** No Cloudflare Cron Trigger is configured or deployed. Required future trigger for 00:00 WITA is UTC `0 16 * * *` (WITA has no DST). Tests invoke the job and `worker.scheduled` directly against local D1. Cloudflare scheduled delivery, retries and production timezone behavior are not proven.
- No recurring Report generation is implemented in Task 02.

## 8. Offline Boundary and Limitations

- All Ticket mutations implemented in Task 02 are **online-only** commands with mandatory idempotency IDs, expected versions, receipts and server time.
- No offline synchronization engine, IndexedDB outbox, sync endpoints, attachment upload or device registration/revocation is implemented. Do not treat Task 02 as offline-capable.
- Interfaces prepared for future offline work: canonical command envelope, payload hash, command receipts, immutable events, optimistic concurrency with `preserveLocalPayload` and canonical state on conflict.
- Offline progress for previously authorized Tickets, 24-hour offline lease, conflict review, and Superuser recovery of claims stuck offline remain **not implemented**. Active execution force release by Superuser is not implemented; `POST /release` returns `409 EXECUTION_ACTIVE`. Use final cancellation (Superuser) to stop an active Ticket for now.

## 9. Frontend Screens Implemented

Integrated into the existing `app/public/` SPA (no second frontend; Task 01 Customer Master screens unchanged):

- **Ticket Queue** (`#/tickets`): canonical REVISION → oldest → Ticket ID order, fixed 10-row keyset "Load next 10", optional Customer filter only, loading/empty/error states, mobile cards + desktop table.
- **My Work** (`#/tickets/mine`): Tickets currently claimed, executing, or awaiting the actor's verification.
- **Closed / History** (`#/tickets/history`): CLOSED and CANCELLED visibly distinguished; status/type/customer/search filters; pagination; no hard-delete control.
- **Create Ticket** (`#/tickets/new`, `#/tickets/new?kind=REPORT`): separate Operational and Report forms; required markers; Customer-driven Work Location options; free-text Vehicle ID with "no Vehicle Master" note; Supervisor selector with self-verification option disabled; Report form has no Vehicle ID or Work Location field; Cancel.
- **Ticket Detail** (`#/tickets/:id`): overview, Report details when applicable, ownership/claim/execution history, pending/revision/verification info, submission evidence, lifecycle history, and server-computed action buttons (Claim, Release, Start, Submit Pending, Submit for Verification, Approve & Close, Return to Revision, Cancel, Request Cancellation) with dialogs and reason/evidence fields.
- Responsive mobile-first CSS additions appended to `styles.css`; WITA timestamp display; HTML escaping.

## 10. Test Commands and Actual Results

All commands were executed locally in this chat workspace after the final code edits.

| Command | Actual result | Notes |
|---|---|---|
| `cd app && npx vitest run` | **PASS** | 9 test files passed, **68/68 tests passed**. Task 01 regression: 36/36. New Task 02: ticket-creation 10, ticket-lifecycle 6, ticket-time 4, ticket-security 6, ticket-frontend 6 = 32/32. |
| `cd app && npm run build:check` | **PASS** | `wrangler deploy --dry-run --outdir=.wrangler/dry-run`; 15 asset files, Worker bundle 160.03 KiB / gzip 28.78 KiB; D1/ASSETS bindings; `ENVIRONMENT="production"`, `ALLOW_DEV_AUTH_ADAPTER="false"`. No deployment occurred. |
| `cd app && npm run db:migrate:local` | **PASS** | Applied `0001` (17 commands) and `0002` (30 commands) to local D1. |
| `cd app && npm run dev -- --port 3000` | **PASS (local smoke)** | Wrangler local server started; `GET /api/v1/health` → 200; `GET /api/v1/tickets` with dev Technician headers → 200 `{"items":[],"pageSize":10,"nextCursor":null}`. |
| `python3 scripts/validate_pttpb_docs.py` | **PASS** | `10 required documents and all invariant checks.` |
| Real browser click-through / Playwright E2E | **NOT RUN** | Frontend renders, validation, API client and HTML/CSS are covered by Vitest; no live Chromium interaction was executed. |
| Independent audit | **NOT RUN** | Owner decided the independent audit occurs after planned module implementation. This report is engineering self-testing. |
| Cloudflare hosted D1 / Cron / production security | **NOT RUN / NOT DEPLOYED** | No hosted resource or production deployment was created. |

Coverage highlights: each Operational type; Report without Vehicle/Location; missing Customer/Location/Vehicle; invalid Customer; Location of another Customer; free-text Vehicle ID; concurrent numbering; idempotent create/claim and key reuse; claim success/conflict; unauthorized release; start ownership; invalid transitions; pending valid/invalid reasons; resume; completion; Report PDF rule; automatic verification validation failure; approve/return/revision/close; cancellation authorization and cancel-request; terminal state protection; WITA date boundary; automatic pending; scheduler idempotency; terminal exclusion; role matrix; IDOR; stale version; duplicate requests; SQL-injection-shaped input; DB triggers; frontend states/responsive; Task 01 regression.

## 11. Files Created and Modified

### Created
- `app/migrations/0002_ticketing_core.sql`
- `app/src/lib/wita.js`
- `app/src/lib/ticket-constants.js`
- `app/src/lib/commands.js`
- `app/src/lib/ticket-validation.js`
- `app/src/config/supervisors.js`
- `app/src/db/ticket-repository.js`
- `app/src/jobs/wita-boundary.js`
- `app/src/routes/tickets.js`
- `app/public/js/ticket-validation.js`
- `app/public/js/views/ticket-list.js`
- `app/public/js/views/ticket-form.js`
- `app/public/js/views/ticket-detail.js`
- `app/test/ticket-helpers.js`
- `app/test/ticket-creation.test.js`
- `app/test/ticket-lifecycle.test.js`
- `app/test/ticket-time.test.js`
- `app/test/ticket-security.test.js`
- `app/test/ticket-frontend.test.js`
- `docs/handover/TASK-02-TICKETING-CORE-HANDOVER.md`

### Modified
- `app/src/index.js` (Ticket routes, `/me` ticket capabilities, supervisors route, `scheduled` export)
- `app/src/auth/authorization.js` (ticket capability summary and field-execution role helper)
- `app/src/lib/errors.js` (Ticket error codes and database error mapping)
- `app/src/lib/response.js` (canonical flat command error response when command envelope is used)
- `app/test/setup.js` (loads migrations 0001 and 0002)
- `app/public/index.html` (Tickets navigation, title/footer)
- `app/public/js/app.js` (Ticket routes and state)
- `app/public/js/api.js` (Ticket API client and flat error parsing)
- `app/public/styles.css` (Ticket and responsive styles appended)
- `app/README.md` (Task 02 commands/endpoints)
- `app/package.json` (description Task 01 + Task 02)
- `docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md` (local task implementation evidence appended; verdict remains HOLD)

### Not modified
- Canonical specifications in `docs/` other than the handover and evidence register above.
- `poc/poc-01/`, `AI-START-HERE.md`, `PRD.md`, existing Git history.

## 12. Known Issues and Limitations

1. **Production authentication/authorization scope:** Dev header adapter only. Work Location scope filtering is not implemented; all authenticated roles can read all Tickets/Customers in local mode. Manager/Technician/Supervisor write/verify/cancel restrictions are enforced server-side.
2. **Supervisor directory is local-only:** `app/src/config/supervisors.js` is a static synthetic list (`dev-supervisor-1..3`) because no User/identity store exists yet. Replace with the approved directory when identity/scope modules are authorized.
3. **Priority catalogue not frozen:** Interim `NORMAL`/`URGENT`; priority never affects ordering.
4. **No dispatch/reassign:** `POST /dispatch` and `/reassign` are not implemented. Claim is self-claim only. Superuser force release of an active execution is not implemented (`409 EXECUTION_ACTIVE`); documented recovery path is final cancellation.
5. **Superuser verification override not implemented:** Verification is restricted to the selected Supervisor (role SUPERVISOR). No routine Superuser substitute verification or verifier reassignment.
6. **Evidence model is interim:** Completion stores evidence reference strings and final output reference in `ticket_submissions`. Actual file upload/storage, JPEG/PDF binary limits, six-stage work-packet progression, per-type evidence matrix, and R2 attachment lifecycle are **not implemented**. Six operational stages are not enforced by this task; only non-empty evidence references and Report `.pdf` output reference are enforced. No image scoring.
7. **Offline sync not implemented:** See section 8. All mutations are online-only.
8. **Cloudflare schedule not configured:** Job logic and `scheduled` export exist and are tested locally; no Cron Trigger deployed. Required future cron: `0 16 * * *`.
9. **No recurring Report schedules or generation:** Report Ticket manual creation/completion works; schedules, period snapshots and report templates are out of scope.
10. **No Mobilization Batch:** Out of scope; no Batch tables/routes/UI.
11. **Queue/history pagination:** Queue uses canonical keyset cursor; history/mine use bounded offset/limit and simple bounded lists.
12. **Browser E2E not run:** UI logic is unit-rendered; live click-through against the dev server was not executed.
13. **Broader project HOLD remains:** Rp0 storage, hosted D1/R2/Workers limits, physical Android/offline/key behavior, backup/restore, real migration dry run, semantic OpenAPI contract tests and UAT remain unproven. Do not claim production readiness.

## 13. Recommended Next Module

**Mobilization Batch** (after normal engineering review of this Task 02 diff). It should reuse Ticket claim/execution separation, enforce one Customer + exact Work Location, keep Report Tickets out of Batches, add outbound/return activities with one photo each, and must not mutate Ticket status on Batch close/cancel. Evidence/attachment storage, user/location scope directory, and offline sync remain separate follow-up modules.

## 14. Git Verification

- Baseline verified with `git ls-remote origin refs/heads/main` = `c4ca31e2f050bd2b4bd70e8e6a35ade158cdeeeb`.
- Implementation commit `058db3246085c5795d9ef172a9d731401fa34265` and this handover were committed directly to `main` as authorized by the owner. This handover file was then updated with that exact implementation SHA in a follow-up commit. The final remote `main` SHA after push is reported in the final response and was verified with `git ls-remote origin main`. No force push, no history rewrite, no new branch, no `Arsip` usage.
