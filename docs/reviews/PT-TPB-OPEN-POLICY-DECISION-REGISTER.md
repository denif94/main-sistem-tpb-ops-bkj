# PT TPB Policy Decision Register

**Status:** Owner decisions recorded; implementation and validation remain pending.
**Date:** 2026-12-24
**Branch:** `fix/phase-1-timestamp-units`
**Authority:** Decisions below were explicitly supplied by the PT TPB owner. They authorize specification and isolated-branch implementation only; they do not authorize production deployment, migration, or PR merge.

## Owner-approved decisions

| ID | Topic | Owner decision | Implementation requirements / remaining limits |
|---|---|---|---|
| POL-01 | Ticket / Batch references | Sequential human-readable references, generated and saved automatically by the online server only. No official reference is allocated offline. Separate Ticket and Batch sequences. | Use internal immutable UUID/ULID keys; allocate display references transactionally with a UNIQUE constraint. Proposed formats: `TPB-TKT-YYYY-NNNNNN` and `TPB-MOB-YYYY-NNNNNN`. Confirm year rollover and gap behavior in implementation tests; never rely on offline sequence allocation. |
| POL-02 | Command receipt retention and backup | Full receipt payload retention is initially 90 days. Owner allows considering 30 days if technically safe. Automatic backup to external storage is required; Google Drive or another external store, with offline download as an alternative/secondary recovery path. | Never delete idempotency identity/tombstones while a client could retry. Compact payload after approved retention; keep minimal permanent key/hash/result identity. Design encrypted automatic backup, versioning, integrity verification, access controls, restore tests, and backup failure alerts. Exact backup provider, schedule, encryption-key custody, and final 30-vs-90-day retention remain technical design items. Business/security event retention is separate and must not be silently shortened. |
| POL-03 | Offline encryption recovery | User-held recovery secret. | Generate and confirm during enrollment; provide clear safe-storage instructions and recovery procedure. If secret is lost, unsynced encrypted local data may be unrecoverable. Validate on physical Android devices. |
| POL-04 | Offline authorization lease | 24 hours. | Lease is server-issued and bound to user, device, and authorized scope. After expiry, preserve encrypted unsent work and allow safe sync/revalidation, but block starting new offline work until online revalidation. |
| POL-05 | Stuck claim recovery | Manual online Superuser recovery after 12 hours of inactivity, with reason and audit. | Show last server activity, active Execution, device state, and pending sync indicators. Preserve old Claim/Execution history and all unsynced evidence. This recovery policy is distinct from the daily automatic PENDING rule in POL-10. |
| POL-06 | SLA | No automatic SLA in MVP. | No inferred due date or overdue calculation. Priority may remain manually selected. |
| POL-07 | Competency Matrix and in-app safety workflows | Defer all Competency Matrix calculations/gates and all in-app occupational-safety controls/workflows from MVP to a later development phase. No competency requirement blocks Claim or Execution in MVP. Field safety management remains outside the application for MVP. | Do not build competency/safety modules or gates in MVP. This scope deferral does not waive applicable legal/company safety obligations or remove field controls. Record as an explicit residual operational risk and revisit before later safety-module scope. |
| POL-08 | Report Ticket verifier | Verifier is selected when the Ticket is created. Use the same verification flow as other work Tickets. | Verifier must be an authorized Supervisor. Changes/substitution require authorization and audit history. |
| POL-09 | Report recurrence | Automatic recurring Report Tickets. Timezone WITA; calendar every day; Ticket may be created at any time before its reporting period ends; missed schedule is skipped with no catch-up. Schedule owner is Ticket Creator; verifier is a Supervisor selected when the schedule/Ticket is configured. | Use versioned schedules and unique idempotency key by schedule + normalized reporting period. Scheduler creates independent Tickets only; it never claims, starts, verifies, or closes them. Define period boundaries and generation idempotency in `Asia/Makassar`. No catch-up/backfill for missed periods. |
| POL-10 | Automatic pending at calendar-day boundary | All claimed/in-progress work Tickets that remain unfinished at the change of WITA calendar date automatically transition to PENDING at 00:00 WITA. Normal work hours are 06:00–18:00; 18:00–00:00 is the completion/synchronization/pending-processing window. | Server-side, atomic, idempotent, auditable transition. End active Execution and release active Claim consistently while preserving Execution history. Do not change unclaimed QUEUED Tickets, already-PENDING Tickets, AWAITING_VERIFICATION, CLOSED, or CANCELLED Tickets. Preserve local unsynced evidence; late sync must not silently restore old active status and must enter explicit conflict reconciliation. Use a unique daily boundary key to prevent duplicate scheduler execution. |

## Single operational timezone

All business operations use **WITA / `Asia/Makassar`** as the only operational timezone:
- Display all user-facing timestamps and times in WITA.
- Compute calendar dates, 00:00 day boundaries, recurring Report periods, and date-based policy rules in `Asia/Makassar`.
- Ignore browser/device local timezone for business calculations.
- Persist timestamps as unambiguous UTC/epoch instants; convert explicitly to/from `Asia/Makassar` at application boundaries. This is a storage representation, not a second business timezone.
- Test devices configured to WIB, WITA, WIT, and UTC; business date and scheduler behavior must remain identical in WITA.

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
