# PT TPB OMS — AI / Developer Handoff (Read First)

**Repository:** denif94/main-sistem-tpb-ops-bkj | **Active branch:** main | **Timezone:** Asia/Makassar (WITA)  
**Company:** PT Trisatria Persada Borneo (PT TPB)  
**Status:** Specification consolidation published; production implementation HOLD.

This is the durable project handoff. A new AI/developer must continue without relying on prior chat history.

## Mandatory rules
1. Read this file, then docs/readiness/INDEX.md, FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md, FINAL-PRE-IMPLEMENTATION-AUDIT-v1.0.md, REPOSITORY-DOCUMENT-REGISTER-v1.0.md and docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md.
2. main is the only active source of truth. Arsip is historical/testing evidence only; never implement from it or merge it into main without a fresh review.
3. Preserve OWNER vs ANALYST labels. Do not misrepresent analyst defaults as owner-approved.
4. Never revive Ticket Group/Group Claim, the mixed eight-stage workflow, Vehicle Master, Competency Matrix, or old Group-centric permissions.
5. No frontend/core production implementation, production DDL, hosted deployment, production migration, KKH integration, or paid service until all technical gates pass and the owner explicitly authorizes it.
6. Rp0 means no paid plan, paid overage, billing-linked fallback, or automatic upgrade. Never silently reduce required evidence/retention to hide capacity problems.
7. Use synthetic data only in preparation experiments. Never place credentials, tokens, or production personal/customer/device data in test fixtures.
8. Check the final decision register before asking the owner to repeat a decision.

## Scope and environment
Phase 1: Customer, Work Location, GPS and Dashcam Master Data; Ticketing; Mobilization Batch; operational/recurring reports. KKH, SK24J, P2H, medical records and inspections are out of Phase 1. KKH remains independent and must not be modified/interrupted. UI English; manuals Indonesian; currency IDR; number format 1.250,50. Every business date/time uses WITA.

Owner-accepted target: Cloudflare Pages, Workers, D1 and R2. Firebase Authentication Spark is candidate only, not configured/approved as live dependency. No production resources/billing during preparation.

## Binding business/domain decisions
### Ticket types
- Operational Ticket: Installation, Maintenance (PM), Maintenance (Unplanned), Dismantle, Download Log Data. Requires Customer, exact controlled Work Location and free-text Vehicle ID. No Vehicle Master; Vehicle ID may repeat.
- Report Ticket: requires Customer, Report Category (Daily/Weekly/Monthly/Ad Hoc), Report Title, Period Start/End in WITA, selected independent Supervisor verifier. Requestor name/contact optional; defaults to creator or schedule owner. No Vehicle ID, no Work Location, no Batch membership. Final PDF required before completion.

### Master Data
- Customer: Name, immutable unique Customer Code, one or more controlled Work Locations, mandatory PIC1 name/phone, optional PIC2 only as complete name+phone pair, derived active GPS/Dashcam counts. No combined dismantle-history field.
- No Vehicle Master. Vehicle ID not globally unique. Per Customer + Vehicle ID: max one active GPS and one active Dashcam.
- GPS types APM, UECO, U1, A1, Other. GPS SN/IMEI/Unit ID/GSM required and unique within each field type.
- Dashcam types JC371, JC400, AI DASH CAM, MINI AI DASH CAM, Other. IMEI required/unique; SN optional; GSM/Unit ID conditional on Online/Offline and Active state. Memory card: 64GB, 128GB, 256GB, 512GB, 1TB, Other (analyst option list; model compatibility must be checked).
- Device status Pending Validation, Active, Nonactive. Maintenance/Dismantle only for Active. Dismantle creates linked transaction history and closes installation period. Reinstallation creates new period. Lastcheck = last maintenance date or installation date if never maintained.

### Ticket/Queue/Batch
- Queue: REVISION first, oldest Ticket next, stable Ticket ID tie-break; Customer filter only; 10/page; no search/status filter/user sorting.
- Claim online-only and atomic; Claim, Start Work and Batch membership separate. First successful claim/Start owner locks execution. No automatic claim expiry.
- Offline only progress/checklists/findings/attachments for previously authorized Tickets. Create/claim/release/dispatch/Batch control/verification/cancellation/settings/Master Data administration online-only.
- Sync idempotent, expected-version checked, max 10 commands/batch; preserve local payload until server ACK; conflicts retain local evidence. READY_TO_SYNC is not server accepted.
- No rejected list: rejected verification returns to REVISION. Completed Ticket waits for verification; approve closes; return sets REVISION.
- Cancelled Tickets remain in authorized Closed/History with CANCELLED status. No application hard-delete.
- Six operational stages each require readable JPEG photo. No automatic photo scoring. Report Ticket uses source documents and final PDF, not six field photos.

Ticket stages (analyst-defined): Work Preparation; Arrival & Pre-Work Inspection; Initial Condition & Device Identification; Work Execution; Functional Testing & Validation; Final Documentation & Handover. The old mixed eight-stage list is superseded.

Batch is one physical trip, optional, for multiple Tickets with same Customer + exact Work Location. Suggested tickets are optional selection, not forced. Add Tickets while OPEN/IN_PROGRESS, not after RETURNING. States OPEN, IN_PROGRESS, RETURNING, CLOSED, CANCELLED. Batch close does not close/cancel/verify member Tickets. Pending does not close Batch or detach membership. Each physical visit gets a new Batch. Two physical activities: OUTBOUND_MOBILIZATION and RETURN_MOBILIZATION. Batch evidence: outbound/return photos only; no GPS/odometer.

### WITA midnight and reports
At 00:00 WITA: IN_PROGRESS -> PENDING and release execution/claim; claimed-but-unstarted QUEUED -> PENDING and release claim; AWAITING_VERIFICATION unchanged; other states unaffected. Reason AUTO_PENDING_DAY_BOUNDARY; idempotent SYSTEM event/job receipt. Batch stays open and membership remains. Report generation occurs after Pending transition. Daily report previous day; Weekly previous Monday-Sunday; Monthly previous month, all at 00:00 WITA. No missed-run backfill. Generated Ticket owner = schedule owner; verifier = selected Supervisor; versions append-only; generation idempotent.

### Roles
Technician: create/claim/execute own Ticket, request cancellation, no verification. Supervisor: create/claim/execute, dispatch, Batch PIC/close, verify assigned independent Tickets. Manager: create/monitor/scoped dashboard/report/export only; no claim/execute/verify/Master Data/settings. Superuser: all; overrides reasoned/audited; two equal accounts (primary/backup). Only Superuser executes final cancellation. No self-verification. Activation code random, single-use, 24h expiry; user sets password. One active registered device/user; 24h offline authorization lease.

## Evidence and backup
Field photo JPEG max 960x960px/1MB; unreadable labels retaken. Per Ticket max 20 photos + 5 PDFs; PDF max 5MB. Backup A: full command receipt payload 30 days, permanent idempotency tombstone, daily encrypted Google Drive backup. No compaction/destructive retention until backup <48h, isolated restore is RESTORE_VERIFIED, and snapshot newer than receipt. Five-year evidence retention is analyst planning target, not proven capability/legal conclusion.

## Test results and limits
See docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md.
- POC CI #483: all DDL/Worker, Work Packet, IndexedDB/offline and Chromium offline workflow jobs passed on 160d375c087632ebae064a88ff7c738c8caa2d26. Prior run #482 recorded 105/105 pass (DDL/Worker 62/62; Work Packet 6/6; IndexedDB/offline 27/27; Chromium offline smoke 10/10).
- Docs CI #121: documentation validator + Redocly OpenAPI 3.1 lint passed on fcc1427b4d377e8682bd88aa416f8e5a3401c37b.
These do NOT prove hosted Cloudflare D1/R2/Workers, whole-system quota capacity, physical Android camera/device-key behavior, Firebase production config, Google Drive backup/restore, production security, or migration correctness.

## Blocking gates — HOLD
1. Rp0 storage: 50–100 Operational Tickets/day × six photos; at 1MB/photo ≈9–18GB/month before PDFs/backups. R2 free 10GB-month and free Google storage 15GB shared do not prove sustainable multi-year archive. Company-controlled free archive capacity unconfirmed.
2. Hosted D1 atomicity/concurrency and whole-system D1/R2/Workers quotas with 30% reserve unproven.
3. Hosted R2 integrity/retry/orphan cleanup unproven.
4. Physical Android camera/IndexedDB/encryption/key storage/device registration/revocation unproven.
5. Firebase remains candidate, not configured.
6. Google Drive encrypted backup and isolated restore unproven; compaction disabled.
7. Actual Customer/Device/User migration source inventory and dry run pending.
8. Full semantic API/OpenAPI validation, end-to-end contract tests and UAT pending.
Do not weaken evidence, retention, offline safeguards or Rp0 constraints to bypass gates.

## Required reading / authority
- docs/readiness/INDEX.md
- docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md
- docs/readiness/FINAL-PRE-IMPLEMENTATION-AUDIT-v1.0.md
- docs/readiness/REPOSITORY-DOCUMENT-REGISTER-v1.0.md
- docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md
- docs/technical/RP0-PROVIDER-CAPACITY-BASELINE-2026-12-24.md
Authority: direct owner decisions -> Final Decisions -> PRD v2.0 -> canonical architecture/data/state/API/permission specs -> Master Data and Work Stage/Evidence specs -> supporting evidence. Historical docs/POC never override.

## Change protocol
Before edits inspect current main SHA and Document Register; map all impacted docs; record new owner decisions; update all affected canonical/supporting docs in same PR; update API/OpenAPI, ERD/DDL, state, permissions, acceptance/UAT/migration/operations as relevant; run validators/tests; record exact commit/run/scope/limits; keep Arsip historical only. Documentation changes never imply build/deploy/migration/paid-service authorization.
