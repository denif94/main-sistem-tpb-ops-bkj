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
