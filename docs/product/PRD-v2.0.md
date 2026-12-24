# Product Requirements Document v2.0 — PT TPB Operations Management System

| Field | Value |
|---|---|
| Document ID | PTTPB-PRD-002 |
| Version | 2.0 |
| Status | Consolidated working baseline; owner review required at listed gates |
| Company | PT Trisatria Persada Borneo (PT TPB) |
| Phase 1 scope | Customer/Location/Device Master Data; Ticketing; Mobilization Batch; operational reports |
| UI language | English |
| User-manual language | Indonesian |
| Timezone | Asia/Makassar (WITA) |
| Currency / number format | IDR (Rp); 1.250,50 |
| Authority | Supersedes root PRD.md v1.1 for current product requirements |

> This document consolidates the current Ticket-centric decisions and later owner updates. The legacy root `PRD.md` v1.1 is historical only. If an older document conflicts with this PRD or the current decision register, do not implement the older rule. Owner-approved decisions remain authoritative; unresolved items are explicitly listed in the readiness pack.

## 1. Problem Statement

PT TPB manages GPS and dashcam procurement, installation, maintenance, dismantling, and related customer services across mining, mineral, gas, and office environments. Work requests and operational evidence are distributed across channels. The system must establish a consistent record of customers, work locations, devices, individual work Tickets, field evidence, responsibility, verification, and reporting.

## 2. Objectives

1. Establish controlled Customer, Work Location, GPS, and Dashcam records.
2. Track each operational work item independently through one Ticket.
3. Support Report Tickets without forcing vehicle or work-location data.
4. Separate physical mobilization trips from Ticket lifecycle and ownership.
5. Enforce role, location, claim, verification, and audit rules server-side.
6. Support bounded offline work for previously authorized Tickets without losing unsynced evidence.
7. Provide traceable recurring and operational reports.
8. Keep recurring service cost at Rp0 unless the owner explicitly approves a change.
9. Keep the existing KKH application independent and uninterrupted.

## 3. Users and Roles

Exactly four application roles:
- Technician
- Supervisor
- Manager
- Superuser

Two Superuser accounts are planned with equal privileges: Primary and Backup. The distinction is an operating protocol, not a permission hierarchy. Superuser actions remain audited. No Admin, Superadmin, or Technical Operator application role is introduced.

Operational functions (Ticket Creator, assigned Technician/Processor, Supervisor/PIC verifier, and Mobilization Batch PIC) are assignments, not additional roles. A user may hold more than one function subject to authorization.

## 4. Phase 1 Scope

### 4.1 In Scope
- User accounts, profile, role, effective-dated location scopes, device/session control, and audit.
- Customer and Work Location Master Data.
- GPS and Dashcam Master Data, identity, installation periods, maintenance history, and dismantle history.
- Ticket creation, queue, claim, execution, pending, completion submission, supervisor verification, revision, cancellation, and history.
- Mobilization Batch as one physical trip, with optional Ticket membership.
- Photo/document evidence and offline synchronization for previously authorized work.
- Recurring reports and operational exports, subject to the report definitions in this PRD.
- Backup, recovery, quota monitoring, and administrative runbooks.

### 4.2 Excluded from Phase 1
- Replacing, migrating, or changing the existing KKH application.
- SK24J, P2H, Medical Record, Inspection/Hazard, PICA, Refuel & Service, RKAB/Strategic Program, standalone Document Management, and unrelated modules.
- Automated WhatsApp/email delivery unless separately approved.
- Competency Matrix. It is removed from the MVP; it must not be used as a hidden eligibility gate.

## 5. Core Domain Concepts

### 5.1 Ticket
The independent work record. Each Ticket owns its status, reference, Customer relationship, optional/required work context, claim/execution history, evidence, verification, audit, and lifecycle.

### 5.2 Mobilization Batch
One physical trip to a specific Customer and exact controlled Work Location. A Batch is not a work-order group and does not merge Ticket lifecycles. Claim and Batch membership are independent; a Ticket may be claimed without joining a Batch. Membership is optional and user-selected.

### 5.3 Report Ticket vs Operational Ticket
**Report Ticket**
- Customer is required.
- Vehicle ID is not required and must not be requested as a mandatory field.
- Work Location is not required.
- No implicit Vehicle Master association is created.

**Operational Ticket**
- Customer is required.
- Work Location is required and must be selected from the controlled Work Location records.
- Vehicle ID is required as free-text input in MVP; it is not validated against a Vehicle Master.
- Operational types: Installation; Maintenance (PM); Maintenance (Unplanned); Dismantle; Download Log Data.

## 6. Customer and Device Master Data

### 6.1 Customer
Current Customer fields:
- Customer Name
- Customer Code
- Customer Location(s)
- Customer PIC1 Name and Phone (both mandatory)
- Customer PIC2 Name and Phone (optional as a pair; both mandatory if PIC2 is supplied)
- Active GPS Unit count (calculated)
- Active Dashcam Unit count (calculated)
- Dismantle history is maintained as linked Dismantle transactions; it is not a combined Customer Master field.

Customer identity is permanent. Customer Code is unique and immutable once created/used in a transaction. Any correction requires Superuser audit and preservation of the old value. A Customer can have multiple Work Locations. Customer/PIC changes must be auditable and preserve relevant history.

### 6.2 Work Location
Each Work Location belongs to one Customer. It has a controlled identifier, name/code, active state, and effective-dated scope assignments. Operational Tickets require an exact active Work Location. Report Tickets do not.

### 6.3 GPS Master
Fields and rules are governed by the current Data Dictionary and device lifecycle specification. Core attributes include Customer, active/nonactive status, GPS type (APM, UECO, U1, A1, Other), Vehicle ID, GPS Unit ID, Vehicle Type, Installation Date, IMEI, SN, GSM, Features (optional), Lastcheck, and Dismantle Date.
- SN, IMEI, Unit ID and GSM are all mandatory and unique by same field type.
- Active devices have no Dismantle Date.
- Nonactive devices require Dismantle Date.
- Lastcheck is last maintenance date, or Installation Date if never maintained.
- GPS has no Online/Offline connection status field.

### 6.4 Dashcam Master
Core attributes include Customer, active/nonactive status, type (JC371, JC400, AI DASH CAM, MINI AI DASH CAM, Other), Online/Offline, Vehicle ID, Unit ID, Vehicle Type, Installation Date, IMEI, optional SN/GSM, Memory Card, Channel Count (model-dependent), Features (optional), Lastcheck, and Dismantle Date.
- IMEI is mandatory and unique; SN and GSM are optional subject to status/connection rules.
- Offline means Unit ID and GSM are blank.
- Nonactive means GSM is blank and Dismantle Date is mandatory.
- Active means Dismantle Date is blank.
- Lastcheck follows the GPS rule.

### 6.5 Device Identity and History
- IMEI, SN, Unit ID, and GSM uniqueness is checked against the same identity field type across active GPS and Dashcam records; unlike fields are never compared.
- Physical device identity is retained across reuse; each installation period is separately recorded.
- A change of IMEI caused by device/module replacement creates a new physical device record while retaining the old identity/history.
- Dismantle and reinstallation are explicit transactions. Do not silently overwrite installation history.
- Installation evidence is provisional until Superuser validation.
- Technician/Supervisor/Manager provide evidence and provisional facts; only Superuser updates official validated Master Data.

## 7. Ticket Lifecycle and Work Rules

### 7.1 Ticket Statuses
Exactly:
- QUEUED
- IN_PROGRESS
- PENDING
- AWAITING_VERIFICATION
- REVISION
- CLOSED
- CANCELLED

No NEW or REJECTED status. A failed verification returns the Ticket to REVISION.

### 7.2 Queue
- Actionable states: REVISION, QUEUED, PENDING.
- One Filter control with optional Customer filter.
- Page size 10; stable keyset pagination.
- No free-text search, status filter, or user-selectable business sort in MVP.
- Server always enforces Work Location authorization; Customer filtering never bypasses scope.
- Revision first, then oldest created time, then stable Ticket ID. No additional priority/overdue sort in accepted UI v2.
- due_at remains null until an approved SLA policy exists. No overdue ordering is applied while there is no SLA policy.

### 7.3 Claim and Execution
- Claim is online-only and atomic.
- Only one active claim/owner may exist per Ticket.
- Claim and execution are separate events.
- A Ticket is locked to the first eligible user who successfully claims it; another team member cannot execute merely because they belong to the same team.
- Start is online-authorized; field progress may continue offline only for previously authorized work.
- Release/transfer is online-only except controlled Superuser recovery.
- No automatic claim expiry.
- Superuser force release requires reason, audit, and preservation of unsynced local data as a conflict.

### 7.4 Pending and Daily Boundary
- Pending reasons are controlled values: No Vehicle (Breakdown); No Vehicle (Operational); No Vehicle (Not on Site); Raining; Reschedule by Customer; Reschedule by supervisor; Not Bringing Spare parts; Module Error; User Health Issues; permit Blocked; No Pick Up; Customer cannot be reached; Site Incident.
- At the WITA calendar-date boundary (00:00 Asia/Makassar), every unfinished claimed/started Ticket is automatically transitioned to PENDING with system reason `AUTO_PENDING_DAY_BOUNDARY`.
- For IN_PROGRESS, active execution ends and active claim is released.
- For a claimed but unstarted Ticket, active claim is released.
- The system job is idempotent, audited as SYSTEM, and must not affect unrelated statuses.
- Work hours are 06:00–18:00 WITA. 18:00–00:00 is reserved for completion, offline synchronization, and pending processing.

### 7.5 Completion and Verification
- Standard evidence is photo-based and required according to the approved stage/evidence matrix.
- No automatic photo scoring. Verifier reviews evidence directly.
- Supervisor is selected at Ticket creation as the verifier.
- Submission moves Ticket to AWAITING_VERIFICATION and ends active execution/claim.
- Effective Supervisor/PIC approves to close or returns to REVISION with a controlled reason.
- Revision reasons: Wrong Setting; Wrong Parts; Detail incomplete; Fake Documentation.
- No REJECTED status.

### 7.6 Repair Outcomes
- Re-Setting Module
- Re-Wiring Power
- Re-Position Module
- Re-Install Module
- Refresh GSM
- Replace Part (Module)
- Replace Part (GSM)
- Replace Part (Power Cable)
- Replace Part (Antenna)
- Replace Part (Fuse)
- Replace Part (Bracket)
- Replace Part (SDCard)

## 8. Mobilization Batch

- One Batch is one physical trip for one Customer and one exact Work Location.
- Batch states: OPEN, IN_PROGRESS, RETURNING, CLOSED, CANCELLED.
- One PIC is assigned; creator is the default PIC. Supervisor may designate/reassign the PIC under audit.
- A user may add Tickets to an existing OPEN or IN_PROGRESS Batch. No additions after RETURNING.
- After a user claims a Ticket, the system may suggest eligible queued Tickets for the same Customer and exact Work Location. Selection is optional; never auto-claim.
- Batch membership and Ticket claim remain separate.
- Batch close does not close, cancel, verify, or alter member Ticket statuses.
- Pending or AWAITING_VERIFICATION Tickets do not block physical Batch close when no active execution remains.
- A claimed but unstarted Ticket must be detached/released/dispositioned before Batch close.
- Batch cancellation does not automatically cancel member Tickets.
- A subsequent physical visit uses a new Batch.
- Daily automatic Pending does not auto-close or auto-detach Batch membership. PIC/Supervisor closes the Batch after physical trip handling is complete.

## 9. References, Time, and Localization

- Timezone: Asia/Makassar (WITA) for business dates, periods, deadlines, scheduling, and reporting.
- Ticket reference: `TPB-TKT-YYYY-NNNNNN`.
- Mobilization Batch reference uses the corresponding `TPB-BAT-YYYY-NNNNNN` convention.
- Official references are allocated online only. Offline drafts must not invent official references.
- Currency IDR; number format `1.250,50`.
- UI language English; manuals Indonesian.

## 10. Offline and Synchronization

Offline is limited to work on previously authorized Tickets:
- Offline: progress, checklists, structured findings, evidence capture, draft completion/pending submissions.
- Online only: create Ticket, claim, dispatch, release/transfer, Batch controls, verification, cancellation, configuration, admin recovery, official Master Data changes.
- IndexedDB stores only bounded authorized work packets and durable outbox data.
- Commands carry immutable idempotency identity, payload hash, and expected entity version.
- Same ID + same payload returns original outcome; same ID + different payload is rejected.
- Stale state creates a per-Ticket conflict; never overwrite canonical state.
- Keep payload and evidence until server acknowledgement is confirmed.
- UI distinguishes READY_TO_SYNC from server-accepted states.
- Command batches are bounded to at most 10 unless a later tested contract supersedes this.
- Offline authorization lease: 24 hours. Recovery and device-revocation behavior must follow the security protocol and explicit recovery controls.

## 11. Reports

- Daily, weekly, and monthly recurring periods use WITA.
- Generate only the current period; no automatic backfill of missed historical periods.
- Report owner is the Ticket Creator.
- Verifier is the Supervisor selected at Ticket creation.
- Schedule versions are append-only.
- Report generation and period creation must be idempotent.
- Exact report fields, week-start convention, and export templates must be frozen in the report specification before implementation.

## 12. Security and Administration

- Default deny; server-side authorization on every command.
- Four roles only: Technician, Supervisor, Manager, Superuser.
- User location scope is effective-dated and distinct from role.
- View, Claim, Execute, Verify, and Manage are separate capabilities.
- Superuser settings/configuration only.
- Two equal Superusers; no shared credentials.
- Audit all permission, account, scope, claim, execution, verification, cancellation, Master Data, export, recovery, and data-correction events.
- Never commit passwords, tokens, private keys, or provider secrets.
- The old proposed initial-password rule in historical PRD must not be reused without a security review and explicit owner approval.

## 13. Cost, Architecture, and Non-Functional Requirements

- Mandatory recurring service cost: Rp0. No paid plan, paid overage, automatic upgrade, or paid fallback without explicit approval.
- Modular Monolith; no microservices.
- Cloudflare Pages/Workers/D1/R2 are the owner-accepted target platform; D1 atomicity, free-tier capacity, R2 lifecycle and recovery still require proof before build/deployment.
- Firebase Authentication Spark is a candidate identity provider only; it is not yet configured and must not be linked to paid billing without approval.
- D1 is the selected authoritative store for canonical state, ownership, authorization, verification, and audit, subject to required transaction proof.
- R2 is the selected private object store; local company archive and independent backup are required.
- KKH remains independent.
- Business timestamps use WITA; server persistence should use a consistent UTC instant plus explicit WITA business-date derivation.
- Responsive mobile-first PWA is a target, but no frontend is authorized in this preparation stage.
- No whole-system quota capacity claim until representative simulations pass.
- Backups must be restorable and verified; backup existence alone is not proof of recoverability.

## 14. Acceptance Principles

A requirement is accepted only when:
1. It has an unambiguous business rule and owner.
2. Its data entities/fields/constraints are specified.
3. Its API contract and authorization checks are specified.
4. Its state transitions, concurrency, idempotency, and audit effects are defined.
5. Online/offline and error behavior are defined where relevant.
6. Positive, negative, boundary, concurrency, and recovery tests are traceable.
7. Its operational support and recovery procedure are documented.

## 15. Superseded Documents

The root `PRD.md` v1.1 and older Group-centric API/permission documents are historical only. Ticket Group, Group Claim, Group-level lifecycle, Group PIC inheritance, Processor Lock semantics tied to Groups, and Competency Matrix gating are not current requirements. Refer to the current readiness decision register and consolidated baseline for conflict resolution.

**End of PRD v2.0**


## Binding Final Decision Addendum (2026-12-24)

This addendum is authoritative where the original v2.0 text is incomplete or conflicts with the final decisions.

- Customer Master fields are Customer Name, immutable unique Customer Code, Customer Location(s), mandatory PIC1 Name/Phone, optional PIC2 Name/Phone (both required when PIC2 is supplied), calculated Active GPS Unit count and calculated Active Dashcam Unit count. **Remove the combined GPS/Dashcam dismantle-history field**; dismantle is a linked transaction history.
- No Vehicle Master exists. Vehicle ID is required on operational Tickets and device records, may repeat across Customers, and is not a global identity. For one Customer + Vehicle ID, at most one active GPS and one active Dashcam may exist.
- GPS SN, IMEI, Unit ID and GSM are mandatory and unique by same field type. Dashcam IMEI is mandatory/unique; SN and GSM are optional subject to status/connection rules. Dashcam types are JC371, JC400, AI DASH CAM, MINI AI DASH CAM and Other.
- Pending Validation devices cannot be used for Maintenance or Dismantle. Maintenance and Dismantle apply only to Active devices. Dismantle changes status to Nonactive and creates a linked Dismantle transaction; reinstallation creates a new installation period. Lastcheck is last maintenance date or installation date if never maintained.
- Dashcam Offline requires Unit ID and GSM blank; Nonactive requires GSM blank; Active requires blank Dismantle Date; Nonactive requires Dismantle Date.
- Six Ticket stages and two Batch mobilization activities are defined in [Work Stage/Evidence v1.0](../workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md). The six labels are analyst decisions; they are not represented as historical owner-approved labels.
- Batch evidence is one outbound photo and one return-arrival photo; no GPS tracking or odometer collection in MVP.
- Attachment policy: JPEG 960x960 max / 1 MB; PDF 5 MB; per Ticket max 20 photos and 5 PDFs. Evidence retention target is five years, with no automatic deletion until archive/restore is verified.
- Recurring report schedule: 00:00 WITA for the immediately completed period; Daily = previous day, Weekly = previous Monday-Sunday, Monthly = previous month. Missed runs are not backfilled.
- Backup A is binding: full command receipt payload 30 days, permanent idempotency tombstone, daily encrypted Google Drive backup; compaction disabled until isolated restore is RESTORE_VERIFIED.
- See [Final Business and Analyst Decisions v1.0](../readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md) and [Master Data Final Specification v1.0](../data/MASTER-DATA-FINAL-SPECIFICATION-v1.0.md) for complete policy.



## Binding Cancellation Visibility Addendum

Cancelled Tickets remain visible in the authorized Closed/History list with the explicit CANCELLED status. The application exposes no hard-delete action or Ticket delete API. Permanent deletion is database-level maintenance only and must follow retention, backup and audit controls.

