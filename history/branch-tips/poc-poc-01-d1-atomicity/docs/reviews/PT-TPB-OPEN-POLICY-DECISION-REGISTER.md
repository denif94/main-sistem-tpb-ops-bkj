# PT TPB Policy Decision Register

**Status:** Owner decisions recorded; implementation and validation remain pending.
**Date:** 2026-12-24
**Branch:** `fix/phase-1-timestamp-units`
**Authority:** Decisions below were explicitly supplied by the PT TPB owner. They authorize specification and isolated-branch implementation only; they do not authorize production deployment, migration, or PR merge.

## Owner-approved decisions

| ID | Topic | Owner decision | Implementation requirements / remaining limits |
|---|---|---|---|
| POL-01 | Ticket / Batch references | Sequential human-readable references, generated and saved automatically by the online server only. No official reference is allocated offline. Separate Ticket and Batch sequences. | Use internal immutable UUID/ULID keys; allocate display references transactionally with a UNIQUE constraint. Proposed formats: `TPB-TKT-YYYY-NNNNNN` and `TPB-MOB-YYYY-NNNNNN`. Confirm year rollover and gap behavior in implementation tests; never rely on offline sequence allocation. |
| POL-02 | Command receipt retention and backup | Full canonical receipt response detail is retained for 30 days. After 30 days, compact the response to a minimal replay/tombstone record while permanently preserving actor + device + command ID/type + payload hash + outcome + entity identity/version. Automatic encrypted full-database backup runs daily to Google Drive. No receipt compaction/deletion may run until the backup is verified and restore tests pass. Audit/event history is outside this receipt-retention rule. | Never delete idempotency identity/tombstones. The DDL now stores `response_compacted_at` and `backup_runs`; a tested compaction service fails closed unless a recent Google Drive backup is marked RESTORE_VERIFIED. The service is not scheduled and no compaction is enabled. Backup upload/export/encryption, versioning, integrity verification, access controls, restore tests, failure alerts, and key custody remain unimplemented. Append-only business/security events are not included in receipt compaction. Google Drive OAuth/service credentials and destination folder are deployment prerequisites. |
| POL-03 | Offline encryption recovery | User-held recovery secret. | Generate and confirm during enrollment; provide clear safe-storage instructions and recovery procedure. If secret is lost, unsynced encrypted local data may be unrecoverable. Validate on physical Android devices. |
| POL-04 | Offline authorization lease | 24 hours. | Lease is server-issued and bound to user, device, and authorized scope. After expiry, preserve encrypted unsent work and allow safe sync/revalidation, but block starting new offline work until online revalidation. |
| POL-05 | Stuck claim recovery | Manual online Superuser recovery after 12 hours of inactivity, with reason and audit. | Show last server activity, active Execution, device state, and pending sync indicators. Preserve old Claim/Execution history and all unsynced evidence. This recovery policy is distinct from the daily automatic PENDING rule in POL-10. |
| POL-06 | SLA | No automatic SLA in MVP. | No inferred due date or overdue calculation. Priority may remain manually selected. |
| POL-07 | Competency Matrix and in-app safety workflows | Defer all Competency Matrix calculations/gates and all in-app occupational-safety controls/workflows from MVP to a later development phase. No competency requirement blocks Claim or Execution in MVP. Field safety management remains outside the application for MVP. | Do not build competency/safety modules or gates in MVP. This scope deferral does not waive applicable legal/company safety obligations or remove field controls. Record as an explicit residual operational risk and revisit before later safety-module scope. |
| POL-08 | Report Ticket verifier | Verifier is selected when the Ticket is created. Use the same verification flow as other work Tickets. | Verifier must be an authorized Supervisor. Changes/substitution require authorization and audit history. |
| POL-09 | Report recurrence | Automatic recurring Report Tickets. Scheduler runs at 00:00 WITA (`Asia/Makassar`). Daily schedules run every calendar day (Monday through Sunday); weekly/monthly schedules follow normalized WITA period boundaries. A schedule created/activated at any time before the current reporting period ends may generate the current period Ticket immediately. Missed periods are skipped with no catch-up/backfill. Schedule owner is Ticket Creator; a Supervisor verifier is selected when the schedule is created. | Use immutable schedule versions and a unique idempotency key by schedule + normalized reporting period. Scheduler creates independent QUEUED Tickets only; it never claims, starts, verifies, or closes them. Run at 00:00 WITA and generate the current period immediately when a schedule is created/activated before that period ends. No catch-up/backfill for missed periods. |
| POL-10 | Automatic pending at calendar-day boundary | All unfinished claimed Tickets automatically transition to PENDING at the WITA calendar-date boundary (00:00 WITA), including QUEUED Tickets with an active Claim but no Execution and IN_PROGRESS Tickets with an active Claim and Execution. Normal work hours are 06:00–18:00; 18:00–00:00 is the completion/synchronization/pending-processing window. | Server-side, atomic, idempotent, auditable transition. End any active Execution and release active Claim consistently while preserving Execution history. Unclaimed QUEUED Tickets are not changed. Do not change unclaimed QUEUED Tickets, already-PENDING Tickets, AWAITING_VERIFICATION, CLOSED, or CANCELLED Tickets. Preserve local unsynced evidence; late sync must not silently restore old active status and must enter explicit conflict reconciliation. Use a unique daily boundary key per Ticket to prevent duplicate execution. Mobilization Batch status and membership are not automatically changed; Batch remains under PIC/Supervisor control. Because one active Batch membership per Ticket is enforced, a Ticket still attached to an open Batch cannot be added to another Batch until the PIC/Supervisor closes or detaches the old membership. The 18:00–00:00 window should be used to close/resolve the Batch. AWAITING_VERIFICATION remains unchanged. |

## Single operational timezone

All business operations use **WITA / `Asia/Makassar`** as the only operational timezone:
- Display all user-facing timestamps and times in WITA.
- Compute calendar dates, 00:00 day boundaries, recurring Report periods, and date-based policy rules in `Asia/Makassar`.
- Ignore browser/device local timezone for business calculations.
- Persist timestamps as unambiguous UTC/epoch instants; convert explicitly to/from `Asia/Makassar` at application boundaries. This is a storage representation, not a second business timezone.
- Test devices configured to WIB, WITA, WIT, and UTC; business date and scheduler behavior must remain identical in WITA.


## Final operational details approved — 2026-12-24

- Receipt response detail: 30 days; permanent compact idempotency tombstone. Encrypted full database backup to Google Drive daily. Compaction is disabled until backup verification and restore testing pass.
- Daily auto-PENDING runs at 00:00 WITA for claimed QUEUED and active IN_PROGRESS Tickets only. AWAITING_VERIFICATION remains unchanged. Batch remains open and under PIC/Supervisor control.
- Recurring Report generation runs at 00:00 WITA. Daily means all seven calendar days. A schedule created/activated before the current period ends may generate that period immediately. Missed periods are skipped without catch-up.
- Ticket and Batch references use separate sequential server-only streams; no offline reference allocation.

## Implementation gates

1. These decisions are owner-approved policy inputs, not proof that the features are implemented.
2. Update canonical API, DDL, Worker, client/offline contracts, and tests together.
3. POL-02 requires a safe backup/restore design before any automatic payload compaction or deletion is enabled.
4. POL-10 must be tested against offline unsynced work, active Execution, retries, duplicate scheduler invocations, and late synchronization.
5. POL-09 requires deterministic period boundaries and duplicate-generation tests.
6. POL-07 removes application gates only; it does not waive field safety responsibilities.
7. Production deployment, database migration, employee onboarding, and PR merge remain separate approval gates.

## Current disposition

- Owner policy choices POL-01 through POL-10 recorded on 2026-12-24.
- Technical design, implementation, integration, and tests are not implied by policy approval.
- Production gate remains **HOLD** until all required end-to-end, security, recovery, backup/restore, and capacity gates pass.
