# Task 05 — Evidence, Photo Workflow & Offline Synchronization Handover

**Implementation commit SHA:** `7fa5fd5f7b91dc32bcc7527c8fa9f1945860e082`
**Branch:** `main` | **Repository:** `https://github.com/denif94/main-sistem-tpb-ops-bkj`
**Status:** Local implementation complete and locally tested. No production deployment. Independent project-wide audit NOT performed. Technical verdict remains **HOLD**.

---

## 1. Implemented features

- Six ordered operational/report work stages: `PREPARE`, `ARRIVE_CHECK`, `BASELINE`, `EXECUTE`, `TEST`, `HANDOVER`.
- Structured stage checklist, outcome code, optional bounded note, verified evidence references and optional device identity change evidence (SN/IMEI/GSM old/new values + separate old/new evidence photos).
- Private R2 evidence upload flow: scoped idempotent upload intent → raw upload → server-side size/SHA-256/JPEG/PDF validation → R2 write + read-back → confirm with read-back hash → `VERIFIED`.
- Scoped private download endpoint with no public URLs, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`; no hard delete.
- Completion now requires all six stage records for the active execution with verified evidence each; Report Tickets require a verified `FINAL_DOCUMENT` PDF at `HANDOVER` and a `.pdf` final output reference/attachment.
- Offline sync endpoint accepting 1–10 commands per request with only `COMPLETE_WORK_STAGE`, `SUBMIT_PENDING`, `SUBMIT_COMPLETION`; all online-only actions (including create, claim, start, release, verification, cancel) are rejected with `OFFLINE_OPERATION_FORBIDDEN`.
- Per-command outcomes `ACCEPTED`, `CONFLICT`, `REJECTED`, `FAILED`; conflicts preserve local payload and expose canonical server state; permanent failures are not auto-retried.
- Browser IndexedDB local queue (`pttpb-offline-v1`) with owner isolation, stores `operations`, `evidence` (Blob files) and ticket snapshot cache (`tickets`); localStorage is not used for evidence files.
- Local sync engine: local evidence integrity verification (missing/corrupted detection), sequential dependency per Ticket, evidence upload before command, max 10 commands per request, stable operation/command IDs, backoff retry, manual retry, interrupted-sync recovery, conflict requeue with fresh version preserving local evidence.
- Frontend Ticket Detail evidence/work-stage UI (online upload/complete and “Save Offline (Sync Later)”, local queue status, preview of local/server evidence, offline cached Ticket snapshot) and `#/sync` queue page with separate locally-saved / uploaded-verified / workflow-accepted indicators, retry and conflict resolution.
- Three distinct evidence/acceptance states: `LOCAL_ONLY` (saved locally), `UPLOADED_VERIFIED` (server verified upload, workflow not yet accepted), and `commandAccepted` (workflow accepted by server).

## 2. Evidence requirements by ticket type and workflow stage

Canonical six stages apply to all Ticket types and Report Tickets. Each stage requires at least one verified evidence attachment associated with the correct Ticket, stage and allowed category, and a confirmed structured checklist.

| Ticket type | PREPARE | ARRIVE_CHECK | BASELINE | EXECUTE | TEST | HANDOVER |
|---|---|---|---|---|---|---|
| INSTALLATION | Preparation/context and permit/readiness | Vehicle and cabin context | Device label and existing SN/IMEI/Unit ID/GSM | Mounting, wiring, installed position; old/new identity evidence if SN/IMEI/GSM changes | GPS/dashcam function, configuration and connection | Final installed condition and handover |
| MAINTENANCE_PM | PM scope, tools/spares readiness | Vehicle/device context | Before condition and current device identity | Checklist maintenance actions and selected repair/parts; identity evidence if replaced | Functional test and checklist result | Final condition, maintenance date and handover |
| MAINTENANCE_UNPLANNED | Fault report, tools/spares readiness | Vehicle/fault context | Fault/diagnostic condition and device identity | Selected repair outcome and parts; identity evidence for replacement | Functional test proving repair outcome | Final condition, repair summary and handover |
| DISMANTLE | Dismantle authorization/readiness | Vehicle/device context | Active device identity and before condition | Safe removal and device/part identity evidence | Confirm device removed and system state | Removed device, vehicle after-condition, linked Dismantle reference |
| DOWNLOAD_LOG_DATA | Request, log period, tools/access readiness | Vehicle/device context | Device identity and requested log period | Download action | Validate file/output completeness | Attach output file/reference and handover |
| REPORT | Request scope, Customer and period | Source records/data collection | Source inventory and analysis basis | Draft/compile report | Internal quality check and reconciliation | Final PDF (`FINAL_DOCUMENT`, PDF) and handover/report documentation |

- Media policy: Operational Ticket stages accept JPEG photos only (max 960×960 px, max 1 MB). Report Tickets accept JPEG photos and PDF documents (max 5 MB PDF); `FINAL_DOCUMENT` must be PDF.
- Per-Ticket limits: maximum 20 photos and 5 PDFs (active states `UPLOAD_AUTHORIZED`, `UPLOADED`, `VERIFIED`).
- Categories are predefined per stage; `OTHER` is allowed only where listed and requires an explanation of 1–300 characters. Arbitrary free-text evidence replacement is not offered.
- Identity changes: only in `EXECUTE`; each change needs field `SN`/`IMEI`/`GSM`, old/new values and distinct evidence attachments categorized `IDENTITY_OLD` and `IDENTITY_NEW`. Historical stage records are append-only and prior values remain visible after closure.

## 3. Local storage architecture

- File: `app/public/js/offline-store.js`; IndexedDB database `pttpb-offline-v1` (version 1).
- Object stores:
  - `operations` (`keyPath: operationId`): owner, ticket, command type, expected version, payload with local evidence IDs, expected/actual state, attempts, next retry, last error, conflict canonical state, server result.
  - `evidence` (`keyPath: localEvidenceId`): owner, operation, ticket, stage/category/media metadata, captured time, SHA-256, file `Blob`, upload state, server attachment ID, command-accepted flag. Photos are stored as Blobs, not localStorage.
  - `tickets` (`keyPath: cacheKey = ownerUserId:ticketId`): last server-confirmed Ticket snapshot for read-only offline viewing of already claimed/assigned Tickets.
- Operations and evidence are written in one read-write transaction so quota/transaction failure rolls back; `QuotaExceededError` maps to `OFFLINE_STORAGE_QUOTA_EXCEEDED` with guidance to free device space and a statement that unsynced evidence is not deleted.
- Evidence integrity: `verifyLocalEvidenceFile` detects missing Blob (`OFFLINE_EVIDENCE_MISSING`) and SHA-256 mismatch (`OFFLINE_EVIDENCE_CORRUPTED`); these move the operation to `REQUIRES_REVIEW` with recovery instructions instead of silently uploading or deleting.
- Local records are isolated by `ownerUserId`; another account on the same browser does not see them.
- Local operation timestamps are made monotonic within the runtime so queued order is deterministic even when two operations occur in the same millisecond.

## 4. Synchronization architecture

- Files: `app/public/js/sync-engine.js` (client orchestrator), `app/src/routes/sync.js` (server endpoints), `app/public/js/views/sync.js` and `evidence-panel.js` (UI).
- Client flow: detect connectivity → select due `WAITING_TO_SYNC` or retryable `FAILED` operations → enforce per-Ticket order → verify local file → upload evidence (intent, content, confirm; skip already `UPLOADED_VERIFIED` evidence) → resolve local evidence IDs to server attachment IDs in payload → submit up to 10 commands via `POST /api/v1/sync/commands` → mark `SYNCED` only on per-command `ACCEPTED` (or verified idempotent replay) → keep failed/conflict operations and evidence.
- States: `WAITING_TO_SYNC` (“Waiting to Sync”), `SYNCING` (“Syncing”), `SYNCED` (“Synced”), `FAILED` (“Failed”), `REQUIRES_REVIEW` (“Requires Review”). A `SYNCING` record left by a crash/tab close is recovered on next run as a retryable interrupted failure using the same `operationId`.
- Background scheduler in `app/public/js/app.js` runs every 15 seconds while authenticated and online, on `online` events and after login; `#/sync` and Ticket Detail offer manual “Sync Now”. Dispatched `pttpb:sync-updated` events refresh the UI.
- Ticket Detail offline mode falls back to the last cached Ticket snapshot and shows an offline banner; unsynced operations are never shown as server-completed.

## 5. Idempotency and retry behavior

- Every offline operation generates a UUID `commandId` before queuing; retries and lost-response replays reuse it. Local evidence uses a stable `localEvidenceId` sent as `clientAttachmentId`, so upload intents replay idempotently.
- Server upload intent replay by `(uploaded_by, client_attachment_id)` returns the existing attachment or `409 IDEMPOTENCY_KEY_REUSED` if metadata differs. Content PUT is idempotent for identical bytes; conflicting content is rejected (`OBJECT_KEY_CONFLICT` or integrity failure). Confirm is idempotent for `VERIFIED` rows.
- Server sync commands use existing Task 02 receipt storage (`command_receipts`) and `computeCommandHash`; replaying the same `commandId` with the same actor/payload returns the stored receipt without new events, stages or attachment records. Reusing the same `commandId` with different payload/hash is a conflict.
- Temporary network failure during evidence upload or command submit marks `FAILED` with `retryable: true`; backoff is `5s * 2^attempts` capped at 5 minutes, with manual retry resetting next retry. Evidence already verified server-side is not re-uploaded on retry.
- Partial upload recovery: if content PUT succeeds but confirm fails, local evidence remains unaccepted; retry replays the same intent/content/confirm until verified.
- Permanent validation failures (`REJECTED`, `retryable: false`) and authorization failures (401/403) move to `REQUIRES_REVIEW` and are not retried automatically. Missing/corrupted local files also move to review.

## 6. Conflict handling

- Server maps stale version, idempotency reuse, invalid state transition and non-actionable Ticket errors to per-command `CONFLICT` with `preserveLocalPayload: true` and `canonical: {entityId, version, status}` where available.
- Client stores conflict state on the operation (`REQUIRES_REVIEW`) and keeps all local evidence. Automatic sync never overwrites newer server data.
- Resolution path in UI:
  - For `STALE_VERSION` (and `TICKET_NOT_ACTIONABLE` from UI path) while Ticket is still `IN_PROGRESS`: “Requeue with Fresh Version” reads the current server Ticket, creates a new operation with a new `commandId` and fresh `expectedVersion`, reuses the same local evidence, records `supersedesOperationId`, and leaves the old conflicted operation/evidence intact for traceability.
  - If the Ticket changed lifecycle state (e.g. midnight `PENDING`, `AWAITING_VERIFICATION`, `REVISION`, `CLOSED`), the UI reports the canonical state and keeps the local evidence; no automatic overwrite occurs. After resuming work (claim/start) the evidence remains server-verified and can be used in a fresh stage attempt.
- Permanent `REJECTED` operations remain in review with the reason; local files are retained and can be previewed; user must recreate/fix per policy (no silent deletion).

## 7. Database changes and migrations

- New migration: `app/migrations/0005_evidence_work_stages_offline_sync.sql` (15 statements; applied successfully to local D1 via `npm run db:migrate:local`).
- `attachments` table: attachment ID, client attachment ID, entity type/id, ticket/customer/location references, stage, category, optional `other_description`, media type, byte size, SHA-256, upload state (`UPLOAD_AUTHORIZED` → `UPLOADED` → `VERIFIED`, plus failure states `UPLOAD_REJECTED`/`INTEGRITY_FAILED`), object key, upload token hash/expiry, uploader/capturer, capture/upload/verification timestamps, dimensions, failure reason, timestamps. Indexes/unique constraints include active duplicate prevention on `(ticket_id, sha256)` and idempotent `(uploaded_by, client_attachment_id)` where applicable. Triggers protect identity/object fields from replacement and block hard delete.
- `ticket_work_stages` table: append-only per execution with unique `(execution_id, stage_code)`, sequence, outcome code, checklist JSON, identity changes JSON, evidence IDs JSON, bounded note, completion actor/time/version/command ID. Triggers block update/delete.
- No changes to Task 01–04 tables except additive migration support; existing Ticket lifecycle statuses/events/receipts remain unchanged. `WORK_STAGE_COMPLETED` events and `TICKET_WORK_STAGE_COMPLETED` audit records are appended for each stage.
- Local R2 binding added to `app/wrangler.jsonc`: `ATTACHMENTS` → `pttpb-oms-local-attachments` (local-only; no hosted bucket created).
- `app/test/setup.js` loads migration 0005 for tests.

## 8. R2 integration and security

- R2 bucket binding `ATTACHMENTS`; server generates attachment IDs and object keys (`evidence/{ticketId}/{stage}/{attachmentId}`). Client never supplies object keys or permanent URLs.
- Upload intent and confirm require the authenticated actor or a short-lived hashed upload token (15-minute TTL) scoped to the uploader; uploads require the active execution owner and active claim owner, role eligibility, Ticket `IN_PROGRESS`, and Ticket location scope.
- Content PUT validates declared byte size, SHA-256, JPEG structure/SOI/SOF/EOI and max 960×960 px for JPEG, PDF header/EOF and 5 MB max for PDF, rejects operational PDFs and non-JPEG operational evidence, enforces per-Ticket photo/PDF limits and duplicate SHA-256 prevention, writes to R2 with metadata, and reads back for hash/metadata verification before marking `UPLOADED`.
- Confirm re-reads R2, recalculates SHA-256 and marks `VERIFIED` only on match; mismatch moves to `INTEGRITY_FAILED`.
- Download metadata/content requires authentication and Ticket location scope; incomplete attachments are hidden from other users; verified bytes are streamed from R2 with private/no-store headers. No public R2 URL is issued. DELETE returns 405; database triggers forbid deletion/replacement.
- Evidence remains in R2/D1 after Ticket closure; audit events record intent, upload, verification and integrity failures.
- Hosted R2 lifecycle/retention/orphan-cleanup automation is NOT implemented or tested.

## 9. API endpoints and behavior

| Endpoint | Behavior |
|---|---|
| `POST /api/v1/attachments/upload-intents` | Create/replay scoped upload intent; validates metadata, stage/category policy, media limits, duplicate content, active owner/claim/scope; returns attachment data, upload URL path and scoped token. |
| `PUT /api/v1/attachments/:attachmentId/content` | Raw bytes upload via session or `X-Upload-Token`; validates size/SHA/format; R2 put + read-back; idempotent for identical verified bytes; conflicts on different bytes. |
| `POST /api/v1/attachments/:attachmentId/confirm` | R2 read-back hash verification; transitions `UPLOADED` → `VERIFIED`; idempotent; 409 when not uploaded or integrity fails. |
| `GET /api/v1/attachments/:attachmentId` | Scope-checked metadata (content URL is a relative API path, never public). |
| `GET /api/v1/attachments/:attachmentId/content` | Scope-checked private bytes with private/no-store and security headers. |
| `DELETE /api/v1/attachments/:attachmentId` | 405 `ATTACHMENT_HARD_DELETE_FORBIDDEN`. |
| `POST /api/v1/tickets/:ticketId/work-stages` | Canonical command envelope (`expectedVersion` required); validates next ordered stage, checklist, verified same-Ticket/stage/category evidence, Report final PDF, identity old/new evidence; increments version, appends event/audit/receipt. |
| `POST /api/v1/sync/commands` | Body `{commands:[{commandId,schemaVersion:1,ticketId,commandType,expectedVersion,payload}]}`, 1–10 items. Only the three offline-eligible types; online-only types return `REJECTED`/`OFFLINE_OPERATION_FORBIDDEN`. Per-command results include `outcome`, `httpStatus`, `errorCode`, `message`, `retryable`, `preserveLocalPayload`, `canonical` when available. |
| `GET /api/v1/sync/changes?cursor=...` | Bounded (50) location-scoped Ticket change feed ordered by `updated_at, ticket_id` with opaque cursor; rejects unknown/duplicate query params and invalid cursor. |

- Completion endpoint payload now accepts `evidenceRefs`, `attachmentIds`, `finalOutputRef`, `finalOutputAttachmentId`, `note`; empty `evidenceRefs` derives refs from verified stage attachments. Report completion rejects missing final PDF attachment/reference.
- Ticket detail now returns `workStages`, `currentExecutionStages`, `nextStageCode`, `stageRequirements`, `attachments` (verified, plus uploader’s incomplete ones), `viewerIsExecutionOwner`, `canManageStages`. Existing `allowedActions` stay compatible.

## 10. Midnight WITA transition behavior

- Existing Task 02 server-side job `runWitaBoundaryPending` in `src/jobs/wita-boundary.js` is preserved and exported through the Worker `scheduled` entry; it uses `Asia/Makassar` business date, transitions unfinished claimed/started Tickets to `PENDING` with reason `AUTO_PENDING_DAY_BOUNDARY`, releases claims, ends executions, records lifecycle event/audit/receipt, and is idempotent per business date.
- No Cron Trigger was added or deployed; production still needs the documented `0 16 * * *` (00:00 WITA) schedule.
- Task 05 sync after midnight is tested: an offline stage sync submitted with a pre-midnight version returns `CONFLICT` (`STALE_VERSION`) with canonical `PENDING`; even with the fresh version, stage progress is rejected with `INVALID_STATE_TRANSITION`; local evidence remains verified and retrievable. After the Ticket is reclaimed and restarted, the same verified evidence can be used to complete the stage successfully. No unsynced local evidence is discarded by the boundary job.

## 11. Tests executed and actual results

All commands were run locally on the implementation commit (before handover doc commit) with local D1/R2 emulation; no production resources or remote services were used.

| Check | Command | Result |
|---|---|---|
| Full Vitest suite | `cd app && npx vitest run` | **PASS — 22 test files, 144/144 tests** (Task 01–04 regression 119/119 + Task 05 25/25) |
| Task 05 evidence tests | `app/test/evidence.test.js` | PASS — 7/7: valid upload/verify/private download/idempotent intent/duplicate prevention/405 delete; unsupported/oversized/corrupt/tampered rejection; session upload authorization and out-of-scope 404/unauth 401; scoped upload token flow; 20-photo/5-PDF limits; OTHER/structured checklist/stage order/old-new SN-IMEI evidence; six-stage enforcement, Report final PDF/final output, post-closure evidence history. |
| Task 05 sync/business tests | `app/test/sync-offline.test.js` | PASS — 5/5: online-only create/claim/start/release/verify/cancel rejection and max-10 limit; idempotent stage sync and lost-ack replay without duplicates; stale conflict canonical data/permanent validation/auth rejection; Pending + Completion through sync; midnight WITA transition + post-midnight sync conflict + PENDING lifecycle resumption. |
| Task 05 IndexedDB storage tests | `app/test/offline-storage.test.js` | PASS — 3/3: queue/photo persistence after close/reopen (refresh/restart), owner isolation, quota rollback/guidance, missing/corrupted local file detection, upload verification vs command acceptance flags. |
| Task 05 sync engine tests | `app/test/sync-engine.test.js` | PASS — 10/10: successful upload+accept ordering and IDs; network failure/backoff retry; lost response replay/idempotency; partial upload recovery; permanent validation/auth review and no infinite retry; stale conflict preservation + fresh-version requeue; missing file review + dependency blocking; max 10 per request; interrupted sync recovery + queued Pending/Completion; online-only rejection handling. |
| Build dry-run | `cd app && npm run build:check` | PASS — 401.68 KiB / gzip 72.40 KiB, 30 assets; bindings `DB`, `ATTACHMENTS`, `ASSETS`; no deploy. |
| Local migration | `cd app && npm run db:migrate:local` | PASS — `0005_evidence_work_stages_offline_sync.sql` applied locally (15 commands). |
| Docs validator | `python3 scripts/validate_pttpb_docs.py` | PASS — 10 required documents and invariant checks. |
| Browser/Playwright E2E, physical Android camera, hosted D1/R2/Cron, independent audit | — | **NOT RUN**. UI was not opened in a browser during this task; functional checks were build + Vitest + API/storage tests only. |

## 12. Known limitations and unresolved decisions

- No browser click-through/E2E, so the new Ticket Detail evidence panel and `#/sync` UI are verified by build and unit-level frontend tests only, not by visual/interaction testing.
- Local offline data (IndexedDB) is NOT encrypted at rest; no device registration, revocation, or 24-hour offline lease/expiry is implemented. Canonical offline security requirements for those remain open.
- No hosted R2 bucket was created or activated; local R2 binding is emulated by Wrangler. Production R2 lifecycle, retention, orphan cleanup, quota/reserve behavior and backup/restore remain unverified.
- No Cloudflare Cron Trigger is deployed; midnight job is tested by direct invocation and Worker `scheduled` export only.
- Batch photos remain Task 03 interim reference strings; attachment entity currently supports `TICKET` only. Migrating batch photos to R2 attachments is not implemented.
- Offline viewing relies on last cached server Ticket snapshot; evidence file for cached server attachments requires online download (only local unsynced evidence is previewable offline).
- Multi-tab concurrent sync is not coordinated with a cross-tab lock; same operation ID/idempotent receipts prevent duplicate server effects, but two tabs may both attempt sync.
- Existing Task 02 completion behavior is now stricter: all six stages with verified evidence are mandatory. Legacy `evidenceRefs` still accepted and regression helper now completes stages through real APIs; this is a deliberate Task 05 canonical change documented here for approval.
- Unresolved business/operational decisions: final approved production retention period for evidence; production R2 bucket naming/region/lifecycle; offline encryption/key management and device registration policy; whether Batch photos must migrate to the attachment model; production scheduling activation; approval of stricter completion gate for historical/test flows.
- No independent project-wide audit has been performed. Normal engineering checks and Task 05-focused security/regression tests were run only.

## 13. Files changed

Added (implementation commit `7fa5fd5f7b91dc32bcc7527c8fa9f1945860e082`):
- `app/migrations/0005_evidence_work_stages_offline_sync.sql`
- `app/src/lib/evidence-constants.js`, `app/src/lib/evidence-validation.js`
- `app/src/db/attachment-repository.js`, `app/src/db/evidence-repository.js`
- `app/src/routes/attachments.js`, `app/src/routes/sync.js`
- `app/public/js/offline-store.js`, `app/public/js/sync-engine.js`
- `app/public/js/views/evidence-panel.js`, `app/public/js/views/sync.js`
- `app/test/evidence.test.js`, `app/test/offline-storage.test.js`, `app/test/sync-engine.test.js`, `app/test/sync-offline.test.js`

Modified:
- `app/wrangler.jsonc` (local R2 binding `ATTACHMENTS`)
- `app/src/index.js` (route wiring)
- `app/src/routes/tickets.js` (work-stage route, completion payload keys)
- `app/src/db/ticket-repository.js` (completion stage enforcement/final output/derived refs; detail stage/evidence fields)
- `app/src/lib/errors.js` (attachment/evidence/stage/sync error codes and mappings)
- `app/src/lib/ticket-validation.js` (completion payload fields)
- `app/test/setup.js` (load migration 0005)
- `app/test/ticket-helpers.js` (synthetic JPEG/PDF, evidence upload, stage auto-completion, raw request helper)
- `app/test/batch-membership.test.js` (use helper completion for full lifecycle)
- `app/public/index.html`, `app/public/js/app.js`, `app/public/js/api.js`, `app/public/js/views/ticket-detail.js`
- `app/package.json`, `app/package-lock.json` (devDependency `fake-indexeddb@6.2.2`)
- `app/README.md`

Documentation commit (this file and test evidence register) is recorded separately after implementation commit.

## 14. Commit SHA

- Task 05 implementation commit: `7fa5fd5f7b91dc32bcc7527c8fa9f1945860e082`
- Preceding Task 04 baseline on `main`: `58871eb09272c944b73c48b460dfe662228dcee8`
- Handover/register documentation commit: recorded in Git history immediately after the implementation commit (see `git log --oneline -- docs/handover/TASK-05-EVIDENCE-OFFLINE-SYNC-HANDOVER.md`).
- Remote `main` final SHA verified after push via `git ls-remote origin refs/heads/main`.

## 15. Instructions for the next development task

- Do NOT start Task 06 in this task. Before the next module: obtain owner/stakeholder decisions on the unresolved items in section 12 (evidence retention/R2 production setup, offline encryption/device registration/lease, Batch photo migration, cron activation, approval of the six-stage completion gate).
- Preserve Task 05 security invariants: private R2 only, server-controlled object keys/short-lived upload authorization, scope-checked reads, SHA-256 verification before `VERIFIED`, idempotent command receipts, offline allowlist of only stage/pending/completion, max 10 sync commands, no hard deletes, append-only stage history and retained evidence after closure.
- When implementing production scheduling, add the `0 16 * * *` WITA Cron Trigger only after approval and verify `runWitaBoundaryPending` idempotency in the hosted environment; do not use UTC midnight.
- Production R2 setup must include private bucket policy, lifecycle/retention per approved policy, orphan cleanup and backup/restore proof; do not create/activate production resources without approval.
- Use synthetic data only for further tests; do not modify KKH or unrelated modules; keep the independent project-wide audit deferred and the HOLD verdict until it is performed and owner approval is obtained.
