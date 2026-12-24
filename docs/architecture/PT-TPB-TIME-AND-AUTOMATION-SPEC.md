# PT TPB Time and Automation Specification — MVP

**Status:** Owner-approved business rules; initial implementation validated locally on isolated branch.
**Date:** 2026-12-24
**Business timezone:** WITA / `Asia/Makassar`

## 1. Single business timezone
- WITA / `Asia/Makassar` is the only business timezone.
- All user-visible dates/times are displayed in WITA.
- All date-boundary rules, Report periods, and schedule generation use `Asia/Makassar`.
- Device/browser timezone settings must not affect business calculations.
- Persist unambiguous UTC epoch milliseconds/instants; convert explicitly at API/UI boundaries.
- Cloudflare Cron for 00:00 WITA is `0 16 * * *` UTC.

## 2. Daily automatic PENDING
Normal operating hours are 06:00–18:00 WITA. 18:00–00:00 is the completion, synchronization, and pending-processing window.

At 00:00 WITA:
| State before boundary | Condition | State after boundary |
|---|---|---|
| QUEUED | Active Claim; no active Execution | PENDING |
| IN_PROGRESS | Active Claim and active Execution | PENDING |
| QUEUED | No active Claim | QUEUED |
| PENDING | Any | PENDING |
| AWAITING_VERIFICATION | Waiting Supervisor | AWAITING_VERIFICATION |
| CLOSED / CANCELLED | Terminal | Unchanged |

The transition is server-side, atomic per Ticket, idempotent per WITA date/Ticket, and audited as `AUTO_PENDING_DAY_BOUNDARY`. It ends active Execution, releases Claim, increments Ticket version, and preserves execution history and unsynced local evidence. Late offline commands using an old expected version become conflicts; they cannot silently restore IN_PROGRESS.

The job does not close, return, cancel, or change Mobilization Batch status/membership. Batch remains under PIC/Supervisor control. Since one active Batch membership per Ticket is enforced, the Ticket cannot join a new Batch until the old Batch membership is closed/detached by PIC/Supervisor.

## 3. Recurring Report generation
- Daily schedules cover every calendar day (Monday–Sunday).
- The scheduler runs at 00:00 WITA and creates one independent QUEUED Report Ticket per eligible schedule and normalized reporting period.
- A schedule created/activated at any time before the current period ends may generate that current period's Ticket immediately.
- Weekly and Monthly schedules use WITA calendar boundaries.
- Missed periods are skipped; no catch-up/backfill.
- A unique schedule + normalized period key prevents duplicate generation.
- Ticket Creator owns the schedule; a Supervisor verifier is selected at schedule creation.
- Scheduler never claims, starts, completes, verifies, or closes a Report Ticket.

**Implementation status:** Report detail/schedule DDL, WITA period normalization, idempotent local generation, and schedule create/update services are implemented and pass local D1-compatible tests. Authenticated Worker schedule-management endpoints, production cron configuration, Firebase authorization, and full Report workflow remain incomplete.

## 4. Receipt retention and backup
- Full canonical command response detail: 30 days.
- Permanent compact tombstone retains actor, device, command ID/type, payload hash, outcome, entity identity/version, and replay disposition.
- Encrypted full database backup to Google Drive is required daily, with versioning and integrity verification.
- Restore must be tested. Receipt compaction stays disabled until a verified backup covers the data and a restore test passes.
- Append-only business and security audit events are not shortened by this receipt policy.

**Implementation status:** DDL backup metadata and a fail-closed 30-day receipt compaction service are implemented and locally tested. The compaction service requires a recent `RESTORE_VERIFIED` Google Drive backup and is not scheduled/enabled. Actual D1 export, encrypted Google Drive upload, OAuth/configuration, integrity verification, restore automation, and backup failure alerts remain unimplemented. No receipt compaction is enabled.

## 5. Online-only references
- Ticket: `TPB-TKT-YYYY-NNNNNN`; Mobilization Batch: `TPB-MOB-YYYY-NNNNNN`.
- Separate year-scoped sequences; online server allocation only; no offline allocation.
- Internal opaque IDs remain canonical. Sequence gaps after failed allocations are allowed; references are never reused.
- DDL sequence storage and allocation utility are present; Ticket/Batch create APIs do not yet consume them.

## 6. MVP exclusions
- Competency Matrix calculations and competency gates.
- In-app occupational safety, JSA, PPE, permit-to-work, and field-safety workflows.
- These exclusions do not waive PT TPB legal/company safety duties or field controls.
