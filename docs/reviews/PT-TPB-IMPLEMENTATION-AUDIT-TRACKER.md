# PT TPB Implementation Audit Tracker

**Date:** 2026-12-23  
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

**Result: Policy gap identified; no destructive retention policy invented.**

- DDL enforces unique idempotency receipts by actor, device, and command ID.
- An index on receipt creation time supports future retention/archival scans.
- No retention duration or archive/compaction implementation exists.
- Deleting a receipt while an offline client may still retry could allow an old command to be re-executed or lose its canonical replay result.

**Required policy input:** maximum offline retry/recovery window and legal/business retention requirements. Until approved, do not automatically delete receipts or append-only business events. A future archive must preserve idempotency semantics for commands that may still be retried.

### 5. Ticket and Batch human-reference allocation

**Result: Schema gap confirmed; allocation format/policy remains unresolved.**

- ticket_ref and batch_ref are nullable and unique when populated.
- No allocator exists in the current Ticket-centric DDL.
- The old reference_sequences mechanism belongs to the legacy Group-centric POC and is not a valid allocator for the redesigned model.
- Reference format, scope/partition, offline allocation behavior, and gap policy are unresolved.

**Required policy input:** confirm whether human-readable references are required at creation, and approve the format/scope and offline behavior. Do not copy the legacy Group allocator into the Ticket-centric system. Internal opaque IDs remain the canonical technical keys.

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
- No lost-passphrase recovery/escrow; encrypted local work may become unrecoverable.
- A device that is offline may continue unlocking local data after server-side revocation.
- Device ID is not cryptographic proof-of-possession.
- No approved maximum offline unlock/authorization lease.
- PBKDF2 latency not benchmarked on physical Android.
- CSP, XSS controls, dependency security review, and production token-storage review are not implemented/proven.
- No real Firebase project/JWKS integration test; current token tests use synthetic keys.
- No first-Superuser bootstrap or complete device-management UI.

**Required policy/input:** unlock secret issuance/recovery, offline lease duration, device replacement/lost-device process, and physical Android test devices. Do not claim production-grade offline security from local encryption tests alone.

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

The Report Ticket discovery document is correctly marked as requiring Ticket-centric reconciliation, but its body still contains Ticket Group, Group PIC, and Report-only Batch requirements. These are not implementable as written under the current baseline. Report is a Ticket Type; a Mobilization Batch represents a physical trip, not a generic report container. Preserve requestor snapshots, reporting periods, three Report work stages, output evidence, and recurring schedule concepts, but define verifier assignment and schedule ownership against the Ticket-centric model before implementation.

An owner-review register has been added at [PT-TPB-OPEN-POLICY-DECISION-REGISTER.md](PT-TPB-OPEN-POLICY-DECISION-REGISTER.md). It records recommendations—not owner approvals—for references, receipt/event retention, offline key recovery and lease, stuck-claim recovery, SLA, competency matrix, and Report Ticket verifier/schedule behavior.

This is an additional cross-document finding beyond the original seven groups. It does not change the production HOLD decision.


## Report Ticket reconciliation progress

The discovery specification has been revised to remove operative Ticket Group, Group PIC inheritance, and Report-only Mobilization Batch assumptions. It now defines Report as an independent Ticket Type, preserves Requestor as an external snapshot, and leaves verifier assignment explicitly open under POL-08. Recurring schedule verifier assignment is also blocked pending that policy decision.

**Not yet implementation-ready:** the current ERD/DDL and Ticket-centric API contract do not define the complete Report-specific request fields, normalized reporting period, versioned schedule, idempotent schedule-period generation, or report-output evidence validation contract. The revised document is therefore a reconciled discovery draft only—not a complete schema/API design or approval to implement. These must be designed and tested as a separate work packet after owner decisions on verifier assignment, schedule ownership, catch-up limits, and retention.

The prior Report discovery acceptance criteria that imply Ticket Group or PIC verification are superseded by the reconciled specification. Do not implement the old acceptance criteria.
