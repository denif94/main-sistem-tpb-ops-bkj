# PT TPB Implementation Audit Tracker

**Date:** 2026-12-24  
**Repository:** denif94/main-sistem-tpb-ops-bkj  
**Audit branch:** fix/phase-1-timestamp-units  
**Status:** Technical audit findings consolidated; production gate remains HOLD.

## Scope and safety boundary

This audit reviews the Ticket-centric Stage 1 architecture, POC-01 Worker/configuration, DDL and local prototypes. Changes are isolated to the audit branch. The main branch, production resources, KKH, employee data, and live company operations were not changed. No deployment, hosted load test, database migration, paid service, or PR merge was performed.

A local Workers D1-compatible pass is not hosted Cloudflare D1 evidence. A local R2 emulator pass is not hosted R2 evidence.

## Seven audit groups

### 1. Wrangler configuration and deployment targeting

**Result: Mitigated; no deployment performed.**

- The historical Group-centric config originally occupied Wrangler's default filename and pointed to src/index.js. That created a real risk that a generic deploy command could target the wrong Worker.
- The config is now named wrangler.legacy-group.jsonc and explicitly labelled Group-centric. The ambiguous default wrangler.jsonc was removed, so a generic deploy command from this folder no longer silently selects the legacy Worker.
- The legacy Vitest suite, legacy hosted workflow, generated local config, .gitignore, and deployment script now refer to the explicit legacy filename. The deployment script is named deploy:legacy-group-test-worker.
- Ticket-centric sync tests use wrangler.sync-test.jsonc and src/architecture-sync-worker.js.
- The architecture hosted-smoke workflow uses the Ticket-centric config, not the legacy default.
- The hosted-smoke cleanup step previously deleted a hardcoded list of old database names and only ran after a Worker URL existed. It now records the current run's unique D1 name immediately, attempts to disable test-only sync/diagnostic routes after any deployment attempt (even if URL extraction fails), and deletes the current run's isolated D1 database on every exit path.

**Remaining check:** do not execute a hosted deployment merely to test the config. Any future deployment requires a separate explicit approval and a reviewed isolated environment.

### 2. Work Packet schema and execution integrity

**Result: Isolated DDL experiment hardened and locally tested; production implementation remains blocked.**

- The Work Packet snapshot model and separate attachment-link table remain isolated from the base DDL.
- Activated template schema/version identity is immutable; activated templates cannot be deleted; retired templates are immutable.
- Packet creation must begin in DRAFT, reference an ACTIVE matching template, and belong to the active Execution owner on an IN_PROGRESS Ticket.
- SHA-256 fields require 64-character lowercase hexadecimal form. The Worker must still calculate and compare the actual hashes.
- The Work Packet test suite passes 8/8 in the latest validated CI run.
- Measured local D1-compatible cost for one minimal packet and one evidence item is 6 Rows Read / 15 Rows Written: packet insert 3/5, attachment metadata 1/6, attachment link 2/4.

**Remaining gates:** approved Ticket Type catalogue, GPS/Dashcam/AC/CCTV SOP mapping, checklist templates, required photo categories/counts, controlled repair/parts codes, free-text rules, and a Worker command endpoint with server-side payload/template validation. The Work Packet extension is not part of the base DDL and must not be treated as a production schema.

### 3. Attachment and R2 integrity

**Result: Local protocol helper tested; end-to-end service not implemented.**

- Local R2 emulator tests cover accepted-command gating, server-side SHA-256, object metadata read-back, retry reconciliation, object-key collision, and read-back integrity.
- Work Packet attachment links now reject an UPDATE that attempts to move a link onto a submitted packet.
- The R2 helper is not connected to an authenticated Worker route or the Work Packet command.

**Remaining gates:** authenticated Worker upload/verify endpoints, maximum byte size, allowed media types, concurrent upload race behavior, resumable upload, orphan detection/retention/deletion authority, and hosted R2 quota/latency. Local R2 tests do not prove any hosted R2 behavior.

### 4. Command receipt and event retention

**Owner policy approved; guarded compaction logic implemented, external backup incomplete.**

- Full canonical response detail: 30 days.
- Permanent compact tombstone preserves actor, device, command ID/type, payload hash, outcome, and entity identity/version.
- DDL includes `response_compacted_at` and `backup_runs` with restore-verification metadata.
- `compactExpiredCommandReceipts` is tested and refuses to compact unless a recent Google Drive backup is marked RESTORE_VERIFIED.
- The compaction function is not scheduled or enabled. No receipt has been compacted by this implementation.
- Append-only Ticket, Batch, device, and security events are not covered by the 30-day receipt rule.

**Remaining technical gates:** actual D1 export, encrypted Google Drive upload, OAuth/service configuration, key custody, versioning, integrity verification, restore automation, backup failure alerts, and only then scheduled compaction.

### 5. Ticket and Batch human-reference allocation

**Owner policy approved; Ticket creation slice implemented and locally tested; Batch creation API remains incomplete.**

- Separate sequential streams: `TPB-TKT-YYYY-NNNNNN` and `TPB-MOB-YYYY-NNNNNN`.
- References are generated and saved by the online server only; offline allocation is prohibited.
- Internal opaque IDs remain canonical.
- The DDL includes year-scoped sequence storage. The Ticket Create service now consumes the online allocator and derives the reference year from WITA business date.
- `POST /api/v1/tickets` is routed through the authenticated Worker behind the disabled-by-default `TICKET_CREATE_API_ENABLED` flag.
- Ticket creation validates the controlled type catalogue, active Customer, operational Customer/Work Location/free-text Vehicle ID rules, priority, creator scope, and active Supervisor verifier.
- New `ticket_verifier_assignments` table stores the active verifier and append-only assignment history. Ticket, verifier assignment, `TICKET_CREATED` event, and idempotency receipt are written in one D1 batch.
- Idempotency tests confirm same key/same normalized payload replays the canonical Ticket and same key/different payload is rejected.
- Local CI run #460 passed: 14 DDL test files / 95 tests, including four Ticket-create API tests; 49 Work Packet tests, 9 browser-local tests, 28 offline tests, and 10 real Chromium checks also passed. Evidence: https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51507404516
- Sequence gaps after failed allocations are allowed; numbers must never be reused.

**Remaining gates:** implement authenticated Ticket detail/queue, claim, start, pending, submit, verify, revision, cancel, and release commands; add concurrent Ticket-create idempotency tests; implement Mobilization Batch creation and connect its reference allocator; integrate the frontend. Local D1-compatible tests are not hosted D1 or production evidence.

### 6. Offline, identity, and application security

**Result: Prototype reviewed; production security gates remain open.**

Implemented/tested locally:
- AES-GCM 256-bit encryption with fresh 96-bit IV and 128-bit authentication tag.
- Wrapped local data key using PBKDF2-HMAC-SHA-256 (600,000 iterations).
- User/device/key identity bound through authenticated additional data.
- Encrypted conflict, rejection, and acknowledgement payloads in IndexedDB.
- Device registration/revocation local Worker prototype, one ACTIVE device per user, append-only device events, idempotent receipts, and rollback tests.
- Worker sync/device routes disabled by default unless explicit flags are enabled.

Open risks/gates, not proven deployed exploits:
- Recovery uses a user-held secret; physical Android recovery flow remains untested.
- Offline device revocation cannot immediately lock a disconnected device.
- Device ID is not cryptographic proof-of-possession.
- Authorization lease is 24 hours; expiry must block new offline work but preserve unsynced encrypted work and permit safe sync/revalidation.
- PBKDF2 latency not benchmarked on physical Android.
- CSP, XSS controls, dependency security review, and production token-storage review are not implemented/proven.
- No real Firebase project/JWKS integration test; current token tests use synthetic keys.
- No first-Superuser bootstrap or complete device-management UI.

**Remaining technical gates:** secure recovery-secret enrollment/recovery UI, device replacement/lost-device workflow, real Firebase integration, CSP/XSS/dependency review, and physical Android validation. Do not claim production-grade offline security from local encryption tests alone.

### 7. Whole-system D1/R2/Workers capacity

**Result: Not passed; full daily simulation remains open.**

Known local evidence:
- One synthetic 10-command Ticket lifecycle: 78 Rows Read / 155 Rows Written.
- Ten-Ticket simulation: 665 Rows Read / 970 Rows Written; this is a different bounded scenario and must not be treated as a linear forecast.
- One minimal Work Packet plus one evidence item: 6 Rows Read / 15 Rows Written.
- Queue and recommendation query experiments exist, but they do not represent all daily user interactions or the complete Worker workflow.
- Current Worker sync endpoint supports only SUBMIT_PENDING; actual browser-to-Worker transport and the full set of create/claim/start/submit/verify/Batch commands are not integrated.

Illustrative sensitivity only: if the 78/155 lifecycle and one 6/15 Work Packet/evidence operation were repeated for each of 150 Tickets/day, the arithmetic is about 12,600 Rows Read and 25,500 Rows Written/day before queue views, recommendations, auth/device activity, other modules, and unmeasured paths. Applying the same per-Ticket cost to 640–2,250 Tickets/day gives about 53,760–189,000 Rows Read and 108,800–382,500 Rows Written/day. This is not a forecast or a passed simulation; it shows that future volume could exceed the 70,000 internal Rows Written ceiling and even the 100,000 Free quota if the same write cost persists.

The initial 80–150 Tickets/day and 8–10 concurrent Ticketing users remain separate assumptions. The future 8–15x factor applies to Ticket volume only, not concurrency. KKH/SK24J/P2H daily active-user counts remain unspecified.

**Remaining gate:** build a complete local host-like daily replay with the approved Ticket lifecycle, Reports, Work Packet/evidence, queue/recommendation, Batch, authentication/device, and conservative explicit placeholders for unknown module DAU. Include index writes, receipts, events, retries/conflicts, and both initial and future-volume scenarios. Do not start broad hosted load tests until the local model is within 3.5M Rows Read/day and 70K Rows Written/day with the agreed reserve.

## Latest local CI evidence

GitHub Actions Run #355 on commit 2a0b359 completed successfully:
- DDL syntax/core validator: PASS.
- POC-01 local suite: 43/43.
- Base DDL/command/Worker suite: 69/69.
- Isolated Work Packet schema experiment: 8/8.
- IndexedDB/offline suite: 28/28.
- Real Chromium offline-storage checks: 10/10.
- Total: 148 automated tests plus 10 browser checks.

This run validates the source snapshot at commit 2a0b359, including the explicit legacy Wrangler config filename and removal of the ambiguous default wrangler.jsonc.

## Overall conclusion

The seven audit groups have been reviewed. Some technical gaps were mitigated on the isolated branch; several others are correctly identified as policy inputs or missing integration work and must not be guessed or hidden.

**Production gate: HOLD.** The architecture is not ready for production deployment, DDL migration, employee onboarding, KKH integration, or hosted load testing. Main remains unchanged.


## Additional reconciliation finding — Report Ticket and open policy decisions

The Report Ticket specification reflects owner-approved Ticket-centric business rules: Report is independent; Supervisor verifier is selected at creation; Ticket Creator owns the schedule; recurring generation is at 00:00 WITA every calendar day; missed periods are skipped without catch-up. Report detail/schedule DDL, WITA period normalization, local idempotent generation, and schedule create/update services are implemented and pass local D1-compatible tests. Authenticated Worker endpoints, production cron configuration, and full Report lifecycle remain technical gaps.

An owner-approved policy register is maintained at [PT-TPB-OPEN-POLICY-DECISION-REGISTER.md](PT-TPB-OPEN-POLICY-DECISION-REGISTER.md). Business decisions are complete; remaining items are engineering implementation and validation.

This is an additional cross-document finding beyond the original seven groups. It does not change the production HOLD decision.


## Report Ticket reconciliation progress

The Report specification now defines Report as an independent Ticket Type, preserves Requestor as an external snapshot, assigns an authorized Supervisor verifier at Ticket creation, and makes Ticket Creator the schedule owner. Daily schedules cover all calendar days; generation is at 00:00 WITA; missed periods are skipped without catch-up.

**Not yet implementation-ready:** Report-specific request fields, normalized reporting period storage, versioned schedule tables, idempotent schedule-period generation, and report-output evidence validation are not yet implemented. Business rules are approved; these engineering components must be designed, implemented, and tested.

The prior Report discovery acceptance criteria that imply Ticket Group or PIC verification are superseded by the reconciled specification. Do not implement the old acceptance criteria.


## Three-area deep audit — 2026-12-24

### Area A — API / DDL / implementation completeness

**Result: FAIL for implementation readiness; target documents are broadly aligned, but the executable Worker is only a narrow prototype.**

Verified from the current branch source:

1. The Ticket-centric API contract defines Ticket create/queue/claim/dispatch/start/pending/submit/verify/reassign/cancel, Mobilization Batch lifecycle, sync download/conflicts/reconciliation, attachment upload/verification, authentication/session, and device management.
2. The current Worker router implements only:
   - `GET /health`
   - `POST /api/v1/sync/commands` with the single command type `SUBMIT_PENDING`
   - `POST /api/v1/devices/register`
   - `POST /api/v1/devices/{device_id}/revoke`
   - test-only inspection/metrics routes.
3. The sync Worker currently permits only the `TECHNICIAN` role for sync commands. It does not implement the broader Supervisor/Manager/Superuser Ticket, Batch, verification, recovery, or administration APIs.
4. The target API's common headers include `X-Request-Id`, `X-Client-Version`, and `Idempotency-Key`; the current prototype command handler relies on the body command ID and does not enforce all three headers.
5. The base DDL does not contain the complete Work Packet/checklist/finding/repair/parts model. That model is an isolated DDL experiment. Report-specific normalized period/schedule/output evidence structures are also not present in the base DDL.
6. The target API's incremental change feed, cursor, conflict read/reconciliation, and attachment upload/verification routes have no corresponding executable Worker handlers. R2 helper tests do not establish a deployed Worker-to-R2 service.
7. The base DDL and local tests cover core Ticket/Claim/Execution/Batch relationships and selected constraints, but do not prove all API contract guards end-to-end. In particular, complete authorization, dispatch/reassignment, verifier separation policy, Batch disposition flows, and the complete work-packet evidence rules remain unimplemented.

**Disposition:** Treat the API specification as a target contract, not a description of current software. Do not call the system end-to-end functional or production-ready. Before implementation, create a route-to-command-to-DDL traceability matrix and close each missing command with local atomicity, authorization, idempotency, and quota tests.

### Area B — D1 / R2 / Workers capacity

**Result: NOT PROVEN; no capacity pass can be claimed.**

Evidence reviewed:

- Local one-Ticket 10-command lifecycle: 78 Rows Read / 155 Rows Written.
- Local ten-Ticket concurrency simulation: 665 Rows Read / 970 Rows Written. This is a bounded synthetic scenario, not a linear whole-system forecast.
- Minimal Work Packet plus one evidence item: 6 Rows Read / 15 Rows Written, local D1-compatible only.
- Queue/keyset and recommendation experiments are separate query tests; they do not combine into a complete daily replay.
- Local R2 emulator tests do not measure hosted R2 quotas, upload latency, resumable transfer, or cleanup.
- No end-to-end daily workload replay exists for 150 Tickets/day and 10 concurrent Ticketing users, nor the future 640–2,250 Ticket/day volume scenarios.
- KKH/SK24J/P2H daily active-user counts are unspecified. No defensible aggregate whole-system D1 projection can be computed without inventing those values or assuming their request mix.
- The current Worker handles only SUBMIT_PENDING, so a full production-equivalent Ticket/Report/Batch workflow replay cannot yet be executed against the real command handlers.
- D1 aggregate warning/restriction/kill-switch enforcement is not implemented. Worker request/CPU budgets and R2 Class A/B/size budgets have not been demonstrated by a whole-system replay.

The existing arithmetic sensitivity is not a forecast. It indicates that at future ticket volumes, write usage could become a constraint, but it cannot establish pass/fail for the full system.

**Disposition:** Keep the local-simulation gate open. Do not run hosted D1 load tests. The next valid capacity artifact must be a deterministic local host-like daily replay with measured per-command D1 rows read/written, index/trigger writes, retries/conflicts, Work Packet/evidence, Reports, queue/recommendations, Batch, auth/device, and explicit conservative module-usage scenarios. The replay must show both initial and future ticket-volume cases under 3.5M Rows Read/day and 70K Rows Written/day, with module DAU assumptions clearly labelled. If executable command paths are still missing, the simulation must label those parts as modelled placeholders, not measured Worker costs.

### Area C — Offline / identity / application security

**Result: Core encryption prototype has useful local evidence; production security remains NOT APPROVED.**

Confirmed implementation:
- AES-GCM 256-bit encryption, fresh 96-bit IV, 128-bit tag, and AAD binding.
- Per-device wrapped data key using PBKDF2-SHA-256 (600,000 iterations).
- Encrypted payload/evidence and encrypted conflict/rejection/acknowledgement bodies in IndexedDB.
- Local tests cover wrong key, ciphertext tampering, AAD mismatch, reload/unlock, and injected storage faults.
- Device registration/revocation and one-active-device rule have local Worker/DDL tests.
- Firebase tests use synthetic RS256/JWKS material; no real Firebase project or employee identity is configured.

Additional issue found and mitigated on this branch:
- The test-only `GET /api/v1/test/auth` route returned authentication diagnostics, including the SHA-256 fingerprint and length of `AUTH_SESSION_SECRET`, before authenticating the request. The hosted smoke configuration enabled `ENABLE_TEST_METRICS=true`, which made that route reachable during the temporary test Worker window.
- No evidence shows this route was exposed in a production deployment. This was an unnecessary test-surface disclosure, not evidence of a compromised secret.
- Removed the diagnostic route and its fingerprint-generation code; added a regression test asserting 404 even when test metrics are enabled.
- Source/test commits: `5e955bd4d1b94d5fa0bab9f6ac928874e8c2dc11` and `5b8b1aa3cef37dbc7d4b0f570a1552e8f732bd20`.
- CI for these commits was still running at the time of this audit update; do not mark the regression test passed until the run completes successfully.

Remaining security risks/gates, not proven deployed exploits:
- No recovery process for a lost offline unlock secret; encrypted local work may become unrecoverable.
- Server-side device revocation cannot immediately prevent local unlock on a disconnected device.
- No approved offline authorization/unlock lease.
- Device ID is not cryptographic proof-of-possession.
- No demonstrated CSP/security headers, XSS controls, dependency audit/SBOM policy, or production token-storage review.
- PBKDF2 unlock latency has not been tested on physical Android devices; no physical-device storage/eviction/crash testing.
- No real Firebase/JWKS integration or first-Superuser provisioning test.
- No complete browser-to-Worker sync, R2 upload, or post-revocation offline behavior test.

**Disposition:** The encryption prototype is not equivalent to a secure production offline application. Do not use real employee/customer information until recovery, lease, XSS/CSP/dependency, identity, device binding/revocation, and physical Android gates are closed.

## Three-area audit conclusion

| Area | Audit disposition | What can be claimed |
|---|---|---|
| API / DDL completeness | FAIL — implementation incomplete | Core schema and one sync command/device lifecycle have local tests; target API is not fully implemented |
| Capacity | NOT PROVEN | Selected local query/command measurements only; no complete daily system replay |
| Offline/security | HOLD | Encryption and device prototypes have local tests; production controls and physical-device validation are open |

**Overall decision remains HOLD.** No hosted load test, production deployment, migration, employee onboarding, KKH integration, PR merge, or main-branch modification is authorized by this audit.


## Owner policy decisions — 2026-12-24

The owner approved POL-01 through POL-10 in `PT-TPB-OPEN-POLICY-DECISION-REGISTER.md`. Key implementation consequences:

- Official Ticket/Batch references are sequential and server-generated online only.
- Full canonical receipt response detail is retained 30 days, then compacted to a permanent idempotency tombstone only after encrypted daily Google Drive backup is verified and restore tests pass.
- Offline recovery uses a user-held recovery secret; authorization lease is 24 hours.
- Stuck Claim recovery is manual Superuser action after 12 hours inactivity. Separately, unfinished claimed QUEUED (not started) and IN_PROGRESS (active Execution) Tickets automatically transition to PENDING at 00:00 WITA.
- All business-time calculations and displayed times use `Asia/Makassar` (WITA). Persist UTC/epoch instants and explicitly convert for WITA business rules; never rely on device/browser timezone.
- No automatic SLA in MVP.
- Competency Matrix calculations/gates and in-app occupational-safety workflows are explicitly deferred from MVP. This does not waive legal/company field-safety duties; operational safety remains managed outside the application for this release.
- Report verifier is selected at Ticket creation and follows the common Ticket verification flow.
- Recurring Reports generate at 00:00 WITA, cover every calendar day, are owned by Ticket Creator, and use a Supervisor verifier selected at schedule creation; missed periods are skipped without catch-up.

**New critical implementation gate:** POL-10 day-boundary processing must be atomic, idempotent, and auditable. It must end active Execution/release active Claim consistently, preserve Execution history and unsynced local evidence, and prevent late sync from silently restoring stale active status. Unclaimed QUEUED, already-PENDING, AWAITING_VERIFICATION, CLOSED, and CANCELLED Tickets are not changed. Claimed QUEUED (not started) and IN_PROGRESS (active Execution) Tickets are included. Batch state/membership is not automatically changed; PIC/Supervisor closes the Batch.

These are approved policy inputs only. They do not change the audit conclusion: production remains **HOLD** until implementation, end-to-end tests, security review, backup/restore validation, and capacity gates pass.


## Implementation stage opened — 2026-12-24

Implemented on this branch: WITA time utility, 00:00 WITA daily scheduler for claimed QUEUED and active IN_PROGRESS Tickets, per-Ticket system job idempotency/audit, year-scoped reference sequence storage/utility, and removal of competency/safety schema and claim benchmark from MVP.

Still blocked/incomplete: recurring Report schedule/detail schema and generation Worker; Google Drive OAuth, encrypted backup/export/verification/restore; receipt compaction (must remain disabled); online Ticket/Batch create endpoints consuming reference allocator; full end-to-end and physical Android security tests. Production remains HOLD.


## Latest local policy implementation CI — 2026-12-24

GitHub Actions run #419 (`51488550053`) passed on the isolated branch after adding Report schedule creation/update services. It includes 7 default POC test files, 12 DDL suite files (including WITA, auto-PENDING, reference allocation, recurring Report and schedule service tests), 1 Work Packet suite, 4 offline suites, and Chromium browser validation. This is local/CI validation only; no production deployment or hosted D1 Report generation was performed.


## Owner-policy implementation checkpoint — 2026-12-24

### Implemented and locally validated on the isolated branch
- WITA (Asia/Makassar) date utility and 00:00 WITA scheduled auto-PENDING transition for claimed QUEUED/IN_PROGRESS Tickets; AWAITING_VERIFICATION and terminal states remain unchanged. Batch state/membership is left to PIC/Supervisor.
- Competency Matrix, skill tables/indexes, competency gates, and in-app safety workflow schema/filters removed from MVP.
- Online-only year-scoped Ticket/Batch reference sequence storage and allocator utility, with concurrent allocation tests. Ticket/Batch create APIs do not yet consume it.
- Report schedule/detail/period DDL, immutable schedule-version history, WITA Daily/Weekly/Monthly period normalization, idempotent current-period generation, and owner-only create/update service; local D1-compatible tests pass. Authenticated Worker CRUD endpoints and full Report execution/evidence/verification are not wired.
- 30-day receipt response compaction metadata and fail-closed compaction service. It requires a recent Google Drive backup marked RESTORE_VERIFIED. The service is not scheduled/enabled; no receipt has been compacted.

### Still open — production HOLD
- Actual D1 export, encrypted daily Google Drive upload, integrity verification, restore automation, backup failure alerts, and credential/folder configuration.
- Authenticated Ticket/Batch create/claim/dispatch/start/submit/verify/cancel APIs and integration of reference allocator.
- Authenticated Report schedule APIs, manual Report Ticket lifecycle, Report evidence/Work Packet integration, and Supervisor verification.
- Offline 24-hour authorization lease enforcement, user-held recovery-secret lifecycle/UI, physical-device revocation behavior, and 12-hour Superuser stuck-claim recovery workflow.
- Production Firebase integration, full Worker/browser sync transport, R2 binary upload/verification/cleanup, Work Packet integration into primary DDL/Worker, and physical Android testing.
- Production D1 configuration, hosted end-to-end tests, whole-system daily workload, backup/restore rehearsal, and deployment/UAT.

No business-policy choices remain open in POL-01 through POL-10. The remaining blockers are implementation, credentials/environment configuration, and validation. No production deployment, migration, or main modification has been performed.
