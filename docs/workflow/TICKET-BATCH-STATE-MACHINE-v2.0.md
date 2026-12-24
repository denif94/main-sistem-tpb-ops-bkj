# Ticket and Mobilization Batch State Machine v2.0

| Field | Value |
|---|---|
| Document ID | PTTPB-WF-STATE-002 |
| Version | 2.0 |
| Status | Consolidated business/transaction baseline; final addenda supersede historical TBD items; technical validation pending |
| Depends on | PRD v2.0; Owner Decision Register |
| Build authorization | Not granted |

## 1. Separation of lifecycles

There are two independent state machines:

1. **Ticket lifecycle:** one work item, one canonical status, claim/execution ownership, evidence and verification.
2. **Mobilization Batch lifecycle:** one physical trip, PIC, trip events and optional Ticket membership.

Batch status never substitutes for Ticket status. Closing or cancelling a Batch must not close, cancel, verify, or otherwise rewrite Ticket status.

## 2. Canonical Ticket statuses

| Status | Meaning | Queue-visible | Field work allowed |
|---|---|---:|---:|
| QUEUED | Ready for authorized claim | Yes | Only after claim + Start |
| IN_PROGRESS | Active execution exists | No | Yes, including permitted offline progress |
| PENDING | Work deferred; no active claim/execution | Yes | Only after new claim + Start |
| AWAITING_VERIFICATION | Work submitted; awaiting selected Supervisor | No | No; read-only for Technician |
| REVISION | Returned by verifier for correction | Yes | Only after new claim + Start |
| CLOSED | Approved and completed | No | No |
| CANCELLED | Cancelled through authorized process | No | No |

No NEW or REJECTED status. READY_TO_SYNC, SYNC_FAILED, and CONFLICT_REVIEW are local client states, never canonical Ticket statuses.

## 3. Ticket transition matrix

| Current status | Command/event | Next status | Mandatory checks/effects |
|---|---|---|---|
| Not created | Create operational Ticket | QUEUED | Customer, controlled Work Location and free-text Vehicle ID required; online only; official reference allocated |
| Not created | Create Report Ticket | QUEUED | Customer required; Vehicle ID and Work Location absent/not required; online only |
| QUEUED | Claim | QUEUED | Online; active user/device; role/scope valid; no active claim; atomic claim record |
| PENDING | Claim | PENDING | Same checks as QUEUED; create new claim record |
| REVISION | Claim | REVISION | Same checks; revision reason/history retained |
| QUEUED/PENDING/REVISION | Start | IN_PROGRESS | Active claim; actor is assigned owner; no active execution; version check |
| IN_PROGRESS | Submit Pending | PENDING | Valid reason; required evidence/checklist; end execution and release claim atomically |
| IN_PROGRESS | Submit Completion | AWAITING_VERIFICATION | Required evidence/checklist valid; end execution and release claim atomically |
| AWAITING_VERIFICATION | Verify Approve | CLOSED | Effective selected Supervisor/PIC authorized; record verifier, timestamp, version and audit |
| AWAITING_VERIFICATION | Verify Return | REVISION | Effective verifier authorized; controlled revision reason required; retain prior evidence and history |
| QUEUED/PENDING/REVISION | Cancel | CANCELLED | Online; authorized cancellation actor; mandatory reason; release active claim if present |
| IN_PROGRESS | Cancel | CANCELLED | Online authorized stop/recovery; end execution and release claim atomically; mandatory reason |
| AWAITING_VERIFICATION | Cancel | CANCELLED | Online authorized cancellation; invalidate pending verification action; preserve submitted evidence |
| CLOSED/CANCELLED | Ordinary mutation | No transition | Terminal; only explicitly authorized audited correction/recovery may alter canonical state |

A Ticket is not CLOSED when field work ends. It becomes AWAITING_VERIFICATION and requires explicit Supervisor/PIC approval.

## 4. Claim and execution are separate records

### 4.1 Claim lifecycle

| Claim state | Meaning |
|---|---|
| ACTIVE | One user currently owns the right to start/continue this Ticket |
| RELEASED | Ownership ended normally or by authorized release |
| SUPERSEDED | Reassigned through an authorized audited operation |

Rules:
- Maximum one ACTIVE claim per Ticket.
- Claim does not change Ticket status.
- Claim is online-only.
- No automatic expiry.
- Submit Pending, Submit Completion, and authorized cancellation release claim atomically.
- Pending and Revision require a new claim before work resumes.
- Team membership does not grant execution rights to another user's claim.
- Superuser force release requires reason, audit, and preservation of unsynced evidence as a conflict.
- A claimed but unstarted Ticket is still a claim and must be handled explicitly before Batch close.

### 4.2 Execution lifecycle

| Execution state | Meaning |
|---|---|
| ACTIVE | Assigned Technician has started work |
| ENDED | Work was submitted Pending/Completion or stopped through authorized cancellation/recovery |

Rules:
- Maximum one ACTIVE execution per Ticket.
- Start requires an ACTIVE claim and the same assigned Technician.
- Only the execution owner may submit progress/completion through normal flow.
- Submit Pending/Completion ends execution.
- No silent transfer while execution is ACTIVE.

## 5. WITA daily Pending transition

At 00:00 Asia/Makassar, a scheduled idempotent system job processes unfinished claimed/started Tickets:

| Before boundary | After boundary | Required side effects |
|---|---|---|
| IN_PROGRESS with active execution/claim | PENDING | End execution; release claim; set reason AUTO_PENDING_DAY_BOUNDARY; increment version; append SYSTEM event/receipt |
| QUEUED with active claim but not started | PENDING | Release claim; set reason AUTO_PENDING_DAY_BOUNDARY; increment version; append SYSTEM event/receipt |
| QUEUED without active claim | QUEUED | No change |
| PENDING | PENDING | No change |
| AWAITING_VERIFICATION | AWAITING_VERIFICATION | No change |
| REVISION without active claim | REVISION | No change |
| CLOSED/CANCELLED | unchanged | No change |

The job must be safe to retry. It must not create duplicate events or receipts. Batch membership remains unchanged and the Batch remains open until its PIC/Supervisor closes it. The same 00:00 WITA boundary orchestrator runs Pending transitions before recurring Report generation; report snapshots reflect the post-Pending period-close state.

## 6. Mobilization Batch states

| State | Meaning | Can add Ticket? |
|---|---|---:|
| OPEN | Trip created, not yet departed | Yes |
| IN_PROGRESS | Physical trip underway | Yes |
| RETURNING | Return leg has begun | No |
| CLOSED | Physical trip ended and closure recorded | No |
| CANCELLED | Trip cancelled with disposition recorded | No |

### 6.1 Batch transition matrix

| Current state | Command | Next state | Guard/effect |
|---|---|---|---|
| Not created | Create Batch | OPEN | One Customer + exact Work Location; creator default PIC; online; official Batch reference |
| OPEN | Start Mobilization | IN_PROGRESS | Authorized PIC/Supervisor; record trip start |
| OPEN | Cancel Batch | CANCELLED | Authorized actor; reason and Ticket dispositions |
| OPEN | Add Ticket | OPEN | Customer and exact Work Location match; eligible membership; authorized actor |
| IN_PROGRESS | Add Ticket | IN_PROGRESS | Same checks; not yet RETURNING |
| IN_PROGRESS | Start Return | RETURNING | Authorized PIC/Supervisor; record return event |
| IN_PROGRESS | Cancel Batch | CANCELLED | Authorized actor; reason and trip termination/disposition |
| RETURNING | Close Batch | CLOSED | Physical return recorded; no active Ticket execution; all claimed-but-unstarted Tickets dispositioned |
| RETURNING | Cancel Batch | CANCELLED | Authorized actor; reason and final trip disposition |
| CLOSED/CANCELLED | Ordinary command | No transition | Terminal; next physical visit requires a new Batch |

### 6.2 Membership rules

- Claim and membership are separate.
- A claimed Ticket may remain outside any Batch.
- A Batch may contain only Tickets matching its Customer and exact Work Location.
- A Ticket may have at most one active Batch membership.
- Additions are allowed only while Batch is OPEN or IN_PROGRESS.
- A Ticket in Pending or Awaiting Verification may remain a member while Batch closes if no active execution remains.
- A claimed but unstarted Ticket must be detached/released/dispositioned before Batch close.
- Closing/cancelling Batch ends membership history, not Ticket status.
- Cancelling Batch does not automatically cancel member Tickets.
- Membership never grants another Technician authority to execute a Ticket.

## 7. Queue and recommendation contract

Queue states: REVISION, QUEUED, PENDING.

Filters:
- One Filter control.
- Optional Customer only.
- No free-text search or status filter.
- Page size 10, keyset pagination.
- Location scope always enforced server-side.
- Report Tickets without Work Location are visible only through matching active Customer scope.

Ordering:
1. REVISION first.
2. Oldest created time.
3. Stable Ticket ID. No additional priority/overdue sort is applied in the accepted UI v2 direction.

Recommendation:
- Optional and user-triggered after first successful claim.
- Same Customer and exact Work Location.
- Eligible candidates revalidated at selection.
- User selects none, some, or all.
- No auto-claim.
- No competency-matrix gate.

## 8. Verification and revision

- Supervisor/verifier is selected at Ticket creation.
- Completion submission moves Ticket to AWAITING_VERIFICATION.
- Approve → CLOSED.
- Return → REVISION with one controlled reason: Wrong Setting; Wrong Parts; Detail incomplete; Fake Documentation.
- No REJECTED state.
- Evidence is reviewed directly; no automatic image/photo scoring.
- Verifier action is online-only and audited.
- Whether self-verification is prohibited for all roles beyond the explicit Technician restriction must be resolved before permission matrix freeze.

## 9. Transaction invariants

Every command must enforce and test:
- entity current status permits the command;
- actor active, session/device valid;
- role capability and effective location scope;
- claim/execution/PIC relationship;
- expected entity version;
- idempotency key and payload hash;
- required fields/reasons/evidence;
- atomic entity mutation + history event + receipt;
- no duplicate active claim/execution/membership;
- local unsynced payload preserved on conflict.

## 10. Historical pre-finalization open items (superseded)

The following list records the state before final decisions. It is retained for audit context only; the binding final addendum below resolves these items. Do not treat this list as current open decisions.

The following are not inferred from legacy Group-stage documentation:
- exact names/order of the six individual Ticket work stages and the two physical Mobilization Batch activities;
- whether physical-trip stages require photos, odometer, GPS or other evidence;
- per-work-type photo checklist and minimum image quality/size;
- final cancellation roles and approval rules;
- exact queue urgent-vs-overdue comparator.

These must be finalized in the stage/evidence specification and decision register before API and UI freeze.

**End of Ticket and Batch State Machine v2.0**


## Binding Workflow Addendum (2026-12-24)

The following final decisions supersede the “Items intentionally not frozen” list above:
- Six Ticket stages: Work Preparation; Arrival & Pre-Work Inspection; Initial Condition & Device Identification; Work Execution; Functional Testing & Validation; Final Documentation & Handover.
- Two Batch activities: Outbound Mobilization and Return Mobilization.
- Each operational Ticket stage requires its stage-specific photo evidence; Report Ticket uses source/document evidence and requires a final output file.
- Batch evidence is one outbound and one return-arrival photo. No GPS tracking or odometer is collected.
- At WITA date boundary, AWAITING_VERIFICATION remains unchanged. IN_PROGRESS and claimed-but-unstarted QUEUED transition to PENDING with claim/execution release; Batch remains open and membership unchanged.
- Ticket cancellation is a Superuser-executed online command only; other roles may submit a cancellation request with a reason.
- The selected Supervisor must be independent of the Ticket creator and execution owner. No self-verification.
See [Work Stage/Evidence v1.0](WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md) and [Final Decisions v1.0](../readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md).



## Cancellation Visibility and Deletion

- CANCELLED Tickets remain visible in the authorized Closed/History list with status CANCELLED.
- No application UI or API hard-delete operation exists for Tickets.
- Permanent deletion is database maintenance only, outside normal workflows, and subject to retention, backup, legal/company policy and audit.

