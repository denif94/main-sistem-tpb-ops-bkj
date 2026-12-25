# Handover Report — TASK 03: Mobilization Batch

> **Important Status Notice:** This is a local development implementation only. It is **not** approved for production. Production authentication, hosted deployment, offline synchronization, photo/attachment storage (R2), Task 04 and the final independent project-wide audit are out of scope. No independent audit has been completed. Normal engineering self-testing is reported below and is not an independent audit.

## 1. Project Identity and Implemented Features

| Field | Value |
|---|---|
| Company | PT Trisatria Persada Borneo (PT TPB) |
| Repository | `https://github.com/denif94/main-sistem-tpb-ops-bkj` |
| Active branch | `main` (`Arsip` is historical only and was not touched) |
| Baseline commit SHA (Task 02 tip verified before Task 03 work) | `9991220a188116ee50b08c8f4fe26604c837328c` |
| Task 03 implementation commit SHA | `45ec922ddc296ee89341f3a41b3d9d50ad747ce8` |
| Handover SHA-update commit SHA | Created directly after this file update; final remote `main` tip is reported in the final response and verified with `git ls-remote origin main` |
| Environment | Local development only; Rp0; no hosted or production resources created |
| Data | Synthetic data only in tests and seeds |

Implemented features:

- Create a new Mobilization Batch for one Customer and one exact Work Location, online only, with server-generated `TPB-BAT-YYYY-NNNNNN` reference. Creator is the default PIC; a Supervisor or Superuser may assign a different PIC at creation.
- Create an empty Batch or create a Batch atomically with 1–50 initial eligible Tickets (`ticketIds`). This supports "new Batch with selected Tickets".
- Add one or more eligible Tickets to an existing active Batch while it is `OPEN` or `IN_PROGRESS`, including later additions after Batch creation (the required Batch A scenario).
- Read-only same-Customer, same-exact-Work-Location suggestions for a source Ticket or for an existing Batch. Suggestions never claim or attach Tickets automatically.
- Batch list with status, Customer, Work Location filters and bounded pagination; Batch detail with member Tickets, membership history, event history, progress counts and server-computed `allowedActions`.
- Detach a Ticket while the Batch is active (`OPEN`/`IN_PROGRESS`/`RETURNING`) when the Ticket has no active execution. Claim ownership and Ticket status are unchanged.
- Lifecycle: `OPEN` → `IN_PROGRESS` (departure photo reference required) → `RETURNING` (return-arrival photo reference required) → `CLOSED`; final `CANCELLED` from a non-terminal state by Superuser only with mandatory reason. Reassign PIC with audit/event.
- Close guards: close is blocked while any active member Ticket has an active execution or an active claim that has not started (`409 BATCH_CLOSE_BLOCKED`). Close ends active memberships with `BATCH_CLOSED` and never mutates Ticket status.
- Cancel ends active memberships with `BATCH_CANCELLED` and never mutates Ticket status, claims or executions.
- Preserve batch/membership/event history: hard deletion is blocked by API (`405`) and SQL triggers; terminal Batch rows, ended memberships and events are immutable in the database.
- Integration into the existing SPA: Batches navigation, list, create, detail screens, Ticket Detail link "Plan Mobilization Batch" for actionable Operational Tickets, and dev role switcher description updated. No unrelated visual redesign.

### Specification reconciliation and decisions

| Topic | Canonical source / resolution used |
|---|---|
| Batch scope | Canonical documents require one physical trip = one Customer + one exact Work Location. Added Tickets must match both. The Task 03 prompt wording about not assuming one-Customer restriction applies only when canonical specs are silent; here canonical specs are explicit. |
| Batch statuses | Canonical: `OPEN`, `IN_PROGRESS`, `RETURNING`, `CLOSED`, `CANCELLED`. |
| Event types | Canonical enum only: `BATCH_CREATED`, `STARTED`, `RETURN_STARTED`, `CLOSED`, `CANCELLED`, `PIC_CHANGED`, `EXCEPTION`. Membership attach/detach history is stored in `mobilization_ticket_memberships` and `audit_events` (`entity_type = 'MOBILIZATION_BATCH'`), not in the event enum. |
| Eligible Ticket statuses | Task 02 canonical actionable queue statuses: `REVISION`, `QUEUED`, `PENDING`; ticket kind must be `OPERATIONAL`; same Customer and exact Work Location; no active membership in any Batch. |
| Initial Tickets on create | Canonical create payload is extended with optional `ticketIds[]` (1–50, duplicates rejected, all-or-nothing transaction) to satisfy "new Batch with selected Tickets". |
| Photo evidence | Required non-empty interim reference strings `departure_photo_ref` / `return_photo_ref`. No R2/attachment module exists yet. |
| Detach semantics | Allowed in `OPEN`, `IN_PROGRESS`, `RETURNING` only when Ticket has no active execution. A claimed-but-unstarted Ticket may be detached; membership and claim are separate, so the claim stays intact. |
| Close behavior with Pending/Awaiting Verification | A member Ticket in `PENDING` or `AWAITING_VERIFICATION` has no active claim/execution, so it does not block close. Batch close leaves its status unchanged. |
| Superuser close override | A Superuser who is not Batch PIC must supply a close `reason` (override), saved to the event/audit metadata. |
| Batch final cancellation | Superuser only, mandatory reason; no Batch cancel-request endpoint exists in the canonical contract, so none was invented. |
| PIC reassignment | Technician cannot reassign PIC. Supervisor or Superuser can reassign to a different non-empty PIC user ID. Because no user/identity store exists yet, the target ID is free text and not role-validated. |

## 2. Database Changes and Migrations

Migration: `app/migrations/0003_mobilization_batches.sql` (applied after Task 01 `0001` and Task 02 `0002`). No Task 01/02 table or column was altered.

| Table | Purpose / key invariants |
|---|---|
| `mobilization_batches` | `batch_id` PK, unique case-insensitive `batch_ref`, `customer_id`, `work_location_id`, `pic_user_id`, status CHECK, `created_by`, departure/return photo refs, lifecycle timestamps, cancellation reason, optimistic `version`, created/updated timestamps. FK `customer_id` and composite FK `(work_location_id, customer_id)` to `work_locations` enforce Customer–Location match. Status CHECK enforces required timestamps and photo references for each status. |
| `mobilization_ticket_memberships` | Membership history with `membership_id` PK, `batch_id`, `ticket_id`, attach/end actor and timestamps, `end_type` (`DETACHED`, `BATCH_CLOSED`, `BATCH_CANCELLED`), end reason, version. Partial unique indexes guarantee at most one active membership per Ticket and per `(batch_id, ticket_id)` pair. |
| `mobilization_events` | Append-only Batch lifecycle events with canonical `event_type` CHECK, actor id/role, occurred timestamp, batch version, reason code and metadata JSON. |

Indexes: `idx_batches_status_updated`, `idx_batches_customer_updated`, `idx_batches_location_updated`, `idx_batch_memberships_one_active_ticket`, `idx_batch_memberships_one_active_pair`, `idx_batch_memberships_batch`, `idx_batch_memberships_ticket`, `idx_mobilization_events_batch`, plus single-event unique indexes `idx_batch_single_start_event`, `idx_batch_single_return_event`, `idx_batch_single_close_event`.

Triggers (11): Batch hard-delete block, identity immutability, photo-ref immutability, allowed status transitions, terminal immutability; membership hard-delete block, identity immutability, ended-row immutability, insert eligibility gate (Batch must be `OPEN`/`IN_PROGRESS`; Ticket must be actionable `OPERATIONAL` with same Customer and Work Location); event update/delete immutability.

Batch references use the existing `reference_sequences` table with key `BATCH:<WITA year>` and atomic `INSERT ... ON CONFLICT DO UPDATE ... RETURNING`; `batch_ref` has a unique constraint. `app/test/setup.js` now loads migrations `0001`, `0002`, `0003`.

## 3. API Endpoints and Behavior

All Batch endpoints require authentication. Batch mutations use the canonical command envelope `{ commandId, schemaVersion: 1, expectedVersion?, payload }` and return `{ ok: true, commandId, outcome: "ACCEPTED", entity }`. Errors use the flat contract `{ ok: false, errorCode, message, retryable, commandId, preserveLocalPayload, fieldErrors?, canonical?, correlationId? }`; validation errors return HTTP 400, not-found 404, forbidden 403, conflicts/stale state 409. `expectedVersion` is required for all commands on an existing Batch and forbidden for create.

| Method & path | Purpose / behavior | Authorization |
|---|---|---|
| `GET /api/v1/mobilization-batches` | List Batches. Allowed query: `status=ALL|OPEN|IN_PROGRESS|RETURNING|CLOSED|CANCELLED`, `customerId`, `workLocationId`, `limit` (1–100, default 20), `offset` (>=0). Duplicate/unknown params rejected. Returns `{ items, total, limit, offset, pageSize, nextOffset }`. | Any authenticated role |
| `POST /api/v1/mobilization-batches` | Create Batch. Payload: `customerId`, `workLocationId`, optional `picUserId`, optional `ticketIds[]` (max 50, unique). Active Customer/Location required and must match. Returns 201 with `entity.id` (batchId), `batchRef`, status `OPEN`, version 1. | Technician/Supervisor/Superuser; Manager `403`. Non-self `picUserId` requires Supervisor/Superuser (`403 PIC_FORBIDDEN`). |
| `GET /api/v1/mobilization-batches/{batchId}` | Detail: Batch fields, `activeMembers` (and alias `tickets`), `memberships` (including ended history), `events`, `progress`, and server-computed `allowedActions`. Active members include `canDetach`. | Any authenticated role (Manager view-only) |
| `GET /api/v1/mobilization-batches/suggestions?ticketId=...` | Read-only suggestions for a source Ticket: source Ticket plus other eligible Tickets (`OPERATIONAL`, `REVISION`/`QUEUED`/`PENDING`, same Customer + exact Work Location, no active membership). Excludes source Ticket. Returns `autoClaimed: false`, `autoAttached: false`. `batchId` may be used instead of `ticketId`, but not both. | Any authenticated role |
| `GET /api/v1/mobilization-batches/{batchId}/suggestions` | Read-only eligible suggestions for an existing Batch scope. | Any authenticated role |
| `POST /api/v1/mobilization-batches/{batchId}/tickets` | Attach one Ticket. Payload `{ ticketId }`. Only while Batch `OPEN`/`IN_PROGRESS`. Rejects duplicate membership (`409 DUPLICATE_BATCH_MEMBERSHIP`), membership in another active Batch (`409 TICKET_ALREADY_IN_ACTIVE_BATCH`), ineligible Ticket (`409 TICKET_NOT_ELIGIBLE_FOR_BATCH`), and non-addable Batch state (`409 BATCH_NOT_ADDABLE`). Does not claim Ticket. | Batch PIC, Supervisor or Superuser; Manager/other Technician `403` |
| `DELETE /api/v1/mobilization-batches/{batchId}/tickets/{ticketId}` | Detach Ticket with command-envelope body `{ payload: { reasonCode? } }`. Allowed in `OPEN`/`IN_PROGRESS`/`RETURNING`; blocked if active execution (`409 EXECUTION_ACTIVE`). Ends membership with `DETACHED`; Ticket status/claim unchanged. | Batch PIC, Supervisor or Superuser |
| `POST /api/v1/mobilization-batches/{batchId}/start` | `OPEN` → `IN_PROGRESS`. Payload `{ departurePhotoRef }` or `{ photoRef }` required and non-empty. Records `STARTED` event. | Batch PIC, Supervisor or Superuser |
| `POST /api/v1/mobilization-batches/{batchId}/return` | `IN_PROGRESS` → `RETURNING`. Payload `{ returnPhotoRef }` or `{ photoRef }` required. No more Ticket additions after leaving `IN_PROGRESS`. Records `RETURN_STARTED` event. | Batch PIC, Supervisor or Superuser |
| `POST /api/v1/mobilization-batches/{batchId}/close` | `RETURNING` → `CLOSED`. Optional payload `{ reason }` (required when actor is Superuser but not Batch PIC). Blocked by active execution or claimed-unstarted active member (`409 BATCH_CLOSE_BLOCKED`). Ends active memberships with `BATCH_CLOSED`; records `CLOSED` event. | Batch PIC, Supervisor or Superuser |
| `POST /api/v1/mobilization-batches/{batchId}/cancel` | Non-terminal → `CANCELLED`. Mandatory `{ reason }`. Ends active memberships with `BATCH_CANCELLED`; leaves member Tickets/claims/executions unchanged. Records `CANCELLED` event. | Superuser only; all others `403` |
| `POST /api/v1/mobilization-batches/{batchId}/pic` | Reassign PIC. Payload `{ picUserId, reason? }`; new PIC must differ from current. Records `PIC_CHANGED` event + audit. Non-terminal Batch only. | Supervisor or Superuser only; others `403 PIC_FORBIDDEN` |
| `DELETE /api/v1/mobilization-batches/{batchId}` | Not allowed: `405 BATCH_HARD_DELETE_FORBIDDEN`. | Any authenticated role (explicit block) |
| `GET /api/v1/me` | Existing endpoint now also returns `batchCapabilities`. | Authenticated |

Idempotency and concurrency: Batch command hash is SHA-256 over canonical `{ commandType, batchId, ticketId, expectedVersion, payload }`. Receipts use `command_receipts` with `entity_type = 'MOBILIZATION_BATCH'`. Replaying the same `commandId` with the same actor/hash returns the original response without duplicate writes/events. Reusing a `commandId` with a different payload or actor returns `409 IDEMPOTENCY_KEY_REUSED` with `preserveLocalPayload: true`. Batch mutations use optimistic `version` checks and single `DB.batch()` transactions for Batch row, membership, audit, event and receipt writes. Authorization is checked before stale-version validation for Batch commands so an unauthorized actor receives `403`, not version information. Database constraints/indexes and transaction guards protect against concurrent attach, duplicate membership and race conditions; the legacy `mapDatabaseError` maps D1 UNIQUE failures on membership indexes to the canonical 409 error codes.

## 4. Batch Lifecycle and Transition Rules

| Current | Command / event | Next | Requirements / effects |
|---|---|---|---|
| — | Create / `BATCH_CREATED` | `OPEN` | Active Customer + matching active Work Location; initial eligible Tickets optional; default PIC = creator; server reference. |
| `OPEN` | Start / `STARTED` | `IN_PROGRESS` | Non-empty departure photo ref; started timestamp; photo immutable after set. Additions still allowed. |
| `IN_PROGRESS` | Return / `RETURN_STARTED` | `RETURNING` | Non-empty return photo ref; returning timestamp; additions no longer allowed; detach still allowed if no active execution. |
| `RETURNING` | Close / `CLOSED` | `CLOSED` | No active execution and no active claim on active members; ends all active memberships (`BATCH_CLOSED`); sets closed timestamp; terminal. |
| `OPEN` / `IN_PROGRESS` / `RETURNING` | Cancel / `CANCELLED` | `CANCELLED` | Superuser + reason; ends active memberships (`BATCH_CANCELLED`); sets cancellation timestamp/reason; terminal. |
| Any non-terminal | PIC change / `PIC_CHANGED` | unchanged | Supervisor/Superuser; new PIC differs from current; audited. |
| `CLOSED` / `CANCELLED` | Any mutation | — | Rejected (`409 INVALID_STATE_TRANSITION`); DB terminal trigger blocks direct updates. |

Membership ending: detach (`end_type = DETACHED`) is permitted only in `OPEN`/`IN_PROGRESS`/`RETURNING` and blocked while the Ticket has an active execution. Batch close/cancel ends memberships but never writes to the `tickets` table. Ticket claim/execution and Batch membership remain separate lifecycles; membership never grants claim/start/execute rights.

## 5. Authorization Matrix

| Capability | Technician | Supervisor | Manager | Superuser |
|---|---:|---:|---:|---:|
| List/detail/suggestions/view Batch history | Yes | Yes | Yes | Yes |
| Create Batch | Yes (PIC defaults to self) | Yes (may assign PIC) | No (`403`) | Yes (may assign PIC) |
| Add eligible Ticket / detach Ticket | Only when actor is Batch PIC | Yes | No (`403`) | Yes |
| Start / Return / Close Batch | Only when actor is Batch PIC | Yes | No (`403`) | Yes; non-PIC close needs override `reason` |
| Cancel Batch (final) | No | No | No | Yes, mandatory reason |
| Reassign Batch PIC | No | Yes | No | Yes |

Backend enforcement is authoritative. `GET /api/v1/me` returns a UI capability summary, but every route/repository guard re-evaluates the role and per-Batch PIC relation. `allowedActions` and `canDetach` are computed server-side for the actor and current state; Manager always receives none/empty. Work Location scope filtering is not implemented in the current local dev auth model, so all authenticated roles can read all Batches, consistent with Task 01/02 limitations.

## 6. Ticket Eligibility Rules

A Ticket is eligible to join a Batch only when ALL are true:

- `ticket_kind = 'OPERATIONAL'` — Report Tickets are always rejected.
- Status is one of `REVISION`, `QUEUED`, `PENDING` (actionable queue statuses from Task 02).
- `customer_id` equals the Batch Customer.
- `work_location_id` equals the Batch exact Work Location (not merely another location of the same Customer).
- The Ticket has no active (`ended_at IS NULL`) Batch membership in any Batch.

A Ticket may be `CLOSED` or `CANCELLED` while remaining in an active Batch (a previously attached Ticket can be resolved independently); this does not block close. Ineligible attach or create-with-ticket attempts return `409 TICKET_NOT_ELIGIBLE_FOR_BATCH`. Missing Ticket returns `404 TICKET_NOT_FOUND`. Attach requires Batch status `OPEN` or `IN_PROGRESS`; after `RETURNING` additions are rejected (`409 BATCH_NOT_ADDABLE`).

## 7. Customer-Based Suggestion Logic

- Source Ticket must exist and itself be eligible (`OPERATIONAL`, actionable status, has Work Location); otherwise `404 TICKET_NOT_FOUND` or `409 TICKET_NOT_ELIGIBLE_FOR_BATCH`.
- Query scope: same `customer_id` and exact `work_location_id`; `ticket_kind = 'OPERATIONAL'`; status in `REVISION`, `QUEUED`, `PENDING`; excludes the source Ticket and any Ticket with an active Batch membership; limit 50; order `REVISION` first, then oldest `created_at`, then `ticket_id`.
- The Batch suggestions endpoint uses the Batch's Customer + exact Work Location and same eligibility rules (no source exclusion).
- Suggestions are read-only: responses explicitly report `autoClaimed: false`, `autoAttached: false`; no claim, attachment, status or ownership write occurs. The UI lets the user select any subset, select all suggestions, or proceed with only the original Ticket. Creation then sends the chosen `ticketIds` (source Ticket included if selected) to the backend, which re-validates every Ticket atomically.

## 8. Frontend Changes

Integrated into the existing vanilla ES-module SPA (no second frontend; Task 01 Customer Master screens and Task 02 Ticket screens preserved):

- Navigation: new `Batches` link (`#/batches`, `nav-batches`); Batch routes are matched before Customer routes; Batches tab gets active state. Header/footer text updated to Tasks 01–03.
- `#/batches`: Batch list with status filter (ALL + five canonical statuses), Customer filter, loading/error/empty states, server pagination "Load more", responsive desktop table + mobile cards, and "Create Batch" button only when `canCreateBatch`.
- `#/batches/new` and `#/batches/new?ticketId=...`: create form with Customer selection, Customer-driven Work Location selection, optional PIC assignment for Supervisor/Superuser, source Ticket card, read-only suggestion checkboxes with "Select All Suggestions" and "Use Original only" controls, inline validation, and a note that suggestions do not claim Tickets. When arriving from Ticket Detail, the source Ticket is loaded via suggestions and preselected; the user may proceed with only it.
- `#/batches/:batchId`: detail with status badge, trip overview, progress counts, available actions from server `allowedActions` (Start, Return, Close, Cancel, Reassign PIC), add-Ticket panel with batch suggestions and checkboxes, active member table/cards with Detach action, membership history, event history, dialogs for photo refs/reasons/PIC/detach, and loading/error states. Notes state that Batch close/cancel does not mutate Ticket status and that no GPS/odometer exists.
- Ticket Detail: actionable Operational Tickets (`QUEUED`, `PENDING`, `REVISION`) show a "Plan Mobilization Batch" link to `#/batches/new?ticketId=...`.
- `api.js` adds `batchCommand` envelope helper and all Batch client methods (`getBatches`, `getBatch`, `createBatch`, `getBatchSuggestionsForTicket`, `getBatchSuggestions`, `attachTicketToBatch`, `detachTicketFromBatch`, `startBatch`, `startBatchReturn`, `closeBatch`, `cancelBatch`, `reassignBatchPic`). Flat errors and stale-version canonical state are parsed like Task 02.
- `batch-validation.js` provides Batch status labels and form/photo reference validation. Styles appended to `styles.css` for Batch badges, suggestion rows, and small-screen actions; existing Task 01/02 responsive tests remain green.
- All dynamic values are HTML-escaped. No unrelated visual redesign, no offline sync and no camera/GPS/odometer UI.

## 9. Tests Executed and Actual Results

All commands below were executed locally in this chat workspace after the final code edits.

| Command | Actual result | Notes |
|---|---|---|
| `cd app && npx vitest run` | **PASS** | 14 test files passed, **99/99 tests passed**. Task 01 regression 36/36; Task 02 regression 32/32; new Task 03 31/31 (`batch-creation` 6, `batch-membership` 7, `batch-lifecycle` 7, `batch-security` 5, `batch-frontend` 6). |
| `cd app && npm run build:check` | **PASS** | `wrangler deploy --dry-run --outdir=.wrangler/dry-run`; 19 asset files, Worker bundle 240.84 KiB / gzip 40.84 KiB; D1/ASSETS bindings; `ENVIRONMENT="production"`, `ALLOW_DEV_AUTH_ADAPTER="false"`. No deployment occurred. |
| `cd app && npm run db:migrate:local` | **PASS** | Applied `0003_mobilization_batches.sql` (26 commands) to local D1; result marked applied. |
| `cd app && npm run dev -- --port 8799` (local smoke) | **PASS** | Local Wrangler server started; `GET /api/v1/health` → 200; `GET /api/v1/mobilization-batches` with dev Technician headers → 200 empty list; `GET /` → 200 and contains `nav-batches`. Process stopped after smoke. |
| `python3 scripts/validate_pttpb_docs.py` | **PASS** | `PT TPB documentation validation PASS: 10 required documents and all invariant checks.` |
| Real browser click-through / Playwright E2E | **NOT RUN** | Frontend rendering, escaping, form validation, API client and HTML/CSS presence are covered by Vitest; no live browser interaction was executed. |
| Independent audit | **NOT RUN** | Owner decided the independent project-wide audit occurs after the planned modules are complete. This report is engineering self-testing only. |
| Hosted Cloudflare D1/R2/Cron or production deployment | **NOT RUN / NOT DEPLOYED** | No hosted resource was created or activated. |

Task 03 coverage highlights:

- Creation: default PIC, server reference format, empty Batch, single/multiple initial Tickets, Customer/Location mismatch/missing, Report/wrong-location initial rejection, duplicate `ticketIds`, payload strictness, idempotent replay and key reuse, concurrent reference allocation (10 unique in parallel), role/PIC guard, dev auth fail-closed.
- Membership and suggestions: add one/multiple, duplicate rejection, later additions to an `IN_PROGRESS` Batch, same-Customer/exact-Location suggestion filtering excluding Report/wrong-location/other-Customer/already-member Tickets, no auto-claim/auto-attach, proceed with only original Ticket, optional batching and independent Ticket claim/start without membership or permission bypass, ineligible/closed/other-Batch rejection, concurrent attach races, detach claimed-unstarted with history, active-execution detach block, reattach after close to a new Batch.
- Lifecycle/guards: full `OPEN → IN_PROGRESS → RETURNING → CLOSED` photo requirements and event order, Ticket status unchanged, invalid transitions/stale version/duplicate start/replay, close blocked by active execution and claimed-unstarted (then allowed after disposition), Pending/Awaiting members through close, Superuser-only cancellation with reason leaving Ticket claims/executions intact, PIC reassignment and close override reason, hard-delete blocks, DB immutability triggers, close-vs-attach race consistency.
- Security/regression: full role/PIC matrix (Manager view-only, non-PIC Technician denied, PIC/Supervisor/Superuser allowed), anonymous denial, malformed envelopes/query params, IDOR/SQL-injection-shaped IDs, nonexistent resource 404, stale canonical state, Ticket lifecycle completion/verification and Superuser cancellation regression while attached to a Batch, `/me` capabilities, independent Batch/Ticket numbering.
- Frontend: validation, list/form/detail rendering states and XSS escaping, role/state-based actions, API client command envelopes including DELETE detach, navigation/styles served.

## 10. Known Limitations and Unresolved Business Decisions

Known limitations:

1. **No production authentication or identity store:** Local dev-header adapter only, fail-closed by default. PIC is a free-text user ID and is not checked against a user directory or validated as an eligible role; no Work Location scope filtering exists.
2. **Photo references are interim strings:** `departure_photo_ref` and `return_photo_ref` must be non-empty, but there is no R2 upload, attachment metadata/lifecycle, camera capture, size/type validation or image review. The attachment module is still pending.
3. **No GPS/odometer:** Intentionally excluded by canonical specification.
4. **No offline synchronization:** All Batch operations are online-only command-envelope mutations with receipts and expected versions; no IndexedDB outbox or offline lease.
5. **No Batch metadata edit/reopen or dispatch:** Batch Customer/Location/PIC (except reassign), dates and references are not editable through a separate edit form; closed/cancelled Batches are terminal. No Ticket dispatch/reassign integration.
6. **Batch list pagination is offset-based:** Bounded `limit`/`offset` (unlike the canonical Ticket queue keyset cursor); suits the local implementation and is documented in API behavior.
7. **No Batch cancel-request endpoint:** Only Superuser final cancellation exists; the canonical contract defines no Batch cancellation request flow.
8. **No batch photo/attachment storage or automated schedule:** No Cron Trigger or hosted job; WITA job from Task 02 remains local-only.
9. **Suggestions limit 50:** Suggestions are capped at 50 items; larger sets require narrowing by Batch scope. No search/sort on suggestions.
10. **Local runtime only:** D1 concurrency behavior under real Cloudflare hosted load, R2, hosted quota and backup/restore are not proven. Browser E2E was not run. Project-level HOLD remains.

Unresolved business decisions (documented rather than guessed):

- Whether detaching a claimed-but-unstarted Ticket should release the claim is not defined canonically. Implemented decision: detach only ends Batch membership; the claim remains with its owner, preserving claim/membership separation. Needs owner confirmation if field practice expects release.
- Whether a non-PIC Superuser closing a Batch always needs an override reason was not explicit in the canonical transition table. Implemented conservatively: `reason` is required and audited.
- Whether Batch creation should accept initial Ticket selection in the create command (vs create-then-attach only). Implemented optional `ticketIds[]` on create for atomic "new Batch with selected Tickets" while retaining attach on active Batches.
- Exact canonical request/response field names for Batch APIs were derived from the OpenAPI/functional docs and naming conventions; where the draft did not define a supplementary endpoint (`/suggestions`, `/return`, `/pic`, detach `DELETE` body), paths follow `/api/v1/mobilization-batches` and must be confirmed before API freeze.
- PIC role eligibility for reassignment cannot be enforced until a user directory is approved.

## 11. Files Created and Modified

### Created

- `app/migrations/0003_mobilization_batches.sql`
- `app/src/lib/batch-constants.js`
- `app/src/lib/batch-validation.js`
- `app/src/db/batch-repository.js`
- `app/src/routes/batches.js`
- `app/public/js/batch-validation.js`
- `app/public/js/views/batch-list.js`
- `app/public/js/views/batch-form.js`
- `app/public/js/views/batch-detail.js`
- `app/test/batch-helpers.js`
- `app/test/batch-creation.test.js`
- `app/test/batch-membership.test.js`
- `app/test/batch-lifecycle.test.js`
- `app/test/batch-security.test.js`
- `app/test/batch-frontend.test.js`
- `docs/handover/TASK-03-MOBILIZATION-BATCH-HANDOVER.md`

### Modified

- `app/src/index.js` (Batch routes, `/me` `batchCapabilities`, route ordering before auxiliary routes)
- `app/src/auth/authorization.js` (`getBatchCapabilities`)
- `app/src/lib/commands.js` (`computeBatchCommandHash`, Batch receipt statements)
- `app/src/lib/errors.js` (Batch error codes and D1 constraint mappings)
- `app/test/setup.js` (loads migration `0003`)
- `app/public/index.html` (Batches navigation, header/footer text)
- `app/public/js/app.js` (Batch routes, Batch state/capabilities, nav active state)
- `app/public/js/api.js` (Batch command helper and Batch API methods)
- `app/public/js/views/ticket-detail.js` ("Plan Mobilization Batch" link for actionable Operational Tickets)
- `app/public/styles.css` (Batch badges, suggestion list/rows/actions, small-screen Batch actions)
- `app/README.md` (Task 03 endpoint, migration and test documentation)
- `app/package.json` (description updated to Tasks 01–03)
- `docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md` (local Task 03 evidence appended; HOLD verdict retained)

### Not modified

- Canonical specifications in `docs/` other than this handover and `docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md`.
- `poc/`, `AI-START-HERE.md`, `PRD.md`, Task 01/02 business logic/behavior, existing Git history.
- No Task 04 or unrelated module was implemented.

## 12. Commit SHA and Git Verification

- Baseline verified before Task 03 edits: `git ls-remote origin refs/heads/main` = `9991220a188116ee50b08c8f4fe26604c837328c` (Task 02 handover tip).
- Task 03 implementation commit SHA: `45ec922ddc296ee89341f3a41b3d9d50ad747ce8` (contains the bounded Task 03 implementation and this handover document).
- A direct follow-up commit on `main` replaces the placeholder above with that exact implementation SHA; the final remote `main` tip is reported in the final response and verified with `git ls-remote origin main`.
- No force push, no history rewrite, no new branch and no `Arsip` branch usage. The push is directly to `main` as authorized by the owner. No production deployment occurred.

## 13. Instructions for the Next Development Task

Task 03 is complete for local engineering review; do **not** start Task 04 until the owner confirms. For the next authorized module (for example R2 attachment/photo storage or the next planned PT TPB module):

1. Fetch `origin/main` and verify the commit SHA from this handover and the working tree is clean before editing.
2. Read `docs/handover/TASK-03-MOBILIZATION-BATCH-HANDOVER.md`, the Task 01/02 handovers and the canonical specs for the next module; reconcile conflicts before coding and document unresolved decisions.
3. Reuse existing patterns: flat command envelope + receipts, optimistic versions, `DB.batch()` transactions, `mapDatabaseError`, server-computed `allowedActions`, flat errors, fail-closed auth, synthetic test data and regression tests for Tasks 01–03.
4. Do not alter Task 02 Ticket lifecycle or Task 03 Batch invariants: one physical trip per Customer + exact Work Location; membership never grants claim/execution rights; Batch close/cancel never mutates Ticket status; no hard deletes of operational history.
5. If implementing R2/attachments next, replace the interim photo reference strings with the approved attachment model while preserving existing Batch evidence immutability and canonical event rules; stay local-only and Rp0 unless hosted resources are explicitly approved.
6. Run the full Vitest suite, `npm run build:check`, `npm run db:migrate:local` and `python3 scripts/validate_pttpb_docs.py`; report actual results, do not claim production readiness or an independent audit, and commit/push only the bounded next-task implementation on `main`.
