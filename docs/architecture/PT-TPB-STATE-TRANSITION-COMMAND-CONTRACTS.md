> **HISTORICAL / NON-CANONICAL — DO NOT IMPLEMENT FROM THIS FILE.** Retained for audit trail and historical context only. Active authority: `AI-START-HERE.md`, `docs/readiness/INDEX.md`, `docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md`, and canonical files listed in `docs/readiness/REPOSITORY-DOCUMENT-REGISTER-v1.0.md`. If this file conflicts with those sources, this file is superseded.

**SUPERSEDED DRAFT — NOT CURRENT STATE-MACHINE AUTHORITY.** This draft contains older Team/Competency, dispatch, Batch, and cancellation assumptions. Use [Ticket/Batch State Machine v2.0](../workflow/TICKET-BATCH-STATE-MACHINE-v2.0.md) and [Decision Register](../readiness/OPEN-DECISIONS-AND-ASSUMPTIONS.md).

# PT TPB Operational System — State-Transition Matrix & Command Contracts

**Document status:** Draft v0.1 — normalized behavior contract; not implementation approval  
**Date:** 2026-12-22  
**Branch:** `architecture/pttpb-redesign-stage-1`  
**Prerequisites:** Final Business Rules and audited ERD/Data Dictionary  
**Scope:** Canonical state transitions, authorization guards, command request/result contracts, idempotency, and sync conflict behavior. No DDL, application code, hosted D1 test, production change, or KKH change.

---

## 1. Contract principles

1. Clients issue commands; they never patch canonical status/ownership fields directly.
2. Server validates actor, role, effective Work Location scope, team membership, competency policy, current state, expected version, and idempotency.
3. All timestamps that determine canonical order are server-generated. Client timestamps are informational only.
4. A command is atomic for one business entity and its mandatory events/receipt. Multi-Ticket claim is a collection of independent per-Ticket commands/outcomes, not one all-or-nothing transaction.
5. Every mutating command includes a unique `command_id`, authenticated actor/device context, and expected entity version where an entity already exists.
6. Same `command_id` + same payload hash returns the original result. Same ID + different payload hash is rejected as `IDEMPOTENCY_KEY_REUSED`.
7. A stale version never silently overwrites newer state. Return a conflict with canonical state/version and preserve the local work package.
8. D1 is canonical for claim, execution, Batch, Ticket status, verification, cancellation, and authorization.
9. Offline work is a local draft/outbox command only. `READY_TO_SYNC` is not a canonical Ticket status.
10. No global change-sequence row is selected in this draft. Sync feed strategy must be benchmarked separately.

## 2. Ticket state-transition matrix

Canonical Ticket states:
- `QUEUED`
- `IN_PROGRESS`
- `PENDING`
- `AWAITING_VERIFICATION`
- `REVISION`
- `CLOSED`
- `CANCELLED`

| Current state | Command | Next state | Required guard | Claim/execution effect |
|---|---|---|---|---|
| Not created | `CreateTicket` | QUEUED | Active Customer + Work Location pair; valid type/priority; actor authorized for location | No claim or execution |
| QUEUED | `ClaimTicket` | QUEUED | Actor is eligible Technician; no active claim; scope valid | Create ACTIVE claim |
| QUEUED | `DispatchTicket` | QUEUED | Supervisor scope; named Technician active, eligible, scoped, and skill-qualified where configured | Create ACTIVE claim assigned to Technician; record Supervisor actor |
| QUEUED | `StartWork` | IN_PROGRESS | Active claim; actor equals assigned Technician; no active execution; expected Ticket/claim versions valid | Create active execution |
| PENDING | `ClaimTicket` / `DispatchTicket` | PENDING | Same eligibility/authorization rules as QUEUED | Create ACTIVE claim |
| PENDING | `StartWork` | IN_PROGRESS | Active claim; actor equals assigned Technician; no active execution | Create active execution |
| IN_PROGRESS | `SubmitPending` | PENDING | Active execution; expected versions; reason/evidence policy satisfied | End execution and release active claim |
| IN_PROGRESS | `SubmitCompletion` | AWAITING_VERIFICATION | Active execution; completion evidence valid | End execution and release active claim |
| AWAITING_VERIFICATION | `VerifyTicket(approve)` | CLOSED | Authorized verifier; verifier distinct from executor where separation-of-duty policy requires; expected version | No active claim/execution; set closed timestamp |
| AWAITING_VERIFICATION | `VerifyTicket(reject)` | REVISION | Authorized verifier; rejection reason mandatory; evidence/notes according to policy | No active claim/execution; set revision reason |
| REVISION | `ClaimTicket` / `DispatchTicket` | REVISION | Eligible Technician/Supervisor; location scope and configured skill policy pass | Create ACTIVE claim |
| REVISION | `StartWork` | IN_PROGRESS | Active claim; assigned Technician; no active execution | Create active execution |
| QUEUED / PENDING / REVISION | `CancelTicket` | CANCELLED | Authorized role; reason; no active execution | Release active claim if present |
| IN_PROGRESS | `CancelTicket` | CANCELLED | Authorized cancellation/recovery path; active execution stopped/closed atomically; reason | End execution and release claim |
| AWAITING_VERIFICATION | `CancelTicket` | CANCELLED | Authorized role; reason; verification queue item invalidated atomically | No active claim/execution |
| CLOSED | Any ordinary command | — | Terminal | No change |
| CANCELLED | Any ordinary command | — | Terminal | No change |

**Important claim lifecycle rule:** Submit Pending and Submit Completion release the active claim at the same time the execution ends. A Pending Ticket or a Ticket returned to REVISION must be claimed again before work resumes. This avoids a hidden reservation that blocks the queue while no Technician is actively responsible.

**Separation of duties:** The baseline requires an authorized Supervisor/Verifier to approve or reject. Whether the verifier must always differ from the executor is a company control decision not finalized here. If no policy is supplied, the implementation should default to verifier role authorization and record both identities; it must not silently assume a stricter four-eyes rule.

### 2.1 Claim lifecycle (separate from Ticket status)

| Current claim | Command | Next claim state | Guard |
|---|---|---|---|
| None | Self-claim | ACTIVE | Ticket eligible; actor is assignee; no active claim |
| None | Supervisor dispatch | ACTIVE | Supervisor authorized; named assignee eligible |
| ACTIVE | Release claim | RELEASED | Claim owner or authorized Supervisor; reason |
| ACTIVE | Reassign | SUPERSEDED | Authorized Supervisor/Superuser; old/new assignee and reason recorded |
| ACTIVE | Submit Pending | RELEASED | Valid active execution and Ticket version |
| ACTIVE | Submit Completion | RELEASED | Valid active execution and Ticket version |
| ACTIVE | Cancel Ticket | RELEASED | Authorized cancellation; atomic with Ticket cancellation |
| RELEASED / SUPERSEDED | Any reuse | — | Historical record immutable; create a new claim row |

Claiming does not change Ticket status. It reserves responsibility before execution starts.

### 2.2 Execution lifecycle

| Current execution | Command | Next execution | Guard |
|---|---|---|---|
| None | Start Work | Active | Active claim; assigned Technician; Ticket QUEUED/PENDING/REVISION |
| Active | Submit Pending | Ended | Expected versions and valid reason/evidence |
| Active | Submit Completion | Ended | Completion package valid |
| Active | Cancel/force recovery | Ended | Authorized stop/recovery; reason and audit |
| Ended | Any reuse | — | Historical row immutable; new execution row on next Start Work |

An active execution is the only canonical processing lock. No independent Processor Lock table is created.

## 3. Mobilization Batch state-transition matrix

Canonical Batch states:
- `OPEN`
- `IN_PROGRESS`
- `RETURNING`
- `CLOSED`
- `CANCELLED`

| Current state | Command | Next state | Required guard | Event |
|---|---|---|---|---|
| Not created | `CreateBatch` | OPEN | Authorized creator; active Team; one Customer + Work Location; PIC eligible and scoped | BATCH_CREATED |
| OPEN | `AttachTicket` | OPEN | PIC/Supervisor; Ticket Customer + Work Location match; team/scope/skill compatibility; no active membership elsewhere | TICKET_ATTACHED |
| OPEN | `StartMobilization` | IN_PROGRESS | PIC or authorized Supervisor; valid origin; expected version | STARTED |
| IN_PROGRESS | `AttachTicket` | IN_PROGRESS | Same attach guards; physical trip still operational; no RETURNING event | TICKET_ATTACHED |
| IN_PROGRESS | `StartReturn` | RETURNING | PIC or authorized Supervisor; expected version | RETURN_STARTED |
| RETURNING | `CloseBatch` | CLOSED | Arrival at designated return point confirmed; no active Ticket execution; any claimed-but-not-started Ticket has explicit disposition | CLOSED |
| OPEN | `CancelBatch` | CANCELLED | PIC/Supervisor; reason; each claimed Ticket disposition explicit | CANCELLED |
| IN_PROGRESS | `CancelBatch` | CANCELLED | PIC/Supervisor; reason; actual return/termination milestone recorded, or documented safety exception | CANCELLED |
| RETURNING | `CancelBatch` | CANCELLED | PIC/Supervisor; reason and final trip disposition | CANCELLED |
| CLOSED / CANCELLED | Any ordinary command | — | Terminal; new physical trip requires a new Batch | — |

Batch cancellation does not cancel member Tickets. The command must include explicit per-Ticket dispositions for Tickets with active claims:
- `RETAIN_CLAIM` for rescheduling;
- `RELEASE_TO_QUEUE`;
- `REQUEST_TICKET_CANCELLATION` (a separate authorized Ticket cancellation command).

A Batch may close with member Tickets in PENDING, AWAITING_VERIFICATION, CLOSED, or CANCELLED states if no active execution remains. A claimed but not started Ticket must be detached/released or have an explicit retained-claim disposition before closure.

### 3.1 Batch membership transitions

| Current membership | Command | Next state | Guard |
|---|---|---|---|
| None | Attach Ticket | Active | Batch OPEN/IN_PROGRESS; Customer/Work Location match; team and authorization pass |
| Active | Detach Ticket | Detached | PIC/Supervisor; reason; execution not started unless approved exception |
| Active | Batch closes/cancels | Ended as BATCH_CLOSED/BATCH_CANCELLED | Same atomic Batch transaction records closing actor/time; membership history retained; Ticket status is unchanged |
| Detached | Reattach | New active membership row | New authorized attach command; compatible active Batch |

A Ticket may have at most one active membership across all Batches. A Ticket attached to a Batch may be executed only by its assigned Technician who is an active member of the Batch's Team and passes location/competency checks.

## 4. Command contracts

Common envelope for every mutating command:

```json
{
  "command_id": "opaque-unique-id",
  "command_type": "CommandName",
  "schema_version": 1,
  "actor_context": {
    "device_id": "registered-device-id"
  },
  "entity_id": "target-id",
  "expected_version": 12,
  "payload": {}
}
```

The authenticated user identity and role are derived from the validated session, not trusted from client payload. The server binds the actor to the command receipt. For create commands, `entity_id` and `expected_version` may be absent; the server generates the entity ID.

Standard success response:

```json
{
  "ok": true,
  "command_id": "same-command-id",
  "outcome": "ACCEPTED",
  "entity": {
    "id": "canonical-id",
    "version": 13,
    "status": "canonical-state"
  },
  "result": {}
}
```

Standard conflict/error response:

```json
{
  "ok": false,
  "command_id": "same-command-id",
  "outcome": "CONFLICT",
  "error_code": "STALE_VERSION",
  "retryable": false,
  "canonical": {
    "entity_id": "canonical-id",
    "version": 14,
    "status": "newer-server-state"
  },
  "preserve_local_payload": true
}
```

Never return raw SQL errors, stack traces, secrets, or internal authorization details. Error codes should be stable and non-revealing.

### 4.1 Ticket commands

| Command | Required payload | Success result | Key errors |
|---|---|---|---|
| `CreateTicket` | customer_id, work_location_id, ticket_type_id, priority, summary | ticket_id, ticket_ref, QUEUED, version, due_at (nullable server snapshot) | INVALID_LOCATION, CUSTOMER_LOCATION_MISMATCH, FORBIDDEN |
| `ClaimTicket` | none beyond Ticket ID/version | claim_id, assigned_to, claim version | NOT_ELIGIBLE, ALREADY_CLAIMED, FORBIDDEN, STALE_VERSION |
| `DispatchTicket` | assigned_to, reason_code | claim_id, assigned_to, assigned_by | ASSIGNEE_INELIGIBLE, SCOPE_DENIED, ALREADY_CLAIMED |
| `ReleaseClaim` | reason_code | released claim ID and Ticket version | NOT_CLAIM_OWNER, ACTIVE_EXECUTION, FORBIDDEN |
| `StartWork` | claim_id | execution_id, IN_PROGRESS, Ticket version | CLAIM_MISSING, WRONG_ASSIGNEE, EXECUTION_EXISTS, NOT_ELIGIBLE |
| `SubmitPending` | reason_code, structured_work_packet_ref, attachment_ids[] | PENDING, execution ended, claim released | EVIDENCE_INCOMPLETE, STALE_VERSION, EXECUTION_MISSING |
| `SubmitCompletion` | structured_work_packet_ref, attachment_ids[] | AWAITING_VERIFICATION, execution ended, claim released | EVIDENCE_INCOMPLETE, STALE_VERSION, EXECUTION_MISSING |
| `VerifyTicket` | decision=APPROVE/REJECT, reason_code when reject, evidence_refs[] | CLOSED or REVISION, canonical version | VERIFIER_FORBIDDEN, REASON_REQUIRED, INVALID_STATE |
| `ReassignTicket` | new_assigned_to, reason_code | old claim superseded, new active claim | ACTIVE_EXECUTION, ASSIGNEE_INELIGIBLE, FORBIDDEN |
| `CancelTicket` | reason_code | CANCELLED, active claim/execution released/ended | INVALID_STATE, FORBIDDEN, REASON_REQUIRED |

Ticket creation may remain online-only in the initial implementation. Offline Ticket creation is not implied by offline work drafting.

### 4.2 Recommendation and multi-claim commands

`GetTicketRecommendations` is a read operation, not a mutation:
- Trigger only after a successful first claim or explicit user refresh.
- Inputs: anchor_ticket_id, optional keyset cursor, page_size capped at 20.
- Server derives Customer, Work Location, actor scope, team eligibility, and configured skill rules from canonical records; client cannot widen scope.
- Candidate statuses are QUEUED, PENDING, and REVISION. REVISION is a distinct priority bucket shown ahead of ordinary QUEUED/PENDING candidates; within each bucket, urgent/overdue first, then oldest created time, then stable Ticket ID. Overdue is determined only from a non-null server-assigned Ticket `due_at`; it remains null until an approved SLA/deadline policy is configured.
- Returns eligible Ticket summaries and opaque next cursor; no separate COUNT query.
- No auto-claim.

`ClaimSelectedTickets` is a batch transport for independent per-Ticket ClaimTicket operations:
- Input: selected Ticket IDs (maximum is a transport safety limit to be defined; not the recommendation page size by implication).
- Server validates each Ticket independently and returns accepted/conflict/error result per Ticket.
- Idempotency is per item or uses stable child command IDs derived by the client; a retry must not duplicate claims.
- One contested Ticket must not roll back unrelated successful claims.
- User chooses none/some/all; unselected recommendations remain untouched.

### 4.3 Mobilization commands

| Command | Required payload | Success result | Key errors |
|---|---|---|---|
| `CreateBatch` | customer_id, work_location_id, team_id, optional pic_user_id, origin_code, return_point_code | batch_id, batch_ref, OPEN, PIC | TEAM_INELIGIBLE, LOCATION_MISMATCH, PIC_INELIGIBLE |
| `ChangeBatchPIC` | new_pic_user_id, reason_code | current PIC and Batch version | PIC_INELIGIBLE, FORBIDDEN, REASON_REQUIRED |
| `AttachTicket` | ticket_id | membership_id, Batch version | BATCH_NOT_ATTACHABLE, LOCATION_MISMATCH, TEAM_MISMATCH, ALREADY_ATTACHED |
| `DetachTicket` | ticket_id, reason_code, disposition=RETAIN_CLAIM/RELEASE_CLAIM | detached membership and disposition result | EXECUTION_ACTIVE, FORBIDDEN, REASON_REQUIRED |
| `StartMobilization` | origin_confirmation | IN_PROGRESS, event ID/time | INVALID_STATE, FORBIDDEN |
| `StartReturn` | return_confirmation | RETURNING, event ID/time | INVALID_STATE, FORBIDDEN |
| `CloseBatch` | return_arrival_confirmation, dispositions[] | CLOSED, event ID/time | ACTIVE_EXECUTION, UNRESOLVED_CLAIM, RETURN_NOT_CONFIRMED |
| `CancelBatch` | reason_code, per_ticket_dispositions[], return_or_termination_confirmation when departed | CANCELLED, event ID/time, per-Ticket outcomes | DISPOSITION_REQUIRED, RETURN_CONFIRMATION_REQUIRED, FORBIDDEN |

PIC changes require Supervisor authorization and reason. PIC is the accountable coordinator; PIC status does not confer Ticket execution ownership.

### 4.4 Device, attachment, and synchronization commands

| Command | Required payload | Contract |
|---|---|---|
| `RegisterDevice` | device metadata, user session | Create/reuse registered device record; no raw reusable secret stored |
| `RevokeDevice` | device_id, reason_code | Immediate server-side rejection of future commands from revoked device |
| `BeginAttachmentUpload` | entity reference, category, size, media type, content hash | Validate entity access and file policy; return short-lived upload authorization |
| `ConfirmAttachmentUpload` | attachment_id, object key, content hash, size | Verify object metadata/integrity; mark accepted; client may then clear local blob |
| `SyncTicketWorkPacket` | Ticket ID, expected Ticket version, packet schema version, ordered local events, attachment IDs | One Ticket per business submission; accepted/rejected/conflict outcome; local payload retained until ack |
| `PullChanges` | opaque cursor, scope token | Return bounded authorized deltas and next cursor; cursor advances only after client durably applies changes |

Do not assume the client can upload directly to R2 without a short-lived scoped authorization. Do not put permanent R2 credentials in the PWA.

## 5. Sync conflict and offline behavior

| Situation | Required result |
|---|---|
| Same command ID + same payload | Return original accepted result; no duplicate writes/events |
| Same command ID + different payload | Reject IDEMPOTENCY_KEY_REUSED |
| Network lost before server commit | Client retries same command ID |
| Server committed but response lost | Retry returns original receipt |
| Ticket reassigned while client offline | Reject stale submission; preserve local work as conflict artifact |
| Ticket cancelled while client offline | Reject canonical transition; preserve local work for authorized review |
| Batch closed/returning while client offline | Reject stale membership/lifecycle command; preserve local work |
| Attachment uploaded but metadata ack lost | Retry confirmation idempotently; verify hash/object before client deletes local copy |
| Device revoked | Reject future server mutations; local data remains subject to company security policy |
| Cursor expired/invalid | Rebootstrap only the user's authorized bounded scope; do not download full company DB |

Local client work states are UI/local-storage states, not server Ticket states:
`LOCAL_DRAFT`, `READY_TO_SYNC`, `SYNCING`, `SYNC_FAILED`, `CONFLICT_REVIEW`, `SERVER_ACKNOWLEDGED`.

## 6. Transaction and audit requirements

Each mutating command commits:
- canonical entity state/version changes;
- required active claim/execution/membership row changes;
- one or more meaningful event records;
- command receipt and original result;
- any required attachment metadata state.

These writes must be atomic within the business command. CloseBatch/CancelBatch must also end every remaining active membership row in the same transaction, using BATCH_CLOSED/BATCH_CANCELLED and the closing actor/time; Ticket status is unchanged. For multi-claim, each Ticket subcommand has an independent transaction/receipt.

Audit records include actor, action, entity, server timestamp, prior/new state where relevant, reason code for privileged overrides, command ID, and version. Idempotent retries do not duplicate audit events.

Do not write audit rows for page views, recommendation reads, or routine polling. Recommendation polling itself is prohibited by the business rules.

## 7. Unresolved inputs carried forward

These are not guessed in the contract:
1. Exact competency matrix and certification validation source.
2. Verifier separation-of-duty policy (must verifier differ from executor in all cases?).
3. Approved reason-code catalog for Pending, cancellation, reassignment, detach, and recovery.
4. Exact evidence required for each Ticket type and mobilization milestone.
5. Reference number format and allocation strategy.
6. Maximum multi-claim transport size (separate from recommendation page size of 20).
7. Command receipt retention and supported offline retry horizon.
8. Attachment size/type limits and photo compression.
9. Sync cursor strategy: entity-version feed versus partitioned/global sequence; benchmark writes and read amplification.
10. Exact role/scope inheritance rules for Manager and Superuser.

## 8. Acceptance gates before DDL

- Every business transition has one command and explicit authorization/state guard.
- Claim and execution lifecycles are independent and correctly released on Pending/Completion/Cancel/reassignment.
- Batch cancellation after departure cannot be recorded without return/termination confirmation or a documented safety exception.
- Active executor is assigned Technician and, if Ticket is in a Batch, an eligible member of the Batch Team with scope/skill authorization.
- Idempotency and stale-version conflicts preserve local data.
- Every state change/event/receipt transaction is rollback-safe under local fault injection.
- Query paths are bounded and candidate indexes are not blanket-created.
- Sync strategy does not introduce an unmeasured global write hotspot.
- Full-cycle local simulation meets 3.5M Rows Read / 70K Rows Written daily ceilings with reserve before any hosted D1 test.

**This contract draft does not authorize production deployment, KKH changes, PR merge, or paid services. A later user-authorized two-Ticket hosted smoke validates only one Submit Pending prototype command; it does not authorize broad hosted stress testing or production rollout.**
