# PT TPB API Target Contract — Ticket-Centric and Offline Sync v0.1

**Status:** Owner-approved business policy baseline; API implementation remains incomplete and production HOLD.  
**Branch:** `fix/phase-1-timestamp-units`  
**Supersedes:** Ticket Group, Group Claim, and Group-centric offline-sync portions of `docs/api/API-SPECIFICATION.md`.  
**Related:** Architecture Redesign Stage 1 v0.3, DDL Draft v0.1, Work Packet Data Model v0.1, Offline Sync Protocol v0.2, R2 Attachment Protocol v0.1.

## 1. Purpose and authority

This document defines the target API shape for the Ticket-centric operational model. It does not implement endpoints or authorize deployment.

- Cloudflare Worker is the authenticated API boundary and command coordinator.
- D1 is authoritative for users, roles, scope, Ticket state, claims, execution ownership, Mobilization Batches, verification, cancellation, command receipts, and attachment metadata.
- IndexedDB is a bounded local work queue/cache. It is not a peer database or authority for shared state.
- R2 stores attachment bytes. D1 stores attachment metadata and verification state.
- One modular-monolith API serves all modules. No microservices or database-per-module are introduced in this stage.
- Every endpoint revalidates identity, device, role, effective scope, entity state, and expected version server-side.
- All writes are idempotent where retries are possible. Critical multi-row changes are atomic in D1.
- No API may accept client authority for claim ownership, reassignment, verification, cancellation, role changes, or administrative recovery.

## 2. Common request and response contract

Authenticated requests use HTTPS and JSON unless the endpoint explicitly accepts binary attachment content.

Required headers for protected requests:
- `Authorization: Bearer <session-token>`
- `X-Device-Id: <registered-device-id>`
- `X-Request-Id: <UUID>`
- `X-Client-Version: <version>`
- `Idempotency-Key: <command UUID>` for every state-changing request.

Common success metadata:
- `request_id`
- `server_time` (UTC ISO 8601 instant); clients must display it in WITA.
- resulting `entity_version` where applicable.

Common error envelope:
- `error.code`: stable machine-readable code
- `error.message`: safe user-facing message
- optional field errors
- `meta.request_id`

HTTP semantics:
- 400 malformed request
- 401 unauthenticated, expired session, or invalid device session
- 403 role/scope/device authorization denied
- 404 nonexistent or inaccessible entity
- 409 state, version, active-claim, active-execution, or idempotency conflict
- 413 request/attachment too large
- 422 business validation failure
- 429 throttled
- 503 temporarily unavailable or free-tier quota protection

Never return database internals, stack traces, secrets, encryption keys, or private R2 credentials.

## 3. Operational timezone

- The only business timezone is WITA / `Asia/Makassar`.
- Persist timestamps as UTC epoch milliseconds or equivalent unambiguous UTC instants.
- Convert every user-facing date/time and every business calendar calculation explicitly through `Asia/Makassar`.
- Browser/device timezone settings must not change business dates, scheduler boundaries, or displayed times.
- Daily automatic PENDING and recurring Report generation run at 00:00 WITA (16:00 UTC on the preceding date).

## 4. Authentication and device endpoints

| Method and path | Purpose | Access |
|---|---|---|
| POST `/api/v1/auth/login` | Authenticate account and register/validate current device session | Active user |
| POST `/api/v1/auth/refresh` | Rotate session token | Active session/device |
| POST `/api/v1/auth/logout` | Revoke current session; warn if local outbox is not empty | Current user |
| GET `/api/v1/auth/me` | Return current profile, role, effective scopes, and permissions | Authenticated |
| GET `/api/v1/devices/me` | List current user's registered devices and status | Authenticated |
| POST `/api/v1/devices/register` | Register a device under approved account policy | Authenticated |
| POST `/api/v1/devices/{device_id}/revoke` | Revoke a device/session | Superuser; self-revoke where permitted |

Rules:
- Server checks device status on every sync and protected command.
- Device revocation blocks future server requests once the device reconnects. It cannot remotely erase a device that is offline.
- The local encryption key/passphrase is never sent to the API.
- Offline unlock lease duration and device-recovery grace remain policy inputs; do not invent values in code.

## 4. Ticket queue and Ticket commands

| Method and path | Purpose | Access |
|---|---|---|
| GET `/api/v1/tickets` | Read the authorized actionable queue | Authorized user |
| POST `/api/v1/tickets` | Create one Ticket online | Role/scope with create permission |
| GET `/api/v1/tickets/{ticket_id}` | Read Ticket and permitted history | Authorized user |
| POST `/api/v1/tickets/{ticket_id}/claim` | Self-claim, or Supervisor dispatch to a named Technician | Authorized user |
| POST `/api/v1/tickets/{ticket_id}/release` | Release an eligible claim | Current owner or authorized Supervisor/Superuser |
| POST `/api/v1/tickets/{ticket_id}/start` | Acquire execution and start work | Assigned Technician |
| POST `/api/v1/tickets/{ticket_id}/pending` | Pause work with controlled reason | Active executor |
| POST `/api/v1/tickets/{ticket_id}/submit` | Submit work for verification after required evidence/validation | Active executor |
| POST `/api/v1/tickets/{ticket_id}/verify` | Approve to CLOSED or reject to REVISION with reason | Authorized verifier |
| POST `/api/v1/tickets/{ticket_id}/resume` | Resume PENDING/REVISION after valid claim and execution acquisition | Authorized Technician/Supervisor |
| POST `/api/v1/tickets/{ticket_id}/reassign` | Explicitly reassign with reason and audit | Authorized Supervisor/Superuser |
| POST `/api/v1/tickets/{ticket_id}/cancel` | Cancel Ticket with reason and required release/disposition | Authorized role |
| GET `/api/v1/tickets/{ticket_id}/recommendations` | Return other eligible Tickets after a successful claim or explicit refresh | Authorized claimant |

Ticket create request contract:

- `POST /api/v1/tickets` is online-only and requires the common authentication/device/request headers plus `Idempotency-Key`.
- Request JSON fields: `ticketTypeCode`, `customerId`, `workLocationId`, `vehicleId`, `priority`, `summary`, and `verifierUserId`.
- `ticketTypeCode` must be one of `INSTALLATION`, `MAINTENANCE_PM`, `MAINTENANCE_UNPLANNED`, `DISMANTLE`, `DOWNLOAD_LOG_DATA`, or `REPORT`.
- The five operational types require Customer, exact Work Location, and non-empty free-text Vehicle ID. Vehicle ID is not validated against a Vehicle Master.
- `REPORT` requires Customer only. `workLocationId` and `vehicleId` must be null or omitted.
- `priority` must be `LOW`, `NORMAL`, `HIGH`, or `URGENT`. `summary` is required. No SLA `due_at` is assigned automatically.
- `verifierUserId` must identify an active Supervisor. For operational Tickets, the creator and verifier must both have effective scope to the exact Work Location. For Report Tickets, both must have effective scope to at least one active Work Location belonging to the selected Customer; this maps Customer-only Report records to the existing location-based permission model.
- The server generates the opaque Ticket ID and online human reference. The year in the reference is the WITA business year. Client-supplied IDs/references are ignored.
- The create transaction stores the Ticket, active verifier assignment, `TICKET_CREATED` event, and canonical idempotency receipt atomically. Same key + same normalized payload returns the original Ticket; same key + different payload is rejected.
Queue contract:
- No free-text search, Ticket ID search, Vehicle ID search, or status filter in the queue.
- One optional Customer filter only.
- Backend always enforces actionable statuses (`REVISION`, `QUEUED`, `PENDING`) and the actor's authorized Work Location scope.
- No automatic business sorting. Stable keyset pagination is required.
- Page size is 10.
- Recommendation query is explicit, scoped to the same Customer and exact Work Location plus team/priority authorization, and returns at most 20 candidates per request. No polling or page-load recommendation query.

Ticket lifecycle:
- `QUEUED → IN_PROGRESS → PENDING` or `AWAITING_VERIFICATION`.
- `PENDING → IN_PROGRESS` after valid resume.
- `AWAITING_VERIFICATION → CLOSED` on authorized approval.
- Rejected verification becomes `REVISION` with reason/evidence.
- `REVISION → IN_PROGRESS` after authorized re-claim/reassignment.
- `CANCELLED` is terminal except a separately audited administrative correction.
- Worker submission never directly sets `CLOSED`.

Claim and execution:
- Each Ticket has at most one active claim and one active execution owner.
- Supervisor dispatch records actor and assignee separately; it is not impersonation.
- A Technician cannot execute another Technician's claimed Ticket merely because they share a team. Reassignment must be explicit and audited.
- Server rechecks active user, role, Team Membership, Work Location Scope, Ticket status/version, and active claim at commit.

## 5. Mobilization Batch endpoints

A Mobilization Batch is one physical trip, not a work-order group. Ticket claim and Batch membership are separate operations.

| Method and path | Purpose | Access |
|---|---|---|
| POST `/api/v1/mobilization-batches` | Create OPEN batch with Customer, exact Work Location, team, and PIC | Authorized PIC/Supervisor |
| GET `/api/v1/mobilization-batches/{batch_id}` | Read trip, PIC, members, events, and status | Authorized user |
| POST `/api/v1/mobilization-batches/{batch_id}/tickets` | Attach a compatible claimed Ticket | PIC/Supervisor |
| DELETE `/api/v1/mobilization-batches/{batch_id}/tickets/{ticket_id}` | Detach before execution starts with reason | PIC/Supervisor |
| POST `/api/v1/mobilization-batches/{batch_id}/start` | Record actual departure from approved origin | PIC |
| POST `/api/v1/mobilization-batches/{batch_id}/return` | Record return journey start; stop additions | PIC |
| POST `/api/v1/mobilization-batches/{batch_id}/close` | Record arrival at designated return point and close trip | PIC |
| POST `/api/v1/mobilization-batches/{batch_id}/cancel` | Cancel trip with per-Ticket disposition | PIC/Supervisor |
| POST `/api/v1/mobilization-batches/{batch_id}/pic` | Designate/reassign PIC with reason | Supervisor |

Rules:
- States: `OPEN`, `IN_PROGRESS`, `RETURNING`, `CLOSED`, `CANCELLED`.
- Only OPEN/IN_PROGRESS batches accept new Tickets; RETURNING and terminal batches do not.
- One Customer and one exact Work Location by default. Cross-location exceptions require explicit audited authorization.
- PIC coordinates; PIC need not execute every Ticket. Multiple authorized team members may execute separate Tickets.
- Mobilization start is actual departure from approved origin. End is arrival at designated return point.
- Adding a Ticket after start does not create another start event.
- Batch closure does not close, cancel, or verify member Tickets.
- Batch cancellation does not automatically cancel member Tickets; each claimed Ticket requires a disposition.
- No automatic batch expiry.

## 6. Offline work and synchronization endpoints

Offline is limited to previously authorized Ticket work drafts, checklists, structured findings, and attachment capture. Claim, dispatch, reassignment, Batch create/attach/detach/start/return/close, verification, cancellation, and Superuser recovery are online-only.

| Method and path | Purpose | Access |
|---|---|---|
| POST `/api/v1/sync/commands` | Submit a bounded batch of independent offline work commands | Authenticated active user/device |
| GET `/api/v1/sync/commands/{command_id}` | Retrieve the canonical result for one command | Original actor/device or authorized Supervisor |
| GET `/api/v1/sync/changes` | Retrieve bounded incremental changes within current user scope | Authenticated active user/device |
| GET `/api/v1/sync/conflicts` | Read the user's unresolved local/server conflicts | User; Supervisor within scope |
| POST `/api/v1/sync/conflicts/{conflict_id}/reconcile` | Submit a new reconciled command after refreshing server state | Original actor or authorized Supervisor |

Offline command envelope:
- `command_id`: immutable client-generated UUID/idempotency key.
- `ticket_id`, `command_type`, `expected_version`.
- `payload_schema_version`, `payload_sha256`, encrypted payload after local unlock.
- `evidence_ids` and attachment metadata references.
- `client_created_at` for diagnostics only; server time is authoritative.
- `device_id` and actor are taken from authenticated session, not trusted from payload.

Server processing per command:
1. Authenticate account and registered device; check current status and scope.
2. Look up `command_receipts` by actor + device + command ID.
3. Same command ID and same payload hash returns the original stored result without repeating writes/events.
4. Same command ID with a different payload hash returns `IDEMPOTENCY_KEY_REUSED`.
5. Validate Ticket state/version, active claim/executor, role/scope, payload schema, and evidence references.
6. Apply one Ticket command atomically; do not make the whole request all-or-nothing across unrelated Tickets.
7. Persist receipt and meaningful audit/event rows in the same transaction as accepted changes.
8. Return a per-command result and canonical Ticket version/status.

Per-command outcomes:
- `ACCEPTED`: canonical change committed; client may acknowledge that command, but must retain evidence until attachment verification.
- `CONFLICT`: server state has changed; preserve local packet and evidence; exclude from automatic retries. Reconciliation uses a new command ID and refreshed version.
- `REJECTED`: invalid/unauthorized command; do not misclassify as a stale-version conflict. Preserve local evidence until an authorized disposition is recorded.

The sync batch is a transport envelope only. Each Ticket command has an independent outcome. A failure on one Ticket must not roll back accepted work for another Ticket.

Incremental download:
- Return only changed records within the caller's authorized scope.
- Use an opaque server-issued cursor; do not accept arbitrary client-selected sequence offsets.
- Cursor representation, feed partitioning, retention, and index strategy remain open pending D1 Rows Read/Rows Written simulation. Do not implement a global hot sequence counter without benchmark evidence.
- No full database replication to every device. Cache only scoped master data and assigned work needed for offline operation.

## 7. Attachment upload and verification endpoints

| Method and path | Purpose | Access |
|---|---|---|
| POST `/api/v1/tickets/{ticket_id}/attachments` | Create attachment metadata after related command acceptance | Authorized actor |
| PUT `/api/v1/attachments/{attachment_id}/content` | Upload binary bytes through authenticated Worker | Authorized uploader/device |
| POST `/api/v1/attachments/{attachment_id}/verify` | Server read-back and integrity verification | Worker/internal command |
| GET `/api/v1/attachments/{attachment_id}` | Read upload/verification state | Authorized scope |

Rules:
- D1 metadata begins at `LOCAL_PENDING`; R2 stores object bytes.
- Server generates opaque object key. Client cannot choose or overwrite an object key.
- Worker recalculates SHA-256 and enforces byte/media limits before R2 write.
- After R2 put, read object metadata back and reconcile exact attachment ID/hash/size on retry.
- D1 moves to `UPLOADED` only after the R2 write check succeeds.
- Server reads object bytes back and recalculates SHA-256 before setting `VERIFIED`.
- Keep local Blob until server confirms verification and returns canonical metadata.
- R2 and D1 are not one atomic transaction. Retries and orphan reconciliation are required.
- Resumable upload, maximum byte size, allowed media types, malware scanning, and orphan-retention window remain unresolved configuration/security inputs.

## 8. Quota-aware behavior and bounded operations

- No automatic polling for queue, recommendations, or full database sync.
- All list endpoints use bounded keyset pagination.
- No unbounded `COUNT(*)` on operational queues.
- No search query on Ticket queue.
- Sync commands are independently committed and bounded; request batch size must be selected by local workload simulation before implementation.
- Upload is deferred/retried safely under quota pressure; never delete local evidence or accepted server data to save quota.
- On quota pressure, prioritize authentication, existing Ticket reads, safe sync acknowledgement, and integrity operations. Defer noncritical reports and new uploads where needed.
- No paid fallback, auto-upgrade, or paid overage.

Whole-system internal D1 ceiling remains 3.5M Rows Read/day and 70K Rows Written/day, including all modules, indexes, audit, receipts, sync, and attachment metadata. Hosted D1 remains blocked until local full-system simulations meet the reserve threshold.

## 9. Remaining technical/API implementation gaps

1. Maximum `/sync/commands` batch size and per-command payload size.
2. Incremental change-feed cursor design and retention.
3. Actual Worker endpoints for Ticket create/claim/start/submit/verify and Mobilization Batch lifecycle.
4. Daily automatic PENDING cron integration and late-sync conflict handling.
5. Authenticated Report schedule CRUD and manual Report Ticket lifecycle APIs; Report schema and local generation service exist but are not yet exposed through the Worker.
6. Google Drive OAuth/service authorization, backup export/encryption, key custody, and verified restore.
7. Guarded 30-day receipt response compaction; append-only event retention remains separate.
8. Maximum attachment bytes/media types and R2 orphan cleanup/retention/deletion authority.
9. Firebase production integration, browser-to-Worker sync transport, and physical Android validation.

## 10. Migration and compatibility warning

The previous `docs/api/API-SPECIFICATION.md` describes a legacy Ticket Group/Group Claim model. Its Group-centric Ticket endpoints, Group Claim/Release, Group cancellation semantics, and offline lock-confirmation rules conflict with this target architecture and must not be implemented for the redesigned system.

The Master Data and account concepts may be reused only after review against the current ERD, DDL, and Permission Matrix. This target contract is a draft and does not authorize migration, production endpoints, hosted D1/R2 tests, or deployment.

**Gate: HOLD.** Implement local protocol models and full workload simulations first. Do not merge PR #1 or touch KKH.


### Ticket type-specific creation fields — owner clarification 2026-12-24

Operational Ticket types are `INSTALLATION`, `MAINTENANCE_PM`, `MAINTENANCE_UNPLANNED`, `DISMANTLE`, and `DOWNLOAD_LOG_DATA`. Each requires `customer_id`, `work_location_id`, and non-empty free-text `vehicle_id`; `vehicle_id` is not validated against a vehicle master in the initial MVP. `REPORT` requires `customer_id` only; `work_location_id` and `vehicle_id` must be null. Any other Ticket Type is rejected in the MVP. Report schedule create/update commands must carry an active `customer_id`; generated Report Tickets inherit it.
