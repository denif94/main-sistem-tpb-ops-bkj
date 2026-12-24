> **HISTORICAL / NON-CANONICAL — DO NOT IMPLEMENT FROM THIS FILE.** Retained for audit trail and historical context only. Active authority: `AI-START-HERE.md`, `docs/readiness/INDEX.md`, `docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md`, and canonical files listed in `docs/readiness/REPOSITORY-DOCUMENT-REGISTER-v1.0.md`. If this file conflicts with those sources, this file is superseded.

**HISTORICAL / SUPERSEDED WORKFLOW.** This stage dictionary uses Group-level stages and Ticket Group dependencies. The current design separates Ticket work from physical Mobilization Batch. Use [Work Stage/Evidence Specification v0.1](WORK-STAGE-EVIDENCE-SPECIFICATION-v0.1.md) pending owner approval of the exact stage catalogue.

> **HISTORICAL / SUPERSEDED DOCUMENT — RECONCILIATION REQUIRED.** This document predates the current Ticket-centric redesign and may contain Ticket Group, Group Claim, Processor Lock, or Group-level workflow assumptions. It is retained for traceability and may be reused only after each section is reconciled with the [Consolidated Engineering Baseline v1.0](../architecture/PT-TPB-CONSOLIDATED-BASELINE-v1.0.md). It is not current implementation authority or production approval.

# Stage Dictionary — PT TPB Operational Management System

| Metadata | Value |
|---|---|
| Document ID | PTTPB-WF-STAGE-001 |
| Version | 1.0 |
| Status | Owner-approved workflow baseline |
| Depends on | PRD.md; STATE-TRANSACTION-SPECIFICATION.md |

## 1. Scope Rules

- Exactly eight work stages are used.
- Four stages are Group-level and four are Ticket-level.
- Group-level stages are recorded once per Ticket Group and must not be duplicated for each Ticket.
- Ticket-level stages are recorded independently for each Ticket. One Ticket represents exactly one physical device.
- Every applicable stage requires photo evidence. The existing Superuser operational exception is allowed only with a mandatory reason and audit event.
- Stage event, evidence, actor, client/server timestamps, source (online/offline), and immutable event ID must be retained.
- A stage cannot be marked complete by skipping its predecessor.
- Offline stage recording is allowed only after online Batch Claim and acknowledged server-side ownership/lock prerequisites described below.

## 2. Authoritative Stage Dictionary

| No. | Stage | Scope | Predecessor / Entry Condition | Required Evidence | Authorized Recorder | Offline |
|---:|---|---|---|---|---|---|
| 1 | Waiting for Pickup | Group | Group Batch successfully claimed online; initial mobilization not yet started | Photo showing pickup/starting point or other configured proof of readiness | Current Group Batch owner; Superuser intervention | Yes, after online Batch Claim |
| 2 | Pickup Arrived / Mobilization | Group | Stage 1 completed | Photo showing pickup point and mobilization/transport readiness | Current Group Batch owner; Superuser intervention | Yes, after online Batch Claim |
| 3 | Arrived at Vehicle Location | Ticket | Group Stage 2 completed; Ticket belongs to the active Batch | Photo showing vehicle/location context and identifiable vehicle | Current Ticket Processor; Superuser intervention | Yes, only with acknowledged Ticket Lock |
| 4 | Start Work | Ticket | Stage 3 completed; server-side Processor Lock already acquired and acknowledged while online | Photo showing work start/context at the vehicle | Current Ticket Processor; Superuser intervention | Yes, only with acknowledged Ticket Lock |
| 5 | Job Documentation | Ticket | Stage 4 completed | Work-type-specific device/vehicle/identity/parts evidence defined in PRD and completion checklist | Current Ticket Processor; Superuser intervention | Yes, only with acknowledged Ticket Lock |
| 6 | Finish Work | Ticket | Stage 5 completed; required job documentation passes local completeness checks | Photo showing completed work/device installation or final condition | Current Ticket Processor; Superuser intervention | Yes, only with acknowledged Ticket Lock |
| 7 | Return Mobilization | Group | Every Ticket in the Batch has completed Stage 6 or is explicitly Pending; no Ticket remains In Progress or Revision; any active locks have been released | Photo showing return mobilization/transport departure or configured return proof | Current Group Batch owner; Superuser intervention | Yes, after online Batch Claim |
| 8 | Arrived at Pickup Point | Group | Stage 7 completed | Photo showing arrival at designated pickup/return point | Current Group Batch owner; Superuser intervention | Yes, after online Batch Claim |

## 3. Stage Completion and Group Lifecycle

1. Stage 1 and Stage 2 must be completed before any Ticket in the Group can record Stage 3.
2. Stages 3–6 are independent per Ticket. Progress on one Ticket does not automatically complete another Ticket.
3. Stage 5 completion depends on work-type-specific evidence and structured fields:
   - Installation and Dismantle: required vehicle and device identity evidence.
   - Maintenance: Repair Action and explicit No Replacement or Replacement Parts choice.
   - Module replacement: old/new SN or IMEI evidence as applicable.
   - GSM replacement: old/new GSM evidence.
   - Feature Addition: configured feature/action evidence.
4. Stage 6 means field work is finished; it does not mean PIC verification or Ticket Closed. Ticket completion is submitted for automatic validation and then Awaiting Verification.
5. Stage 7 is blocked until every Ticket has completed Stage 6 or is explicitly Pending. Revision, Queued, and In Progress Tickets block return mobilization.
6. Stage 8 completes the Group's return mobilization sequence.
7. Group Operationally Completed requires all Tickets to have completed field work or be Pending, return mobilization to be complete, and no Ticket to be Cancelled. Awaiting Verification may remain.
8. Group Fully Closed requires every Ticket to be Closed or Cancelled. A Group consisting entirely of Cancelled Tickets is Fully Closed without being Operationally Completed.
9. A Pending Ticket selected and restarted for rework reopens the Group lifecycle. Return mobilization must be completed again after the rework batch reaches the required condition.
10. Cancellation does not fabricate stage completion. Preserve all recorded stages/evidence and record cancellation separately.

## 4. Evidence and Exception Rules

- Photos are JPEG, maximum 960×960 pixels and maximum 1 MB each.
- A photo must clearly show the required vehicle, device, part, or operational context.
- If a photo is unreadable within the size limit, retake closer or use separate photos.
- Superuser may record an operational stage without normal photo evidence only when necessary; reason is mandatory and the exception is audit logged.
- Superuser photo replacement is additional evidence; original accepted evidence reference remains preserved.
- A stage event is append-only. Corrections create a superseding event; do not overwrite historical evidence.
- The system validates the required evidence before accepting the stage as complete.

## 5. Offline and Lock Rules

- Batch Claim is online-only and establishes Group Batch ownership.
- Before any Ticket work can proceed offline, its Processor Lock must be acquired and acknowledged by the server while online.
- Offline mode cannot create, renew, or transfer a server-side lock.
- If server acknowledgement is missing or uncertain, the Ticket cannot enter Stage 4 or accept offline work evidence.
- Group-level Stage 1, 2, 7, and 8 may be recorded offline only under an already claimed Group Batch.
- Ticket-level Stages 3–6 may be recorded offline only under the corresponding acknowledged Ticket Lock.
- Server cancellation, release, transfer, or account deactivation remains authoritative. Existing local events are preserved and reconciled; never silently discarded or allowed to overwrite new server ownership.
- Sync is idempotent using immutable event IDs. Conflicts retain both versions for Superuser reconciliation.

## 6. UI/API/Acceptance Test Requirements

- UI must display stage scope (Group or Ticket), predecessor, required photo checklist, and sync state.
- API must enforce scope, order, ownership, lock, role, evidence, and status constraints server-side.
- Stage validation must reject duplicate completion events unless they are idempotent retries of the same event ID.
- Acceptance tests must cover all stage prerequisites, evidence requirements, Group/Ticket separation, offline lock requirements, Pending/Revision blocking, Superuser exception, and sync conflict handling.

**End of Stage Dictionary**
