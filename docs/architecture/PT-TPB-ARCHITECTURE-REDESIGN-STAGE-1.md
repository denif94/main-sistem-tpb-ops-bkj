# PT TPB Operational System — Architecture Redesign (Stage 1)

**Document status:** Draft v0.1 — architecture proposal, not approved for implementation  
**Date:** 2026-12-22  
**Branch:** `architecture/pttpb-redesign-stage-1`  
**Baseline:** `poc/poc-01-bug-hunt-hardening` (preserved; no merge)  
**Scope:** architecture and business invariants only; no application code, schema migration, hosted D1 test, production change, or KKH change.

## 1. Executive direction

The redesign changes the system from a query-driven model that repeatedly discovers operational eligibility by scanning Ticket rows into a **transactional state model with maintained operational summaries and command-based synchronization**.

The preferred candidate is:

- Modular monolith on the existing Cloudflare candidate stack: Pages/PWA, Workers API, D1 operational store, R2 attachments.
- Local IndexedDB as a bounded work cache and durable outbox, not a full replica of the company database.
- D1 remains the authoritative server state for ownership, authorization, canonical Ticket status, reference allocation, verification, and audit.
- Group summary fields are maintained transactionally whenever a child Ticket changes.
- Ticket ownership/processing lock is represented by one canonical active execution record on the Ticket (or a tightly coupled execution table), rather than maintaining multiple independently mutable lock representations.
- Reporting reads pre-aggregated read models or bounded snapshots; operational transactions do not run historical analytics.
- Synchronization exchanges commands/events and version deltas, not full database snapshots.

This is a candidate architecture. The next stage must prove its read/write cost and correctness through local Workers/D1-compatible simulations. No hosted D1 test is permitted while local host-like simulations miss the agreed target.

## 2. Non-negotiable constraints

1. Recurring service cost must remain Rp0. No paid plan, automatic upgrade, paid overage, or paid fallback.
2. Preserve data integrity, authorization, auditability, and recoverability even if that costs additional writes.
3. KKH is an independent live application and must not be changed or connected to this POC.
4. Use synthetic data for POC and simulation.
5. Preserve current POC branch and Draft PR; do not merge or migrate without explicit approval.
6. The application must support intermittent connectivity and bounded offline work.
7. Server remains authoritative for shared ownership and canonical status. Local completion is not server completion until accepted and acknowledged.
8. Do not assume future concurrent users increase by the same factor as Ticket volume.
9. Do not invent daily user counts for KKH, SK24J, P2H, or other modules; model them as scenario variables.
10. Internal daily D1 budget remains at or below 3.5 million Rows Read and 70,000 Rows Written for the complete system, leaving the planned 30% headroom against the Free limits.

## 3. Evidence driving the redesign

### 3.1 Observed hotspot

The supplied hosted Query Insights showed the Group Claim eligibility statement at 403.96 million Rows Read across 6,907 executions, approximately 58,493 Rows Read per execution. It represented approximately 98.3% of the reported 410.76 million total Rows Read in that dashboard window.

A local Workers D1-compatible simulation measured 2,003 Rows Read without the candidate Ticket group index and 105 with it, a 94.76% reduction for that one statement and fixture. This is local emulator evidence, not hosted D1 evidence and not a full-workflow result.

Even the prior illustrative projection after the index remained around 27.98 million Rows Read. That projection is not a forecast, but it establishes that an index-only strategy is insufficient.

### 3.2 Additional source-audit findings

- Group Claim uses multiple correlated predicates against Tickets, Claims, and Processor Locks.
- Ticket status and Processor Lock are represented separately and can become inconsistent if transitions do not release locks.
- Ticket/Group display references are allocated through shared sequence rows updated by insert triggers.
- Group cancellation touches Group, Ticket, claim, link, lock, and audit records.
- Group inspection performs multiple queries and returns unbounded Ticket detail.
- Some operations can report success despite zero state changes.
- The current POC schema is intentionally small and is not yet a complete production domain model.

## 4. Architecture principles

### 4.1 State is maintained, not rediscovered

For decisions that must be made frequently (claimable Group, active work count, awaiting verification count), maintain a small summary on the parent Group. Do not recalculate it by scanning every Ticket on each request.

The summary is authoritative operational state, not a disposable cache. Every child transition must update the Ticket and summary in the same atomic D1 batch.

### 4.2 One canonical representation per invariant

Avoid independently mutable duplicates of the same fact. In particular:
- A Ticket has one canonical current execution/owner state.
- A Group has one canonical active claim state.
- Ticket status and execution ownership transition together.
- Group summary counters are changed with the same transaction as the Ticket status.
- Audit/event history is append-only and does not become a second competing current-state store.

### 4.3 Commands, not arbitrary row patches

Clients submit business commands such as `ClaimGroup`, `StartTicket`, `SaveWorkDraft`, `SubmitPending`, `SubmitCompletion`, `VerifyTicket`, `CancelGroup`, and `ReleaseStuckWork`.

The server validates actor, role, scope, expected version, legal transition, and idempotency before committing. Clients do not directly patch canonical status fields.

### 4.4 Local-first work, server-authoritative coordination

The local database holds only data required for the user's assigned scope and offline work. It does not become a peer authority for shared claims, ownership, role changes, verification, or cancellation.

### 4.5 Separate operational workload from analytical workload

Operational queries must be selective, bounded, and index-supported. Historical reports use incrementally maintained aggregates or archived datasets, not repeated full scans of live Ticket history.

## 5. Proposed logical architecture

1. **PWA client**
   - UI and role-aware navigation.
   - IndexedDB for scoped cache, work drafts, pending commands, upload queue, and last-sync cursor.
   - Local work packet with explicit `LOCAL_DRAFT`, `READY_TO_SYNC`, `SYNCING`, `SYNC_FAILED`, and `SERVER_ACKNOWLEDGED` states.
   - Device-level encryption/key lifecycle and session expiry are required design items, not assumed solved by IndexedDB.

2. **Worker API / modular monolith**
   - Authentication and authorization.
   - Command handlers and transaction boundaries.
   - Sync coordinator and idempotency receipt handling.
   - Reference allocation.
   - Audit event creation.
   - Bounded query/read-model endpoints.

3. **D1 operational database**
   - Canonical entities and current state.
   - Group summary counters.
   - Active claim and execution ownership.
   - Idempotency receipts and sync cursors.
   - Audit events and compact reporting aggregates.

4. **R2 object storage**
   - Photos and large attachments.
   - D1 stores object key, content hash, size, media type, actor, entity reference, and upload/verification state only.
   - Local attachment is retained until R2 upload and D1 metadata acknowledgement succeed.
   - Resumable upload and orphan cleanup are future technical design items.

5. **Reporting and archive**
   - Incremental aggregates for common dashboards.
   - Bounded detail queries for drill-down.
   - Company-controlled archive with integrity verification, searchable metadata/index, encryption/access controls, and restore testing.
   - No report engine may silently consume unbounded live operational rows.

## 6. Proposed data model (logical, not final DDL)

### 6.1 Core entities

| Entity | Purpose | Key design |
|---|---|---|
| `ticket_groups` | Operational work container | lifecycle + summary counters + active claim reference + version |
| `tickets` | Individual work item | canonical status + Group FK + version + business fields |
| `group_claims` | Claim history | append/close lifecycle; at most one active claim per Group |
| `ticket_execution` | Current processing owner/lease | one active execution per Ticket; replaces independently mutable Processor Lock |
| `ticket_events` | Business audit/event history | append-only, idempotent event ID, actor, timestamp, prior/new state, correlation ID |
| `command_receipts` | Idempotency | unique actor/device/command key and committed result |
| `sync_cursors` | Delta synchronization | per device/user/scope cursor or version |
| `reference_allocations` | Human-readable reference allocation | block/range or server assignment; no per-row global sequence trigger |
| `reporting_daily` | Reporting read model | incrementally maintained aggregate, not transaction authority |
| `devices` / `device_identity_registry` | Device identity lifecycle | retain existing uniqueness and identity reuse rules |

### 6.2 Group summary fields (candidate)

- `ticket_count`
- `claimable_count`
- `in_progress_count`
- `awaiting_verification_count`
- `closed_count`
- `cancelled_count`
- `active_claim_id`
- `version`
- optional `last_activity_at`

Candidate Group claim predicate becomes a bounded check against one Group row:
- Group is ACTIVE.
- Group contains at least one Ticket.
- `claimable_count = ticket_count` under the current POC rule that every Ticket in the Group must be QUEUED or PENDING before Group Claim.
- No active Group claim exists.

Then a conditional update acquires the claim using the Group version/state. The claim and its audit receipt are committed atomically.

**Business decision confirmed:** Group Claim reserves the entire Group for one responsible owner (an individual or team). Tickets inside that Group are not independently claimed by different owners. This does not necessarily mean only one technician may physically perform all work; whether a responsible team can distribute execution among its members remains a separate authorization detail. The Group remains the ownership boundary. The all-Tickets-eligible claim rule remains a candidate invariant and must be checked against the intended Pending/revision workflow.

### 6.3 Ticket execution ownership

Candidate fields/table:
- `ticket_id`
- `worker_id`
- `execution_id`
- `started_at`
- `lease_expires_at`
- `last_server_heartbeat_at`
- `execution_version`
- `released_at`
- `release_reason`

The active execution record is the single canonical ownership/lock fact. A unique constraint permits at most one active execution per Ticket.

Do not silently expire or reassign ownership while a worker may be offline. Lease length, offline grace, heartbeat policy, and Superuser recovery must be explicit. Every administrative release is audited.

Whether Group Claim actor and Ticket worker must be the same person is unresolved. The current POC checks that a Group claim exists but does not require the Start Work actor to equal the Group Claim actor. Do not accidentally tighten or loosen this rule without business confirmation.

### 6.4 Remove or redesign sequence hotspot

Use opaque internal IDs (UUID/ULID) for primary identity. Human-readable references are separate.

Candidate options:
A. Preallocate reference number ranges per site/device (supports offline reference assignment but allows gaps).
B. Assign official display reference on server sync (simpler consistency, but offline-created work has only a temporary reference).
C. Allocate from independent per-period/per-site sequence partitions (reduces shared hotspot but requires partition rules).

Preferred candidate for offline work: A if the business requires a visible reference before sync; otherwise B is simpler. The required reference format, uniqueness scope, gap tolerance, and legal/reporting implications remain to be confirmed.

## 7. State machine

### 7.1 Ticket canonical states

Working state set retained from POC:
- `QUEUED`
- `PENDING`
- `IN_PROGRESS`
- `AWAITING_VERIFICATION`
- `CLOSED`
- `CANCELLED`

Proposed legal transitions (subject to business confirmation):

| From | To | Command / condition |
|---|---|---|
| created | QUEUED | Create Ticket within valid ACTIVE Group |
| QUEUED | IN_PROGRESS | Start Work after valid Group Claim and execution acquisition |
| PENDING | IN_PROGRESS | Resume after valid Group Claim and execution acquisition |
| IN_PROGRESS | PENDING | Submit Pending with reason and required evidence |
| IN_PROGRESS | AWAITING_VERIFICATION | Submit completion package; server accepts and commits |
| AWAITING_VERIFICATION | CLOSED | Supervisor/authorized verifier approves |
| AWAITING_VERIFICATION | PENDING or QUEUED | Verifier rejects to revision with reason; exact target state unresolved |
| eligible nonterminal states | CANCELLED | Authorized Group/Ticket cancellation under defined policy |
| CLOSED | no transition | Terminal unless a separately authorized reopen process is designed |
| CANCELLED | no transition | Terminal |

The existing POC `completeTicket()` transitions IN_PROGRESS directly to CLOSED. The redesign deliberately separates worker submission from supervisor verification because the wider Ticketing workflow requires supervisor verification. This is a proposed correction to the POC model, not an already verified implementation.

### 7.2 Group lifecycle

Working states:
- `ACTIVE`
- `CLOSED`
- `CANCELLED`

Group should become CLOSED only when all required Tickets have reached an accepted terminal state and any required verification/closure rules are satisfied. Whether mixed CLOSED/CANCELLED children allow Group closure requires a policy decision.

Group cancellation must be one atomic command with explicit outcome:
- cancelled now;
- already cancelled (idempotent response);
- not found;
- cannot cancel due to protected state/policy.

## 8. Transaction contracts

All commands use guarded writes and D1 `batch()` to ensure all-or-nothing behavior. No correctness decision may depend on a JavaScript check performed only after a transaction has already committed.

| Command | Atomic work | Expected outcome |
|---|---|---|
| Create Group + first Ticket | insert Group, first Ticket, update summary, reference allocation, audit | no orphan Group |
| Add Ticket | verify Group ACTIVE, insert Ticket, update counters, allocate reference, audit | no Ticket in cancelled/closed Group |
| Claim Group | conditional Group claim, claim history, optional membership snapshot, audit, idempotency receipt | one active claim |
| Start Ticket | validate claim/scope, acquire execution, change Ticket state, adjust Group counters, audit | one worker owns Ticket |
| Save work draft | append/update bounded work packet version; no canonical completion | retry-safe |
| Submit Pending | validate execution/version, status transition, release execution, counters, audit, receipt | pending is server-accepted |
| Submit Completion | validate execution/version/evidence, transition to AWAITING_VERIFICATION, release execution, counters, audit, receipt | awaiting verification, not yet closed |
| Verify | authorize verifier, approve/reject, update counters, audit, receipt | closed or revision queue |
| Cancel Group | transition Group and eligible children, release claim/executions, counters, audit | no partial cancellation |
| Release stuck execution | Superuser policy check, release matching execution, audit | explicit recovery |

For every transaction, local tests must inject failures after each statement position and prove rollback, counter consistency, and idempotency.

## 9. Synchronization protocol

### 9.1 Local data boundaries

Local IndexedDB stores:
- user-authorized master-data subset;
- assigned/visible Ticket summaries;
- full work packet for claimed/started Ticket;
- checklist answers and structured findings;
- local attachment blobs/metadata;
- outbox commands and idempotency keys;
- last successful sync cursor.

It does not store an unrestricted full company database or act as an authority for shared Ticket ownership, role changes, verification, or canonical closure.

### 9.2 Online-required commands

- login/session refresh and permission refresh;
- create Group/Ticket (unless a later approved offline-create workflow is designed);
- Group Claim / ownership acquisition;
- release claim/execution;
- verification and cancellation;
- administrative recovery.

### 9.3 Offline-allowed commands

- read previously synchronized authorized data;
- update local work draft;
- checklist and structured work findings;
- capture and queue photos;
- prepare Pending/Completion submission.

The local UI may show `READY_TO_SYNC` or `COMPLETED_LOCALLY`, but must not show canonical server status as completed until server acknowledgement.

### 9.4 Sync request contract

Each queued command contains:
- `command_id` (globally unique idempotency key);
- `device_id` and authenticated actor;
- `entity_id`;
- `expected_entity_version`;
- `command_type`;
- `payload_schema_version`;
- `client_created_at` (informational only; server time is authoritative);
- ordered event sequence within the work packet;
- attachment hashes and upload references.

Server response:
- accepted + canonical entity version/state;
- duplicate already accepted + original result;
- rejected due to permission, stale version, cancelled Group, ownership loss, invalid transition, or incomplete evidence;
- conflict requiring explicit reconciliation.

Do not silently overwrite newer server state with a stale local snapshot. Do not discard local payload on failure. A rejected completion after administrative cancellation must remain available for review/export under access control.

### 9.5 Sync granularity

Prefer one idempotent business submission per Ticket, with attachment uploads separately resumable. Avoid one giant all-or-nothing sync for an entire Group: one failed Ticket should not automatically block unrelated Tickets unless Group-level atomicity is an explicit business requirement.

## 10. Reporting and audit

- Audit records only meaningful business/security events, not page views or ordinary reads.
- Every state transition, claim/release, verification, cancellation, identity lifecycle change, and administrative override must be auditable.
- Idempotent retries must not duplicate business audit events.
- Daily aggregates should be updated in the same transaction where feasible, or through a recoverable outbox if transaction cost/complexity is proven lower.
- Reporting aggregates are derived and rebuildable; canonical Ticket and audit data remain the source for reconstruction.
- Archive/export must include schema version, record counts, cryptographic hashes, index/manifest, encryption, access controls, and restore verification.

## 11. Security and resilience requirements

- Default-deny role and location scope.
- No per-user permission override unless explicitly approved.
- Effective-dated location scope.
- Roles currently established: Technician, Supervisor, Manager, Superuser. Supervisor/Manager/Superuser may be PIC; only Superuser changes Group PIC.
- Last active Superuser cannot be disabled without a qualified replacement.
- Offline access is bounded by last authenticated session, device identity, locally cached scope, and expiry/revocation policy.
- Sensitive local work data must be encrypted at rest where platform capability permits; key lifecycle and remote logout/revocation behavior must be designed.
- Do not place secrets or long-lived server credentials in the client.
- Every administrative release, override, and conflict resolution records actor, reason, timestamp, and affected entity.

## 12. Performance model and acceptance gates

Initial Ticketing assumptions:
- 50–100 operational tickets/day.
- 30–50 Ticket Reports/day.
- 80–150 total Ticketing items/day.
- 8–10 concurrent Ticketing users.
- Future ticket volume scenario: 8–15x volume; concurrency must remain a separate parameter.
- KKH, SK24J, P2H: one use per user per day; daily active users are unknown and must be variables.
- Other modules are same or lower than KKH but their actual user counts remain unknown.

Internal D1 daily target for the complete application:
- Rows Read <= 3,500,000.
- Rows Written <= 70,000.
- Include index maintenance, audit, idempotency, sync, reporting, and all modules.

Required comparison scenarios:
A. Existing online-first POC baseline.
B. Optimized server-centric state-summary model.
C. Local work cache + incremental command sync.
D. Combined optimized summary + local-first + incremental sync.
E. At least one alternative DB benchmark only if D1 remains over budget after a correct redesign.

Measure:
- statement-level Rows Read/Written;
- complete business-cycle Rows Read/Written;
- index write overhead;
- number of SQL statements and Worker requests;
- P50/P95/P99 latency;
- sync payload size and duration;
- storage growth;
- conflict/retry rate;
- counter reconciliation errors;
- performance by Group size and workload mix.

Do not apply the 94.76% single-query local result as a multiplier to the full application. Measure the complete transaction and its index maintenance.

### Hard pass conditions

- Full daily workload stays within 3.5M Rows Read and 70K Rows Written with all modules included and an explicit reserve.
- No partial commits.
- No duplicate active Group claims or Ticket executions.
- Group counters exactly reconcile to child Ticket states after all tested transitions and failure injections.
- Idempotent sync/retry produces one canonical effect and one business audit event.
- No unauthorized offline scope expansion.
- No data loss when device restarts, app closes, network fails, or sync is retried.
- Local host-like simulation passes before any hosted D1 measurement is considered.

## 13. Open business decisions — must be resolved before final DDL

These are not safe to guess:

1. **Group Claim meaning — RESOLVED:** One claim reserves the entire Group for one responsible individual/team. Tickets inside that Group cannot be independently claimed by different owners. The exact representation of the responsible owner (individual account, team entity, or team plus PIC) remains to be designed.
2. **Claim actor vs worker:** Must the person who claims a Group be the same person who starts each Ticket, or can a Supervisor claim/dispatch and technicians execute?
3. **Partial Ticket progress:** Can a Group contain a mixture of IN_PROGRESS, PENDING, AWAITING_VERIFICATION, and QUEUED Tickets while its claim remains active?
4. **Pending semantics:** Does Pending release the execution lock immediately and make the Ticket claimable again? Is there a reason code and required photo/checklist?
5. **Verification rejection:** Does rejected work return to PENDING, QUEUED, or a distinct REVISION state? Existing queue policy says revision items appear first; this may warrant a distinct state rather than overloading PENDING.
6. **Completion authority:** Is Supervisor verification mandatory for every operational Ticket, including single-ticket Groups?
7. **Offline duration:** After online claim, may a Technician work offline for hours or an entire shift? What grace period should apply before Superuser recovery is allowed?
8. **Administrative release:** Can Superuser release a claim/execution while the Technician is offline, and what happens to their unsynced local work?
9. **Cancellation policy:** Can a Group be cancelled while any Ticket is IN_PROGRESS or AWAITING_VERIFICATION? Does cancellation require confirmation/reason?
10. **Group closure:** When is Group CLOSED—when all Tickets are CLOSED, or can cancelled children be included?
11. **Reference numbers:** Must a formal sequential Ticket/Group number exist before offline work, and are gaps acceptable?
12. **Offline creation:** Are Group/Ticket creation and Ticket Reports always online-only, or must some creation be possible offline?

No physical schema should be finalized until these decisions are recorded.

## 14. Stage 1 deliverables and exit criteria

Stage 1 is complete only when these are accepted:
- architecture decision record and context diagram;
- entity relationship model and proposed DDL;
- explicit Ticket and Group state machines;
- command/transaction contracts;
- offline synchronization protocol and conflict policy;
- role/scope and device-security model;
- performance budget and simulation workload specification;
- resolved business decisions in Section 13.

**Current status:** Architecture direction drafted; whole-Group ownership decision confirmed; state machine and logical data model remain provisional; other business decisions unresolved; DDL not approved; implementation not started; Gate 2 remains HOLD.


## 15. Decision log — Group ownership boundary (2026-12-22)

**Decision:** Option 1 selected. A Group Claim assigns the entire Ticket Group to one responsible owner (an individual or team). Tickets within that Group are not independently claimed by different owners.

**Architecture consequences:**
- Group is the primary ownership and reservation boundary.
- A single active Group claim is sufficient to represent responsibility for the Group.
- Ticket-level execution state may still be needed to record which team member is actively performing a particular Ticket, but it must be subordinate to the Group owner and must not create independent cross-owner claims.
- Group-level cancellation, release, reassignment, and recovery must operate against the whole Group and account for all child Ticket work in progress.
- Group Summary becomes especially valuable: it can represent the aggregate state of all child Tickets while ownership is represented once at Group level.
- Sync conflict validation must check both the Group ownership/version and the Ticket's work version.
- A team may potentially contain multiple executing technicians; this is not yet confirmed. Do not interpret whole-Group ownership as proof that only one human may perform all child Tickets.

**Still unresolved:** whether Group responsibility is assigned to one named individual, a team entity with a designated PIC, or either depending on the case; whether team members may execute different child Tickets; and the authorization needed for Supervisor dispatch. These are distinct from the now-resolved rule that different owners cannot independently claim Tickets within the same Group.


---

# Architecture Decision Addendum — Ticket-centric + Dynamic Mobilization Batch (2026-12-22)

**Document status:** Draft v0.2 — this addendum is the current design direction and supersedes conflicting Group-based proposals above.  
**Approval scope:** Business workflow direction accepted by the user; implementation, DDL, and performance remain unapproved/unproven.

## A. Superseded concepts

The following earlier proposals are withdrawn as the target design:
- `ticket_groups` as the primary operational work container.
- `group_claims` and `group_claim_tickets` as the ownership/claim mechanism.
- Whole-Group claim eligibility and Group summary counters.
- Group-level claim/release/cancellation semantics as the normal ticket workflow.

The POC's old Group Claim implementation remains historical evidence only. It must not be carried into the redesigned production model by default.

## B. Accepted business workflow

### B1. Independent Ticket

Each Ticket is an independent work item with its own:
- canonical status and version;
- claim/assignment and execution responsibility;
- work checklist, findings, photos, Pending reason, and completion submission;
- supervisor verification and audit history.

A Ticket is not owned merely because it shares a Customer with another Ticket.

### B2. Dynamic Mobilization Batch

A `mobilization_batch` represents a shared physical trip/mobilization, not a work-order group and not a replacement Ticket container.

A batch has:
- one accountable batch PIC/coordinator;
- one assigned team/crew (where applicable);
- one Customer and compatible physical Work Location/Site;
- lifecycle state and version;
- one mobilization-start event and one mobilization-end event per trip cycle;
- multiple independently progressing Tickets.

Multiple technicians from the assigned team may execute different Tickets in the same batch. Each Ticket still has its own individual execution owner. Team membership does not permit an unrelated user or another team to take over a Ticket.

A batch may accept additional Tickets while it remains open for additions, including after mobilization has started, provided the new Ticket is compatible with the same Customer, physical Work Location/Site, team, and operational trip. Adding a Ticket does not create another mobilization-start event for that batch.

### B3. Claim and recommendation experience

1. A Technician claims one eligible Ticket. The server atomically assigns that Ticket to the actor (or authorized dispatch target).
2. After successful claim, the system offers a bounded recommendation of other eligible queued Tickets for the same Customer and compatible Work Location/Site.
3. The user may select none, some, or all of the suggested Tickets.
4. The server revalidates and atomically claims only the selected Tickets that remain eligible. A race on one Ticket must not create a partial/ambiguous claim; the command must return per-ticket accepted/conflict outcomes or use a clearly defined all-or-nothing selection policy. Preferred behavior: independent per-ticket outcomes so one conflict does not block other selected Tickets.
5. The user may attach the claimed Tickets to an existing compatible active Mobilization Batch or create a new batch.
6. An active batch can receive additional claimed Tickets while additions remain allowed.
7. Each Ticket progresses independently. Batch mobilization events are recorded once per batch trip, not copied into every Ticket.
8. The batch is closed only when the PIC explicitly closes it and all required batch-level conditions are satisfied. Ticket completion/verification remains independent.

**Important separation:** claiming a Ticket and attaching it to a Mobilization Batch are separate domain actions. They may be presented together in one user interaction, but must have distinct server-side validations and audit records. This prevents Customer-based batching from becoming an implicit ownership claim over every queued Ticket.

## C. Logical data model — replacement candidate

| Entity | Purpose | Key rules |
|---|---|---|
| `tickets` | Independent work items | Customer, work location, status, version, priority, type |
| `ticket_claims` | Claim history/current assignment | One active claim per Ticket; unique/guarded acquisition |
| `ticket_execution` | Actual active worker | At most one active executor per Ticket; subordinate to authorized assignment/team |
| `mobilization_batches` | Shared trip | PIC, team, Customer, Work Location/Site, state, version |
| `mobilization_tickets` | Ticket-to-trip membership | Unique active batch membership per Ticket; auditable attach/detach |
| `mobilization_events` | Trip milestones | Start, arrival, end, and exceptional events; append-only |
| `ticket_events` | Ticket business/security audit | Append-only, idempotent event identity |
| `command_receipts` | Retry protection | Unique actor/device/command idempotency key |
| `customer_site_queue_summary` | Optional bounded queue summary | Counts by Customer + physical Work Location + eligible state; transactionally maintained |
| `reporting_daily` | Reporting read model | Incremental aggregates; not transaction authority |

The `customer_site_queue_summary` is only a compact count/indicator. It does not replace the candidate-ticket query and must not become a second source of truth. Candidate retrieval uses a selective composite index and a strict page limit.

### C1. Candidate indexes to test, not final DDL

- `tickets(customer_id, work_location_id, status, created_at, ticket_id)` for bounded eligible queue retrieval.
- `ticket_claims(ticket_id, released_at)` or a unique partial active-claim constraint if supported by the chosen D1/SQLite version.
- `mobilization_batches(customer_id, work_location_id, team_id, lifecycle_state, created_at)` for finding compatible active batches.
- `mobilization_tickets(ticket_id)` with a uniqueness rule preventing multiple active batch memberships.
- `mobilization_tickets(batch_id, ticket_id)` for bounded batch contents.
- `ticket_execution(ticket_id, released_at)` for active executor lookup.

Indexes must be justified by EXPLAIN and measured Rows Read/Written. Every additional index adds write amplification; do not add speculative indexes.

## D. Mobilization Batch lifecycle

Candidate states:
- `OPEN`: may accept compatible Tickets; mobilization has not started.
- `IN_PROGRESS`: mobilization has started; may still accept compatible Tickets if PIC permits and trip is still operationally active.
- `RETURNING`: end/return journey started; no new Tickets may be added.
- `CLOSED`: trip cycle closed; immutable except audited correction.
- `CANCELLED`: cancelled with reason; no new members.

Candidate transitions:
- OPEN → IN_PROGRESS: record one start event.
- IN_PROGRESS → RETURNING: record one return/end event when the physical return begins or reaches the defined business milestone.
- RETURNING → CLOSED: PIC confirms trip cycle closed.
- OPEN/IN_PROGRESS → CANCELLED: authorized cancellation with reason and policy checks.

If a Ticket is added after IN_PROGRESS, it inherits the existing batch trip; no second start event is created. If the batch has entered RETURNING or CLOSED, the Ticket must be assigned to another batch/new trip.

The business meaning of “mobilization akhir” must be confirmed: whether it means beginning return travel, arriving back at base, or another documented milestone. The system must not infer this from Ticket completion.

## E. Quota-first query and synchronization design

1. Recommendation query runs only after the first successful Ticket claim, not on every page render or polling cycle.
2. Query is scoped by exact Customer + Work Location + eligible statuses, ordered deterministically, and limited (initial candidate limit: 20).
3. Use keyset pagination if more results are needed; do not use unbounded OFFSET scans.
4. Do not run a separate COUNT query merely to display recommendation candidates. If a count is useful, read the maintained summary row.
5. Reuse already synchronized Customer/Site metadata in IndexedDB; do not refetch static master data for each claim.
6. Candidate list may be cached locally for display, but server must revalidate every selected Ticket at claim time.
7. Claim and batch membership commands use idempotency keys and expected versions. Retries must not duplicate claims, memberships, or audit events.
8. A selected multi-ticket claim should return per-Ticket outcomes; avoid a giant transaction whose failure on one contested Ticket blocks all other valid selections.
9. Mobilization event writes occur only when the physical event occurs. Do not create one start/end record per Ticket.
10. Local-first work stores drafts and attachments locally; shared claim, batch membership, batch lifecycle, verification, and cancellation remain server-authoritative.

## F. Security and concurrency invariants

- One Ticket can have at most one active claim.
- One Ticket can have at most one active executor.
- A Ticket may belong to at most one active Mobilization Batch unless an explicit split/reassignment workflow is later approved.
- Only the batch PIC or authorized Supervisor may add/remove Tickets or change batch lifecycle.
- Only eligible claimed Tickets may be attached to a batch.
- Team members may execute separate Tickets only if they are authorized members of the batch's assigned team and have the relevant location scope.
- A batch cannot mix Customers or incompatible physical Work Locations/Sites.
- Two concurrent claims for one Ticket resolve to exactly one winner.
- Batch membership and claim state must not be treated as the same fact.
- A stale offline client cannot silently add a Ticket to a closed/returning batch.
- Every claim, assignment, batch attachment, detach, mobilization event, cancellation, and override is auditable.

## G. Revised performance acceptance tests

The local host-like simulation must compare the old Group Claim workflow against this new Ticket-centric workflow using identical synthetic business volumes.

Required scenarios:
- Single Ticket claim with no recommendations.
- One Ticket claim followed by recommendation retrieval for same Customer/Site.
- Select a subset and select all eligible recommendations.
- Recommendation list at 0, 1, 20, and >20 candidates.
- Two users concurrently claim the same Ticket.
- Two users concurrently claim different Tickets for the same Customer/Site.
- Add a Ticket to an OPEN batch.
- Add a Ticket to an IN_PROGRESS batch.
- Reject addition to RETURNING/CLOSED/CANCELLED batch.
- Multiple Technicians execute separate Tickets in one batch.
- Pending, revision, verification, cancellation, and Ticket reassignment.
- Batch start/end event written exactly once per trip cycle.
- Offline work and incremental sync, including stale version and retry cases.

Measure complete business cycles, not just one SQL statement:
- D1 Rows Read and Rows Written including index maintenance;
- SQL statement count and Worker requests;
- P50/P95/P99;
- writes per Ticket lifecycle;
- recommendation scan cost per candidate;
- batch membership and event write cost;
- full daily workload for initial and 8–15x Ticket-volume scenarios;
- all modules under the 3.5M Rows Read / 70K Rows Written budget.

No hosted D1 test until local simulation passes all correctness gates and the modeled full-system daily quota stays within target with reserve.

## H. Remaining business decisions

1. Is the batch PIC always the Technician who claims the first Ticket, or can a Supervisor create/assign the batch and designate a different PIC?
2. Can a Supervisor claim/dispatch a Ticket on behalf of a Technician, or must the Technician claim their own Ticket?
3. Can a Technician join an existing batch after another Technician started mobilization, and what explicit authorization is required?
4. What exact physical location key defines compatibility: customer site, mine/site + area, workshop, coordinates/geofence, or a controlled work-location master?
5. What is the exact meaning and evidence requirement for mobilization start and mobilization end?
6. Can a Ticket be removed from a batch after mobilization starts? If yes, which roles and reasons are required?
7. What happens if a batch has one Pending Ticket while other Tickets are ready for return/closure?
8. Is there a maximum batch duration or rule for carrying it across shifts/days?
9. Are all recommended Tickets visible to every authorized Technician, or filtered by skill, assignment, priority, and equipment access?
10. Is multi-ticket claim selection independent per Ticket (recommended) or all-or-nothing?

## I. Current decision status

**Accepted by user:**
- Retire Ticket Group as the primary operational object.
- Keep Tickets independent.
- Use dynamic Mobilization Batch to share mobilization.
- After the first Ticket claim, recommend other queued Tickets for the same Customer; user may select some or all.
- Allow adding eligible Tickets to an active batch.
- Multiple Technicians in the same assigned team may execute different Tickets in the batch, with individual Ticket accountability and one batch PIC/coordinator.
- Optimize for D1 quota; no hosted testing until local simulation meets the agreed thresholds.

**Still provisional / not approved:**
- Exact schema and indexes.
- PIC assignment and dispatch permissions.
- Work-location compatibility rules.
- Mobilization event semantics.
- Ticket and batch state transition details.
- Query and write-cost results.
- Production implementation.

**Stage 1 remains in design.** No application source code, DDL migration, hosted D1 request, production deployment, KKH change, PR merge, or paid service was performed by this addendum.


---

# Final Business Rules — Ticket-centric Workflow & Dynamic Mobilization (2026-12-22)

**Authority:** This section is the current authoritative business-rule baseline for the redesign. It supersedes conflicting earlier Group-based rules and the open questions in Addendum H where a default is specified below.  
**Status:** Recommended rules accepted as the working design baseline for ERD and local simulation. They are not production implementation approval. Any later exception requires an explicit decision log entry.

## 1. Core domain rules

1. A Ticket is the independent unit of work, ownership, progress, verification, and audit.
2. Ticket Group is removed from the target operational model. Old Group tables/logic remain only in historical POC evidence and are not carried forward by default.
3. Mobilization Batch represents one physical trip/cycle. It is not a work-order container and does not merge Ticket identity or status.
4. Claiming a Ticket and attaching it to a Mobilization Batch are separate domain operations, even if the UI combines them.
5. A Customer match alone is insufficient for batching. Tickets must match the same controlled physical Work Location/Site and compatible crew/operational trip.
6. One Ticket may have only one active claim, one active execution owner, and at most one active Mobilization Batch membership.
7. A batch has one accountable PIC and one assigned team/crew. Multiple authorized Technicians in that team may execute different Tickets. Each Ticket has exactly one named active Technician executor at a time.

## 2. Claim, dispatch, and team responsibility

**Default rule: self-claim.**
- A Technician claims their own eligible Ticket. Successful claim reserves that Ticket to the Technician.
- A Supervisor may dispatch/assign a Ticket to a named Technician within the Supervisor's authorized location/team scope. The record must distinguish `claimed_by`/request actor from `assigned_to` and `assigned_by`; the Supervisor cannot silently impersonate the Technician.
- A Ticket assigned to a Technician cannot be claimed by another Technician until it is explicitly released or reassigned through an authorized command.
- A Supervisor may create a Mobilization Batch and designate a different PIC. Otherwise, the user creating the batch becomes its PIC by default.
- The PIC coordinates the trip and batch membership; PIC status alone does not make that person the executor of every Ticket.
- Team members may join the same batch only if they are active members of its assigned team, have valid location scope and required competency/authorization, and are added/authorized by the PIC or Supervisor.
- A Technician cannot execute another Technician's claimed Ticket merely because both belong to the same batch. Reassignment must be explicit, atomic, and audited.
- **Competency gate for configured requirements:** every active required skill requirement effective at server time must be satisfied by the actor's current `VERIFIED` user-skill record at or above the configured minimum level, within its validity window, and linked to an `ACTIVE` skill master. A required requirement pointing to an inactive skill fails closed and blocks the claim until the policy/master data is corrected. Optional requirements do not block. No competency requirement is invented for a Ticket Type with no approved configuration.

## 3. Recommendation and multi-ticket claim

1. After the first successful Ticket claim, show a one-time recommendation prompt for other eligible queued Tickets matching Customer + exact Work Location/Site.
2. Recommendations are additionally filtered by the actor's location scope, team assignment, competency/required skill, equipment access where applicable, and priority eligibility.
3. Keep REVISION as a distinct priority queue ahead of ordinary QUEUED/PENDING recommendations. Within each priority bucket, sort urgent/overdue first, then oldest created time, then stable Ticket ID. Do not use repeated random ordering.
4. Initial page size is at most 20 candidates. More candidates are fetched only on explicit user request using keyset pagination.
5. User may select none, some, or all visible eligible Tickets. No auto-claim of unselected Tickets.
6. Selected Ticket claims are processed independently with per-Ticket accepted/conflict outcomes. A contested Ticket does not block other eligible selected Tickets.
7. The server revalidates status, scope, competency, assignment, and current claim ownership at commit time. A stale recommendation is never proof of eligibility.
8. Do not run recommendation queries on page load, periodic polling, or every sync. Refresh only after the initial claim or explicit user action.
9. The UI may offer an existing compatible active batch or create a new batch. Do not automatically attach tickets to a batch without the user's confirmation, except a later explicitly approved workflow.

## 4. Work Location and batch compatibility

- Work Location is a controlled master-data identifier (`work_location_id`), not free-text Customer name and not raw GPS coordinates.
- A Work Location represents a physical destination at the granularity needed to decide whether one trip can serve all included work (for example, a mine/site plus controlled area, workshop, or office facility).
- Tickets may share a batch only when Customer, Work Location, assigned team/crew, and trip purpose are compatible.
- Different Work Locations under one Customer require separate batches by default.
- A Supervisor may authorize an exception only through an explicit batch reassignment/split operation with reason and audit. Do not infer compatibility from proximity or geofence.
- Work Location master changes must not silently rewrite historical batch destinations.

## 5. Mobilization Batch PIC and lifecycle

Batch PIC rules:
- Creator is PIC by default.
- A Supervisor may designate another authorized PIC at creation or reassign PIC later.
- PIC reassignment requires a reason and audit event.
- Exactly one active PIC is accountable at a time; team members can execute separate Tickets.

Batch lifecycle:
- `OPEN`: batch created; tickets can be attached; trip has not departed.
- `IN_PROGRESS`: mobilization has departed the approved origin; compatible tickets may still be added by PIC/Supervisor while the trip remains operationally active.
- `RETURNING`: return journey has started; no new Tickets may be added.
- `CLOSED`: trip cycle has ended and PIC confirms closure; no further membership changes.
- `CANCELLED`: trip cancelled with reason; no new membership.

Transitions:
- OPEN → IN_PROGRESS: record one mobilization-start event.
- IN_PROGRESS → RETURNING: record return-start milestone; additions become prohibited.
- RETURNING → CLOSED: record arrival at the designated return point and close the trip.
- OPEN/IN_PROGRESS → CANCELLED: authorized cancellation with reason; if already departed, record actual return/termination milestone before final closure where safe and practical.

**Meaning of mobilization start/end:**
- Start = actual departure from the approved origin toward the Work Location.
- End = actual arrival at the designated return point/base after the trip.
- Arrival at Work Location and departure from Work Location may be captured as optional operational events, but are not separate mandatory mobilization cycles.
- One start and one end are recorded per batch trip, not per Ticket.
- Capture server timestamp plus actor and batch version. GPS, odometer, or photo evidence is optional pending operational evidence requirements; do not require it in the MVP unless company policy requires it.

A batch is one trip cycle. It should normally be closed before the team begins a new separate trip. There is no automatic expiry that silently closes a batch. If it remains open across a shift boundary or overnight, require PIC reconfirmation and Supervisor visibility; a new physical departure after returning requires a new batch.

## 6. Adding and removing Tickets

- A Ticket can be added to OPEN or IN_PROGRESS batch if all compatibility and authorization rules pass.
- Adding a Ticket after mobilization start does not create a second start event.
- A Ticket cannot be added to RETURNING, CLOSED, or CANCELLED batch.
- Only PIC or authorized Supervisor can attach/detach a Ticket.
- A Ticket may be detached before execution starts, with a reason. Its claim remains independent and must be explicitly retained or released.
- After execution starts, detach is prohibited by default. Use explicit reassignment/exception workflow; never silently erase historical membership.
- Membership history is retained as attach/detach events. At most one active membership exists at any time.

## 7. Ticket status and batch closure interaction

Ticket lifecycle baseline:
- `QUEUED` → `IN_PROGRESS` → `PENDING` or `AWAITING_VERIFICATION`.
- `PENDING` may be resumed to `IN_PROGRESS` after a valid claim/execution acquisition.
- `AWAITING_VERIFICATION` → `CLOSED` on authorized approval.
- Rejected verification returns to a distinct `REVISION` state, not QUEUED/PENDING. REVISION is prioritized in the work queue and must include verifier reason/evidence.
- `REVISION` → `IN_PROGRESS` after authorized re-claim/reassignment.
- `CANCELLED` is terminal except for a separately audited administrative correction process.
- Worker submission never directly sets canonical CLOSED; only authorized verification does.

Pending and batch closure:
- PENDING means the Ticket work is paused/incomplete and remains in the operational queue; it does not mean the physical trip must remain open.
- A batch may close while one or more Tickets are PENDING, AWAITING_VERIFICATION, CLOSED, or CANCELLED, provided no Ticket in that batch has an active execution still underway and the PIC confirms the physical trip has ended.
- A claimed but not started Ticket must be explicitly detached/released or have a documented disposition before batch closure.
- Closing a batch does not close, cancel, or verify any Ticket. Ticket states remain independent.
- A Ticket needing another physical visit must be attached to a new batch/trip. Do not reopen a closed batch.

## 8. Cancellation, release, and reassignment

- Ticket cancellation is distinct from batch cancellation.
- Cancelling a batch cancels the trip, not its member Tickets automatically. PIC/Supervisor must choose a disposition for each claimed Ticket: retain claim for rescheduling, release to queue, or request authorized Ticket cancellation.
- Ticket cancellation requires authorized role, reason, and atomic release of active execution/claim where policy allows.
- A Ticket in active execution cannot be silently reassigned. Supervisor may request stop/recovery; Superuser may force-release only with reason and audit, preserving unsynced local work as a conflict artifact.
- A stale offline client cannot overwrite server-side reassignment, cancellation, or verification. Its unsynced data remains locally recoverable and is submitted as a conflict/review package, not silently discarded.
- No automatic claim expiry during ordinary offline work. Superuser recovery requires a configurable grace period and evidence of inactivity/revocation; exact duration is an operational parameter to be agreed before implementation, not guessed in code.

## 9. Offline and synchronization rules

- Online is required for claim, dispatch, reassignment, batch create/attach/detach, mobilization start/end, verification, cancellation, and administrative recovery.
- Offline is allowed for previously authorized Ticket work drafts, checklists, structured findings, and attachment capture.
- Local UI distinguishes `READY_TO_SYNC` from server-accepted states.
- Sync uses idempotent commands and expected versions. Each Ticket submission is independent; one conflict must not block unrelated Tickets.
- Keep local payload until server acknowledgement. Acknowledgement includes canonical Ticket version/status and accepted attachment metadata.
- Device-local data must be scoped, encrypted where supported, and subject to session/device revocation policy.

## 10. Quota-first implementation constraints

- Recommendation query is only triggered by first claim or explicit refresh, scoped by Customer + Work Location + eligible status + actor authorization, with a maximum of 20 rows per request.
- Use a selective index proven by EXPLAIN and local Rows Read measurements. Avoid speculative indexes.
- No separate COUNT query if the candidate rows themselves can establish whether suggestions exist.
- Maintain only summary counters proven to eliminate more reads than their write amplification costs. A customer/site queue summary is optional and must be benchmarked against indexed bounded retrieval; it is not mandatory.
- No per-Ticket duplicate mobilization start/end writes. Mobilization events are batch-level.
- Avoid page polling. Use explicit refresh and incremental sync.
- Batch multi-claim commands return per-Ticket outcomes; writes should be grouped where possible without sacrificing independent outcomes or causing oversized transactions.
- All query and index costs, including writes to indexes, are included in simulations.
- Full-system daily internal ceilings remain 3.5M Rows Read and 70K Rows Written, including all modules, audit, sync, and indexes. Local simulation must pass with reserve before any hosted D1 test.

## 11. Default decisions for previously open questions

| Topic | Final working rule |
|---|---|
| Batch PIC | Creator by default; Supervisor may designate/reassign authorized PIC |
| Supervisor dispatch | Allowed to assign to named Technician within scope; actor and assignee recorded separately |
| Team execution | Multiple authorized members of assigned team may execute different Tickets |
| Ticket executor | One named active Technician per Ticket |
| Work Location | Controlled Work Location master ID; same exact location by default |
| Mobilization start | Actual departure from approved origin |
| Mobilization end | Arrival at designated return point/base |
| Add during trip | Allowed in OPEN/IN_PROGRESS; PIC/Supervisor only |
| Add after return starts | Prohibited |
| Detach after execution starts | Prohibited by default; explicit audited exception only |
| Pending Ticket | Does not block physical batch closure if no execution remains active |
| Batch across shifts | No silent auto-expiry; PIC reconfirmation and Supervisor visibility |
| Recommendations | Same Customer + Work Location, filtered by authorization/skill/priority; max 20 |
| Multi-ticket claim | Independent per Ticket with per-Ticket outcome |
| Batch cancellation | Does not automatically cancel member Tickets |
| Verification rejection | Distinct REVISION state |
| Offline claim/batch control | Not allowed; server-authoritative |
| Offline work | Local draft and evidence capture; sync later |
| Claim recovery | Superuser after defined grace/inactivity checks; duration set before implementation |

## 12. Items intentionally not guessed

These remain configuration or policy inputs rather than reasons to block the logical model:
- Exact grace period before Superuser may release abandoned work.
- Exact evidence required for mobilization (GPS, odometer, photo, or none).
- Exact competency matrix and which Ticket types require which certifications.
- Exact maximum batch size, if any; initial UI recommendation limit of 20 is not a batch-size cap.
- Whether an exceptional cross-location batch is ever permitted; default is no.
- Legal retention periods for Ticket and mobilization audit records.

## 13. Revised Stage 1 status

**Business workflow baseline finalized for ERD and local simulation.** The rules above supersede the older Group-centric assumptions. The next technical deliverables are:
1. revised ERD and table-level data dictionary;
2. normalized state-transition matrix and command contracts;
3. candidate DDL with only evidence-based indexes;
4. local Workers/D1-compatible full-cycle simulation comparing old Group Claim against the new Ticket-centric + Mobilization Batch design;
5. complete-system workload projection, including all modules and index write overhead.

No source code, production schema, hosted D1 test, production deployment, KKH change, PR merge, or paid service is authorized by this business-rule finalization.
