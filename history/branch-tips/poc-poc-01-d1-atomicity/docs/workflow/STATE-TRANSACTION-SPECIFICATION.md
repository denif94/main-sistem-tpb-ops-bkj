> **HISTORICAL / SUPERSEDED.** This transaction specification predates the current Ticket-centric model and owner policy decisions dated 2026-12-24. It is not operative workflow authority. Use WITA for all business times; claimed unfinished QUEUED and IN_PROGRESS Tickets become PENDING at 00:00 WITA; AWAITING_VERIFICATION remains unchanged; Batch closure stays PIC/Supervisor-controlled; competency and safety workflows are out of MVP scope. Do not implement the old Group-level state model below.

> **HISTORICAL / SUPERSEDED.** This transaction specification predates the current Ticket-centric model and owner policy decisions dated 2026-12-24. It is not operative workflow authority. Use WITA for all business times; claimed unfinished QUEUED and IN_PROGRESS Tickets become PENDING at 00:00 WITA; AWAITING_VERIFICATION remains unchanged; Batch closure stays PIC/Supervisor-controlled; competency and safety workflows are out of MVP scope. Do not implement the old Group-level state model below.

> **HISTORICAL / SUPERSEDED DOCUMENT — RECONCILIATION REQUIRED.** This document predates the current Ticket-centric redesign and may contain Ticket Group, Group Claim, Processor Lock, or Group-level workflow assumptions. It is retained for traceability and may be reused only after each section is reconciled with the [Consolidated Engineering Baseline v1.0](../architecture/PT-TPB-CONSOLIDATED-BASELINE-v1.0.md). It is not current implementation authority or production approval.

# State & Transaction Specification — PT TPB Operational Management System

| Metadata | Value |
|---|---|
| Document ID | PTTPB-STATE-001 |
| Version | 0.2 |
| Status | Workflow baseline |
| Depends on | `/PRD.md`, Architecture Specification, Permission Matrix |

## 1. State Model Overview

The system must keep three independent state layers:

1. **Ticket Status** — operational state of the work item.
2. **Processor Ownership/Lock** — who currently owns the right to execute the Ticket.
3. **Local Sync Status** — whether local offline events have reached and been accepted by the server.

Do not combine these into one status field.

### Ticket Status Values
- Queued
- In Progress
- Pending
- Revision
- Awaiting Verification
- Closed
- Cancelled

### Group Lifecycle Values
- Active
- Operationally Completed
- Fully Closed

### Visibility State
- Visible
- Soft Deleted

Soft Deleted is not a Ticket operational status.

### Local Sync Status
- Local Only
- Pending Sync
- Syncing
- Synced
- Conflict
- Failed

## 2. Ticket State Diagram

```mermaid
stateDiagram-v2
  [*] --> Queued
  Queued --> InProgress: Start Working
  InProgress --> Pending: Set Pending
  Pending --> InProgress: Explicit rework selected + Start Working
  InProgress --> AwaitingVerification: Submit + automatic validation passes
  AwaitingVerification --> Closed: PIC accepts
  AwaitingVerification --> Revision: PIC rejects with reason
  Revision --> InProgress: Rework starts
  InProgress --> Cancelled: Superuser cancels
  Queued --> Cancelled: Superuser cancels
  Pending --> Cancelled: Superuser cancels
  Revision --> Cancelled: Superuser cancels
  AwaitingVerification --> Cancelled: Superuser cancels
  Closed --> [*]
  Cancelled --> [*]
```

A formal release before work starts does not change Ticket Status. It releases Batch/ownership only. A formal release after work has started requires unfinished work to be set Pending with a mandatory reason.

## 3. Ticket Transition Table

| Current State | Event | Next State | Actor / Guard | Side Effects |
|---|---|---|---|---|
| — | Create Ticket | Queued | Any Active user; online | Allocate Ticket Number; audit |
| Queued | Batch Claim | Queued | Authorized Processor; online | Assign Group Batch ownership; no Ticket status change |
| Queued | Start Working | In Progress | Current Batch owner; server-acknowledged Processor Lock already acquired online | Confirm existing lock; no offline lock creation |
| In Progress | Add progress | In Progress | Current Processor | Append stage event/evidence |
| In Progress | Set Pending | Pending | Current Processor or Superuser | Mandatory reason; release lock; retain progress |
| Pending | Select for rework + Start Working | In Progress | Authorized Processor; explicit selection | Acquire lock; resume from last valid stage |
| In Progress | Submit completion | Awaiting Verification | Current Processor; automatic validation passes | Release lock; record submission |
| Awaiting Verification | PIC accepts | Closed | Effective PIC/substitute; Superuser self-verification requires reason | Record verification; set Closed timestamp |
| Awaiting Verification | PIC rejects | Revision | Effective PIC/substitute; reason and rejected items required | Reopen only rejected items; release any lock |
| Revision | Start rework | In Progress | Authorized Processor | Acquire lock; retain accepted stages/evidence |
| Any not Closed/Cancelled | Cancel | Cancelled | Superuser; mandatory reason | Release lock; preserve all history |
| Closed | Normal workflow event | No change | Denied | Closed immutable in normal workflow |
| Cancelled | Stale offline event | Cancelled | Sync service | Preserve local event as conflict; never resurrect |

### Additional Rules
- Ticket status transitions are server-validated.
- Offline status changes are proposals until accepted by server sync.
- Closed and Cancelled are terminal in normal workflow.
- Fully Closed Group is not reopened by normal workflow. Any exceptional correction is Superuser-only, reasoned, and audited.

## 4. Processor Ownership and Lock State

Ownership/lock states:
- Unclaimed
- Batch Claimed
- Ticket Locked
- Released
- Transferred

Rules:
1. Batch Claim assigns the Group Batch; it does not automatically change each Ticket to In Progress.
2. Start Working on a Ticket creates its Processor Lock.
3. Enforce at most one active lock per Ticket.
4. Lock persists through logout, app closure, or network loss.
5. Pending, completion submission, formal release, transfer, or Superuser intervention releases/moves the lock.
6. User may release own Ticket online.
7. Superuser may release to queue or transfer directly Technician A → Technician B.
8. Every ownership transition records actor, old/new Processor, time, reason, and source.
9. If no Ticket in Batch has started, entire Batch may be released with Ticket statuses unchanged.
10. If work has started, every unfinished Ticket must first be set Pending with reason; completed Tickets remain unaffected.
11. Superuser may release/transfer while old Processor is offline. Old local data remains preserved as Offline Pending Data and must not overwrite new Processor's work on sync.

## 5. Batch Claim Transaction

### Preconditions
- Request is online.
- User account/session active.
- User has Claim permission and location scope.
- Group is eligible for batch claim.
- No conflicting active Batch owner exists, except authorized Superuser intervention.
- Pending Tickets are explicitly selected for rework.
- Revision Tickets are included for rework.
- Closed and Awaiting Verification Tickets remain read-only.

### Atomic Transaction
1. Lock Group row/claim resource.
2. Validate user and Group scope.
3. Check active Batch ownership.
4. Create Batch record.
5. Create Batch Item for every Ticket in Group, with explicit Pending selection flag.
6. Set Batch owner.
7. Append audit event.
8. Commit.

If any required step fails, rollback the entire Batch Claim. Do not partially claim a Group.

## 6. Start Working Transaction

Preconditions:
- Ticket belongs to current active Batch.
- Ticket is Queued, selected Pending, or Revision.
- User is current Batch owner or authorized Superuser.
- No active Processor Lock exists.

Atomic steps:
1. Lock Ticket row.
2. Recheck current status and Batch ownership.
3. Insert active Processor Lock.
4. Set Ticket In Progress.
5. Append Processor History and Audit.
6. Commit.

Concurrent Start Working requests: exactly one succeeds; others receive a conflict response.

## 7. Pending Transaction

Preconditions:
- Ticket is In Progress.
- Actor is current Processor or Superuser.
- Reason selected from approved list; Other requires description.

Atomic steps:
1. Lock Ticket.
2. Validate status and ownership.
3. Record Pending History.
4. Set Ticket Pending.
5. Release active Processor Lock.
6. Preserve progress/evidence.
7. Recalculate Group lifecycle.
8. Append Audit.
9. Commit.

On resume, continue from last valid stage; do not force the user to repeat accepted stages.

## 8. Completion Submission and Validation

Preconditions:
- Ticket In Progress.
- Current Processor submits.
- All required stage events and evidence uploaded/accepted.
- Work-type-specific fields complete.
- Maintenance Repair Action and replacement decision complete.
- Old/new identity evidence exists for selected replacement components.

Validation:
- Installation/Dismantle: Vehicle ID, SN/IMEI, GSM, Unit ID evidence as applicable.
- Maintenance: Repair Action required; explicit No Replacement or Replacement Parts selection.
- Module replacement: old/new SN or IMEI evidence.
- GSM replacement: old/new GSM evidence.
- Feature Addition: configured feature/action requirements.
- Photo evidence: JPEG, <=960×960, <=1MB, private storage, upload verified.

Atomic steps:
1. Validate Ticket current state/version and Processor Lock.
2. Validate required fields and evidence.
3. If invalid, reject submission and return missing checklist; status remains In Progress.
4. If valid, set Awaiting Verification.
5. Release Processor Lock.
6. Record submitted version and audit event.
7. Notify effective PIC.
8. Commit.

Offline completion remains Pending Sync until accepted by server. It does not become official Awaiting Verification before successful server validation.

## 9. Verification Transaction

### Accept
Preconditions:
- Ticket Awaiting Verification.
- Actor is effective PIC or substitute.
- If Superuser verifies own work, mandatory reason.
- No prior accepted verification for current submitted version.

Atomic steps:
1. Lock Ticket.
2. Revalidate status and effective verifier.
3. Insert verification decision CLOSE.
4. Set Ticket Closed and closed_at.
5. Recalculate Group lifecycle.
6. Record audit.
7. Commit.

### Return to Revision
Preconditions:
- Ticket Awaiting Verification.
- Actor is effective PIC/substitute.
- Reason and rejected stage/evidence checklist supplied.

Atomic steps:
1. Lock Ticket.
2. Revalidate status and verifier.
3. Insert Revision History and Revision Items.
4. Set Ticket Revision.
5. Preserve accepted evidence and prior submission.
6. Recalculate Group lifecycle.
7. Record audit.
8. Commit.

## 10. Group Lifecycle Rules

### Active
Group is Active when it has work requiring execution/rework, or a previously Operationally Completed Group is reopened by selected Pending rework.

### Operationally Completed
All Tickets must be operationally completed or Pending, Return Mobilization must be complete, and no Ticket may be Cancelled.

Awaiting Verification Tickets may exist while Group is Operationally Completed. Operationally Completed does not mean every Ticket is Closed.

### Fully Closed
Every Ticket in the Group must be Closed or Cancelled. A Group containing only Cancelled Tickets becomes Fully Closed, not Operationally Completed.

### Recalculation
Recalculate Group lifecycle after:
- Ticket status transition;
- Ticket moved between Groups;
- Group cancellation;
- Return Mobilization completion;
- Pending Ticket selected and restarted.

A Pending Ticket selected for rework and started again reopens Group lifecycle to Active. Return Mobilization must be completed again before Operationally Completed.

A Group with any Cancelled Ticket cannot be Operationally Completed. It may become Fully Closed only when all Tickets are Closed or Cancelled.

## 11. Pending Ticket Group Transfer

Preconditions:
- Ticket is Pending.
- Actor is PIC with transfer authority or Superuser.
- Destination Group exists and is eligible.
- Customer must remain the same.
- Location and Work Type may differ.
- Ticket Number remains unchanged.

Atomic steps:
1. Lock Ticket, source Group, and destination Group.
2. Validate Customer equality and Ticket Pending status.
3. Record old Group, new Group, old PIC, new PIC, actor, time, reason.
4. Move Ticket to destination Group.
5. Adopt destination Group PIC.
6. Preserve progress/evidence and Ticket Number.
7. Recalculate both Group lifecycles.
8. Notify old/new PIC as applicable.
9. Append audit and commit.

If source Group now contains only completed Tickets and satisfies lifecycle rules, recalculate it accordingly.

## 12. Group Cancellation Transaction

Only Superuser; mandatory reason.

Atomic steps:
1. Lock Group and all eligible Ticket rows.
2. Snapshot current statuses.
3. Exclude Closed and already Cancelled Tickets.
4. Set every other Ticket to Cancelled.
5. Release all Processor Locks and active Batch ownership as applicable.
6. Preserve progress, photos, and Processor history.
7. Record one Group cancellation event and per-Ticket outcomes.
8. Recalculate Group lifecycle.
9. Notify PIC.
10. Commit all or rollback all.

A stale offline event cannot reverse cancellation.

## 13. Soft Delete and Restore

Soft Delete is a visibility transaction, not an operational status transition.

### Ticket Soft Delete
- Superuser only.
- Mandatory reason.
- In Progress requires confirmation and Processor Lock release.
- Ticket is hidden from normal operational views and appears in Deleted Tickets.
- Preserve all data, photos, progress, audit, and offline pending data.

### Group Soft Delete
- Superuser only.
- Hides every Ticket in Group.
- Individual Ticket may be restored; restored Ticket becomes visible while Group remains Soft Deleted and other Tickets remain hidden.

### Restore
- Superuser only.
- Restore original Ticket status/history.
- Record actor, time, reason, old/new visibility, and relationship.
- Never create a new Ticket Number or reset workflow history.

## 14. Offline Sync Transaction and Conflict Rules

### Event Processing
For each event:
1. Authenticate sync identity and device/session.
2. Check immutable event ID; if already processed, return previous result.
3. Validate actor and entity references.
4. Validate current server status, ownership, and entity version.
5. Apply safe append-only events.
6. Preserve conflicts without destructive overwrite.
7. Store result and audit metadata.
8. Return server version and event outcome.

### Conflict Precedence
| Conflict | Authoritative outcome |
|---|---|
| Duplicate event delivery | First accepted result; later delivery idempotent |
| Server Cancelled vs local progress | Server Cancelled; local data retained as conflict |
| Server release/transfer vs old Processor local work | New server ownership; old local data retained for reconciliation |
| Account deactivated vs pending sync | Hold for Superuser recovery; do not reactivate |
| Device identity collision | Reject automatic merge; Superuser resolves |
| Non-conflicting evidence append | Accept if authorization and Ticket state still permit |
| Conflicting status changes | Server state remains authoritative; preserve local proposal |

Never silently delete local events, silently overwrite server data, or resurrect Cancelled Tickets.

## 15. Group and Ticket Stage Scope

Eight named stages from PRD:
1. Waiting for Pickup
2. Pickup Arrived / Mobilization
3. Arrived at Vehicle Location
4. Start Work
5. Job Documentation
6. Finish Work
7. Return Mobilization
8. Arrived at Pickup Point

Authoritative scope allocation, prerequisites, evidence, offline rules, and lifecycle effects are defined in `STAGE-DICTIONARY.md`. That document supersedes this earlier open item. The mapping is: Group-level stages 1, 2, 7, and 8; Ticket-level stages 3, 4, 5, and 6.
- stage code/name;
- scope (Group or Ticket);
- required predecessor;
- whether photo is mandatory;
- role allowed to record;
- offline allowed;
- validation rule;
- effect on Group/Ticket lifecycle.

The Stage Dictionary is owner-approved and normative for implementation.

## 16. Notification State and Schedule

Notification states: Unread, Read, Archived/Hidden (personal visibility only).

MVP notification types:
1. Verification reminder to PIC.
2. PIC change to old/new PIC.
3. Cancellation to PIC.
4. Master Data attention to Superuser.

Verification reminder repeats every 24 hours while Awaiting Verification. Stop when Ticket leaves Awaiting Verification. Read/hidden state does not alter Ticket state or delete audit history.

## 17. Device Lifecycle Transactions

### Install
1. Ticket reaches valid completion and is Closed.
2. Create provisional device record with Ticket Number, Customer, Installation Date, Vehicle ID.
3. Superuser adds remaining identity details from evidence.
4. Validate uniqueness and Customer/Location eligibility.
5. Activate device and open Installation Period.
6. Audit.

### Maintenance Identity Change
1. Closed maintenance Ticket with Replacement Parts triggers notification.
2. Superuser reviews old/new identity evidence.
3. Close old identity period and insert new identity period/value.
4. Enforce global active uniqueness by identity type.
5. Update Master Data and audit.
6. No automatic Master Data mutation by Technician sync.

### Dismantle
1. Only Active device with open Installation Period.
2. Valid Dismantle Ticket.
3. Record Dismantle Transaction.
4. Close Installation Period.
5. Set device Nonactive and Dismantle Date.
6. Preserve identity and history.

### Reinstall Same Physical Device
1. Existing device record is Nonactive with closed prior period.
2. Validate identity availability.
3. Reactivate same device record.
4. Create new Installation Period.
5. Preserve previous period and dismantle transaction.

## 18. Transaction Failure and Retry Rules

- Any multi-record state transition must commit all-or-nothing.
- Client retries use same idempotency key.
- Server returns prior result for duplicate idempotency key.
- Deadlock/serialization failures may be retried with bounded backoff.
- Business validation errors are not retried automatically.
- If network fails after server commit but before response, client retries same event ID and receives prior result.
- If file upload succeeds but metadata transaction fails, file remains in temporary/orphan state for cleanup; never mark evidence valid until metadata and checksum verification succeed.
- If database transaction fails, do not report success to client.

## 19. State/Transaction Acceptance Tests

1. Two users concurrently claim same Group: only one succeeds.
2. Two users concurrently Start Working same Ticket: only one lock succeeds.
3. Batch Claim does not change Ticket status.
4. Release before work retains status.
5. Release after work requires Pending reason.
6. Pending resume continues from last valid stage.
7. Revision reopens only rejected items.
8. Completion with missing evidence is blocked.
9. PIC can Close or return Revision; Technician cannot self-close.
10. Superuser self-verification requires reason.
11. Group Operationally Completed may contain Awaiting Verification and Pending Tickets but no Cancelled Ticket.
12. Group Fully Closed requires all Tickets Closed/Cancelled.
13. Selected Pending rework reopens Group and requires return mobilization again.
14. Group cancellation excludes Closed Tickets and is atomic.
15. Soft Delete Group hides all; individual restore leaves remaining hidden.
16. Stale offline event cannot resurrect Cancelled Ticket.
17. Offline old Processor data cannot overwrite new Processor work after server transfer.
18. Duplicate offline event is processed once.
19. Identity uniqueness collision is rejected under concurrent writes.
20. Device cannot have two open Installation Periods.
21. Dismantle is blocked for Pending Validation or Nonactive device.
22. Reinstallation reuses same device record and creates a new period.

**End of State & Transaction Specification**


## 20. Owner Decision Update — Ticket Lock and Stage Execution

- A Ticket must obtain an acknowledged server-side Processor Lock while online before any offline work/progress/evidence for that Ticket is permitted.
- Offline mode may append progress only under the already acknowledged lock; it cannot create, renew, or transfer a server lock.
- If lock acquisition cannot be confirmed, the Ticket cannot enter Start Work or accept offline work. It remains queued/claimed as appropriate until online lock confirmation.
- One Ticket represents one physical device. GPS and Dashcam work on the same vehicle are separate Tickets.
- Stage Dictionary is normative and must be used by UI, API validation, transaction rules, and acceptance tests.
