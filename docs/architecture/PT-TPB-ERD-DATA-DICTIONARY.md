> **OWNER POLICY OVERRIDE — 2026-12-24.** The owner removed Competency Matrix calculations, skills, and competency gates from MVP; no `skills`, `user_skills`, or `ticket_skill_requirements` tables are part of the current DDL. All business timestamps use WITA (`Asia/Makassar`). Claimed unfinished QUEUED and IN_PROGRESS Tickets auto-transition to PENDING at 00:00 WITA; AWAITING_VERIFICATION remains unchanged. Ticket/Batch references are sequential and server-generated online only. Receipt response detail retention is 30 days with permanent tombstones and encrypted daily Google Drive backup; compaction waits for verified backup and restore. Recurring Reports generate at 00:00 WITA, Daily includes all calendar days, no catch-up, schedule owner is Ticket Creator, Supervisor verifier selected at creation. These decisions override conflicting older material below.

# PT TPB Operational System — ERD & Data Dictionary (Stage 1)

**Document status:** Draft v0.1 — logical data design for review; not implementation approval  
**Date:** 2026-12-22  
**Branch:** `architecture/pttpb-redesign-stage-1`  
**Authority:** Derived from the finalized Ticket-centric + Dynamic Mobilization Batch business rules in the Stage 1 architecture document.  
**Scope:** Logical ERD, entity definitions, key relationships, integrity rules, and candidate access paths. No DDL, migration, application code, hosted D1 test, production change, or KKH change.

---

## 1. Design decisions

1. **Ticket is the independent operational record.** There is no operational `ticket_groups` entity in the target model.
2. **Mobilization Batch is a trip record**, not a work-order container. It links Tickets without combining their status, ownership, execution, or verification.
3. **Claim, execution, and batch membership are separate facts.**
   - Claim records who reserved/was assigned a Ticket and who performed the command.
   - Execution records the one Technician currently performing the work.
   - Batch membership records which physical trip currently includes the Ticket.
4. **Current state is stored once; history is append-only.** Current state columns support bounded operational reads. Event tables preserve meaningful business history. Events are not queried repeatedly to rediscover current state.
5. **Server-authoritative coordination.** D1 owns claims, assignment, execution ownership, batch lifecycle, verification, cancellation, canonical status, and idempotency. IndexedDB holds scoped local work and outbox data only.
6. **Quota-first schema.** Candidate indexes below are hypotheses, not an instruction to create all of them. Every index must demonstrate a net reduction in Rows Read after accounting for index maintenance writes.
7. **No speculative denormalized queue counters in v0.1.** A Customer/Site queue summary is optional and will be considered only if bounded indexed retrieval fails the local workload budget.

## 2. ERD — logical relationships

The diagram is conceptual. Optional relationships and identity/authentication integration must be finalized against the actual authentication provider before DDL.

```mermaid
erDiagram
    CUSTOMERS ||--o{ WORK_LOCATIONS : owns
    CUSTOMERS ||--o{ TICKETS : receives
    WORK_LOCATIONS ||--o{ TICKETS : destination
    CUSTOMERS ||--o{ MOBILIZATION_BATCHES : trip_for
    WORK_LOCATIONS ||--o{ MOBILIZATION_BATCHES : destination

    USERS ||--o{ TICKET_CLAIMS : acts_or_assigned
    TICKETS ||--o{ TICKET_CLAIMS : claim_history
    TICKETS ||--o{ TICKET_EXECUTIONS : execution_history
    USERS ||--o{ TICKET_EXECUTIONS : executes

    TEAMS ||--o{ TEAM_MEMBERSHIPS : membership
    USERS ||--o{ TEAM_MEMBERSHIPS : member
    USERS ||--o{ USER_LOCATION_SCOPES : authorized_scope
    WORK_LOCATIONS ||--o{ USER_LOCATION_SCOPES : scope
    TEAMS ||--o{ MOBILIZATION_BATCHES : assigned_team
    USERS ||--o{ MOBILIZATION_BATCHES : pic

    TICKETS ||--o{ MOBILIZATION_TICKET_MEMBERSHIPS : trip_history
    MOBILIZATION_BATCHES ||--o{ MOBILIZATION_TICKET_MEMBERSHIPS : contains

    TICKETS ||--o{ TICKET_EVENTS : audit
    USERS ||--o{ TICKET_EVENTS : actor
    MOBILIZATION_BATCHES ||--o{ MOBILIZATION_EVENTS : trip_events
    USERS ||--o{ MOBILIZATION_EVENTS : actor

    TICKETS ||--o{ ATTACHMENTS : evidence
    USER_SKILLS ||--o{ ATTACHMENTS : competency_evidence
    USERS ||--o{ ATTACHMENTS : uploaded_by
    USERS ||--o{ COMMAND_RECEIPTS : submits
    DEVICES ||--o{ COMMAND_RECEIPTS : originates
    USERS ||--o{ SYNC_CURSORS : sync_scope
    DEVICES ||--o{ SYNC_CURSORS : device_cursor

    TICKET_TYPES ||--o{ TICKETS : classifies
    TICKET_TYPES ||--o{ TICKET_SKILL_REQUIREMENTS : requires
    SKILLS ||--o{ TICKET_SKILL_REQUIREMENTS : competency
    USERS ||--o{ USER_SKILLS : qualified
    SKILLS ||--o{ USER_SKILLS : skill
```

**Relationship cardinalities (important):**
- One Customer has many Work Locations and Tickets.
- One Ticket belongs to exactly one Customer and one Work Location. The Work Location must belong to the same Customer.
- One Ticket can have many historical claims/executions/mobilization memberships, but at most one active record of each applicable type.
- One Mobilization Batch has one Customer, one Work Location, one assigned Team, and one active PIC.
- One Batch can contain many Tickets; one Ticket can have many historical batch memberships but at most one active membership.
- One Ticket can have many events and attachments.
- One user can belong to multiple teams over time, but only active membership grants current team eligibility.

## 3. Entity catalogue

| Entity | Purpose | Authoritative current state? | Retention approach |
|---|---|---:|---|
| `customers` | Customer master | Yes | Retain; deactivate, do not hard-delete if referenced |
| `work_locations` | Controlled physical destination under a Customer | Yes | Retain historical identity; deactivate/replace, do not rewrite old references |
| `users` | Application user identity/profile reference | Yes, subject to auth provider | Retain stable internal ID; avoid duplicating credentials |
| `teams` | Operational crew/team master | Yes | Retain and deactivate |
| `team_memberships` | Effective-dated user-to-team membership | Yes for current eligibility | Preserve history |
| `user_location_scopes` | Effective-dated authorization of users for Work Locations | Yes for current authorization | Preserve history |
| `ticket_types` | Controlled Ticket classification | Yes | Version/retain values used historically |
| `skills` | Competency/certification catalogue | Yes | Retain and version where required |
| `ticket_skill_requirements` | Skills required by Ticket type | Yes | Effective-dated policy |
| `user_skills` | User competency evidence/status | Yes | Preserve evidence and validity dates |
| `tickets` | Independent unit of work | **Yes** | Retain according to approved legal/company policy |
| `ticket_claims` | Claim/dispatch history and current reservation | Yes while active | Append history; close/release, not delete |
| `ticket_executions` | Current and historical Technician execution ownership | Yes while active | Append history; close/release, not delete |
| `mobilization_batches` | One physical trip | **Yes** | Retain trip history |
| `mobilization_ticket_memberships` | Ticket-to-trip membership history | Yes while active | Append attach/detach history |
| `ticket_events` | Ticket business/security audit events | No; history only | Append-only; legal retention TBD |
| `mobilization_events` | Batch lifecycle milestones | No; history only | Append-only |
| `attachments` | Metadata and R2 object reference for Ticket or competency evidence | Metadata is authoritative | Retain metadata; object lifecycle policy TBD |
| `devices` | Registered client device and revocation state | Yes | Retain revocation/security history |
| `command_receipts` | Idempotency and original command result | Yes within retry horizon | TTL/retention policy required; never expire too early |
| `sync_cursors` | Incremental synchronization position | Yes per device/user/scope | Update in place; rebuildable by policy |
| `reporting_daily` | Optional compact reporting aggregate | Derived | Rebuildable from canonical records/events |

## 4. Data dictionary

Types are logical SQLite/D1-compatible suggestions. Exact SQL types, constraints, collations, and generated expressions belong in the later DDL review. All timestamps are UTC ISO-8601 text or integer epoch milliseconds consistently; choose one representation before implementation. IDs should be opaque UUID/ULID-style text identifiers, not sequential row numbers exposed to clients.

### 4.1 Master data and identity

#### `customers`

| Field | Type | Rule |
|---|---|---|
| `customer_id` | TEXT | PK, opaque stable ID |
| `customer_code` | TEXT | Required; unique normalized business code |
| `customer_name` | TEXT | Required |
| `status` | TEXT | ACTIVE / INACTIVE |
| `created_at`, `updated_at` | timestamp | Server-generated |

Customer name/code changes must not rewrite historical Ticket or Batch snapshots where a legally/audit-relevant display value is required. Prefer storing the stable ID plus a small creation-time name/code snapshot on the operational record only if the business requires historical display fidelity.

#### `work_locations`

| Field | Type | Rule |
|---|---|---|
| `work_location_id` | TEXT | PK |
| `customer_id` | TEXT | FK → customers |
| `location_code` | TEXT | Required; unique within Customer |
| `location_name` | TEXT | Required |
| `site_name` | TEXT | Optional controlled parent/site descriptor |
| `area_name` | TEXT | Optional controlled area/workshop descriptor |
| `status` | TEXT | ACTIVE / INACTIVE |
| `created_at`, `updated_at` | timestamp | Server-generated |

A Work Location is the controlled physical destination used for batch compatibility. Do not use free-text comparisons, GPS proximity, or customer-only matching. Ticket and Batch must carry the same Customer and Work Location IDs; enforce the cross-field relationship through a composite FK where practical or guarded server transaction if D1 constraints cannot express it cleanly.

#### `users`

| Field | Type | Rule |
|---|---|---|
| `user_id` | TEXT | PK; stable internal identity |
| `auth_subject` | TEXT | Unique external identity subject; no password/token stored here |
| `employee_number` | TEXT | Optional; unique when present |
| `display_name` | TEXT | Required |
| `role` | TEXT | Technician / Supervisor / Manager / Superuser (or normalized role mapping if multi-role is approved) |
| `status` | TEXT | ACTIVE / INACTIVE / SUSPENDED |
| `created_at`, `updated_at` | timestamp | Server-generated |

Authentication credentials remain with the selected identity provider. This table is an application identity/profile mapping, not a credential store. Role cardinality (single role versus multiple role assignments) must be fixed before DDL; v0.1 assumes one effective role per user to avoid inventing a permission model.

#### `teams`, `team_memberships`, and `user_location_scopes`

`teams`: `team_id` PK, `team_code` unique, `team_name`, `status`, timestamps.

`team_memberships`: `membership_id` PK, `team_id` FK, `user_id` FK, `valid_from`, nullable `valid_until`, `status`, `created_by`, timestamps. A user may have historical membership in multiple teams, but overlapping active memberships that make batch assignment ambiguous must be resolved by an explicit business rule. Batch authorization must validate membership at command time.

`user_location_scopes`: `scope_id` PK, `user_id` FK, `work_location_id` FK, `valid_from`, nullable `valid_until`, `status`, `granted_by` FK users, `reason_code`, timestamps. A user may access only active Work Locations covered by an effective scope or a higher-level explicitly defined scope mapping. Do not assume that team membership automatically grants access to every Customer/site. Scope changes must be audited.

#### Competency catalogue

- `skills(skill_id PK, skill_code UNIQUE, skill_name, status)`
- `ticket_skill_requirements(requirement_id PK, ticket_type_id FK, skill_id FK, minimum_level, required_flag, valid_from, valid_until)`
- `user_skills(user_skill_id PK, user_id FK, skill_id FK, level, valid_from, valid_until, verification_status, verified_by nullable)`. Evidence files are separate `attachments` rows owned by exactly one Ticket or User Skill.
- `ticket_types(ticket_type_id PK, type_code UNIQUE, type_name, status)`

The exact competency matrix and certification rules are not yet supplied. These tables define a place for the policy; they do not authorize the system to invent required skills. Until the matrix is approved, skill filtering must be disabled or use only explicitly configured requirements.

### 4.2 Ticket and ownership

#### `tickets`

| Field | Type | Rule |
|---|---|---|
| `ticket_id` | TEXT | PK, opaque stable ID |
| `ticket_ref` | TEXT | Unique human-readable reference; allocation strategy TBD |
| `customer_id` | TEXT | FK → customers |
| `work_location_id` | TEXT | FK → work_locations; must belong to same Customer |
| `ticket_type_id` | TEXT | FK → ticket_types |
| `priority` | TEXT | Controlled priority code |
| `status` | TEXT | QUEUED / IN_PROGRESS / PENDING / AWAITING_VERIFICATION / REVISION / CLOSED / CANCELLED |
| `summary` | TEXT | Short work description |
| `created_by` | TEXT | FK → users |
| `created_at` | timestamp | Server-generated; stable queue ordering |
| `updated_at` | timestamp | Server-generated |
| `due_at` | timestamp nullable | Server-assigned SLA/deadline snapshot; null while no approved SLA/deadline policy applies |
| `version` | INTEGER | Monotonically incremented on canonical mutation |
| `pending_reason_code` | TEXT nullable | Required only when status = PENDING |
| `revision_reason_code` | TEXT nullable | Required while status = REVISION |
| `closed_at` | timestamp nullable | Set only after authorized verification |
| `cancelled_at` | timestamp nullable | Set only after authorized cancellation |

Avoid storing mutable copies of claim owner, executor, and batch ID on Ticket if those facts are already represented by active child rows. If performance later requires a compact current-owner pointer, it must be updated atomically with the child record and tested for consistency; do not introduce it by default.

Ticket state is canonical. Work checklist answers and detailed findings should be stored in separately scoped work-packet/answer tables only after their volume and retention requirements are known; do not place large JSON blobs or photos in the Ticket row.

#### `ticket_claims`

| Field | Type | Rule |
|---|---|---|
| `claim_id` | TEXT | PK |
| `ticket_id` | TEXT | FK → tickets |
| `claim_mode` | TEXT | SELF_CLAIM / SUPERVISOR_DISPATCH |
| `requested_by` | TEXT | FK → users; actor issuing command |
| `assigned_to` | TEXT | FK → users; Technician responsible for claim |
| `assigned_by` | TEXT nullable | FK → users; set for dispatch/reassignment |
| `state` | TEXT | ACTIVE / RELEASED / SUPERSEDED |
| `created_at` | timestamp | Server time |
| `ended_at` | timestamp nullable | Set on release/reassignment |
| `end_reason_code` | TEXT nullable | Controlled reason |
| `version` | INTEGER | Optimistic concurrency |

A partial unique constraint/index must enforce at most one ACTIVE claim per Ticket. Submit Pending and Submit Completion release the active claim when execution ends; a later resume or revision requires a new claim. Manual release closes the claim; reassignment marks the old claim SUPERSEDED and creates the new active claim atomically. Self-claim sets requested_by = assigned_to and assigned_by = null (or actor semantics documented consistently). Supervisor dispatch records the Supervisor as requested_by/assigned_by and the Technician as assigned_to. Never impersonate the assignee.

#### `ticket_executions`

| Field | Type | Rule |
|---|---|---|
| `execution_id` | TEXT | PK |
| `ticket_id` | TEXT | FK → tickets |
| `technician_id` | TEXT | FK → users |
| `started_at` | timestamp | Server accepted execution start |
| `ended_at` | timestamp nullable | Set on pending/completion/cancel/recovery |
| `end_reason_code` | TEXT nullable | Controlled reason |
| `started_by` | TEXT | FK → users; actor issuing Start Work |
| `version` | INTEGER | Optimistic concurrency |

At most one active execution per Ticket. The active execution Technician must match the active claim's assigned_to. If the Ticket is attached to a Mobilization Batch, the Technician must also be an active member of that Batch's assigned Team and have valid Work Location scope and required competency. An explicit atomic reassignment closes the prior execution/claim as applicable before creating the new owner. The execution record is the canonical active-work lock; do not recreate a separate Processor Lock table.

**Why claims and executions remain separate:** a Ticket can be reserved/assigned before work starts. That claim may be released or reassigned without falsely recording work execution. Execution begins only when Start Work is accepted. This preserves the business distinction and avoids using a lock row to represent two different lifecycle facts.

### 4.3 Mobilization

#### `mobilization_batches`

| Field | Type | Rule |
|---|---|---|
| `batch_id` | TEXT | PK |
| `batch_ref` | TEXT | Unique human-readable reference; allocation strategy TBD |
| `customer_id` | TEXT | FK → customers |
| `work_location_id` | TEXT | FK → work_locations; same Customer |
| `team_id` | TEXT | FK → teams |
| `pic_user_id` | TEXT | FK → users; exactly one active PIC |
| `status` | TEXT | OPEN / IN_PROGRESS / RETURNING / CLOSED / CANCELLED |
| `origin_code` | TEXT | Controlled approved origin/base identifier |
| `return_point_code` | TEXT | Controlled designated return point |
| `created_by` | TEXT | FK → users |
| `created_at`, `updated_at` | timestamp | Server-generated |
| `version` | INTEGER | Optimistic concurrency |
| `closed_at`, `cancelled_at` | timestamp nullable | Lifecycle milestones |

Customer and Work Location are stored directly on Batch for bounded reads and historical trip identity. The server validates they match the attached Tickets. Do not derive a historical batch destination from the current Work Location master after the fact.

PIC reassignment updates the current `pic_user_id` and appends a `mobilization_events` record with old/new PIC, actor, reason, and server time. A separate PIC history table is unnecessary unless audit/event query cost later proves otherwise.

#### `mobilization_ticket_memberships`

| Field | Type | Rule |
|---|---|---|
| `membership_id` | TEXT | PK |
| `batch_id` | TEXT | FK → mobilization_batches |
| `ticket_id` | TEXT | FK → tickets |
| `attached_by` | TEXT | FK → users |
| `attached_at` | timestamp | Server time |
| `ended_by` | TEXT nullable | FK → users; actor who detached or closed/cancelled the Batch |
| `ended_at` | timestamp nullable | Null means active membership; set on detach or Batch closure/cancellation |
| `end_type` | TEXT nullable | DETACHED / BATCH_CLOSED / BATCH_CANCELLED |
| `end_reason_code` | TEXT nullable | Required when membership ends |
| `version` | INTEGER | Optimistic concurrency |

Partial unique constraint/indexes enforce:
- at most one active membership per Ticket;
- no duplicate active membership for the same Ticket/Batch pair.

Attach is permitted only when Batch is OPEN or IN_PROGRESS and Customer, Work Location, team, scope, competency, and trip compatibility checks pass. Detach after execution starts is prohibited by default. When a Batch is CLOSED or CANCELLED, its transaction must end all remaining active memberships using end_type BATCH_CLOSED or BATCH_CANCELLED and record the closing actor/time. This releases the Ticket for a later physical trip; it does not change Ticket status. Membership history is retained.

#### `mobilization_events`

| Field | Type | Rule |
|---|---|---|
| `mobilization_event_id` | TEXT | PK |
| `batch_id` | TEXT | FK → mobilization_batches |
| `event_type` | TEXT | BATCH_CREATED / STARTED / RETURN_STARTED / CLOSED / CANCELLED / PIC_CHANGED / EXCEPTION |
| `actor_user_id` | TEXT | FK → users |
| `occurred_at` | timestamp | Server time |
| `batch_version` | INTEGER | Version after accepted transition |
| `reason_code` | TEXT nullable | Required for cancellation/exception/PIC change as applicable |
| `metadata_json` | TEXT nullable | Small structured metadata only; no attachment binary |

Unique event rules must prevent duplicate STARTED and CLOSED milestones for a given trip lifecycle. If future reopening/new trip cycles are allowed, model an explicit trip-cycle number; current rules instead require a new Batch for a new physical trip.

### 4.4 Audit, evidence, sync, and idempotency

#### `ticket_events`

Append-only event log: `ticket_event_id PK`, `ticket_id FK`, `event_type`, `actor_user_id FK`, `occurred_at` (server time), `prior_status`, `new_status`, `ticket_version`, `command_id`, `reason_code nullable`, `metadata_json nullable`.

Record meaningful events only: create, claim/dispatch/release/reassign, execution start/end, pending, completion submission, verification approval/rejection, revision, cancellation, and administrative override. Idempotent retries must not create duplicate events. Do not record page views or ordinary reads.

#### `attachments`

`attachment_id PK`, `entity_type`, `entity_id`, `category`, `r2_object_key UNIQUE`, `content_sha256`, `byte_size`, `media_type`, `uploaded_by FK users`, `created_at`, `upload_state` (LOCAL_PENDING / UPLOADED / VERIFIED / REJECTED), `metadata_json nullable`.

D1 stores metadata only; bytes live in R2. Entity references must be validated by the Worker because a generic polymorphic FK cannot be enforced by a normal relational FK. Attachment upload is resumable/idempotent. The client retains local bytes until server metadata and object integrity are acknowledged.

#### `devices`

`device_id PK`, `user_id FK users`, `device_fingerprint_hash`, `status` (ACTIVE / REVOKED), `registered_at`, `last_seen_at`, `revoked_at nullable`, `revoked_by nullable`. Do not store reusable secrets or raw sensitive hardware identifiers unless justified and protected.

#### `command_receipts`

`command_id PK`, `actor_user_id FK users`, `device_id FK devices nullable`, `command_type`, `entity_type`, `entity_id`, `payload_hash`, `result_code`, `result_json`, `committed_at`, `expires_at`.

A retry with the same command_id and same payload returns the original result. Reuse of command_id with a different payload is rejected. Retention must exceed the maximum supported offline/retry window; exact duration is a policy input. Do not expire receipts while a client may legitimately retry an unacknowledged command.

#### `sync_cursors`

`sync_cursor_id PK`, `user_id FK users`, `device_id FK devices`, `scope_key`, `last_server_sequence` (or opaque cursor), `updated_at`. Unique per user/device/scope. Cursor advances only after the client has durably applied the corresponding delta. Do not use client wall-clock time as the authoritative cursor.

### 4.5 Reporting read model (optional)

`reporting_daily` may hold compact aggregates keyed by date, module, customer, work_location, ticket_type, and status dimensions. Do not build it until report requirements and group-by dimensions are specified. It must be derived/rebuildable and must not become a second authority for Ticket status. Its update mechanism (same transaction vs recoverable outbox) must be benchmarked for D1 write cost.

## 5. Candidate constraints and invariants

These are logical requirements to encode in DDL where possible and otherwise enforce in guarded Worker transactions:

1. Ticket's Work Location belongs to the same Customer.
2. Batch's Work Location belongs to the same Customer.
3. Ticket and Batch must match Customer + Work Location before active membership.
4. At most one ACTIVE claim per Ticket.
5. At most one active execution per Ticket.
6. Active execution Technician equals active claim assignee; if attached to a Batch, that Technician must be an active member of the Batch's assigned Team and pass Work Location scope and required competency checks.
7. At most one active Batch membership per Ticket.
8. Batch can accept membership only in OPEN/IN_PROGRESS.
9. RETURNING/CLOSED/CANCELLED Batch cannot accept a Ticket.
10. Ticket can be claimed only from eligible state and by an authorized actor/assignee.
11. REVISION is distinct from PENDING and QUEUED.
12. Ticket becomes CLOSED only through authorized verification.
13. Batch closure does not close/cancel/verify Tickets.
14. Batch cancellation does not automatically cancel member Tickets.
15. Ticket cancellation and execution/claim release occur atomically where policy allows.
16. A stale expected version cannot overwrite a newer canonical state.
17. A command_id is idempotent and payload-bound.
18. Event actor, reason, server timestamp, and affected entity are retained for privileged actions.

## 6. Candidate indexes — not approved for blanket creation

Index design must follow actual endpoint SQL and local `EXPLAIN QUERY PLAN` plus `meta.rows_read/meta.rows_written` measurement. Avoid adding indexes simply because a column is a foreign key or appears in a possible filter.

| Candidate access path | Candidate index shape | Why it may be needed | Required proof |
|---|---|---|---|
| Claim one Ticket | `tickets(status, priority, created_at, ticket_id)` or scope-specific alternative | Queue retrieval | Compare selective queue query and authorization join; avoid low-selectivity leading columns |
| Active claim by Ticket | Partial unique `ticket_claims(ticket_id) WHERE state='ACTIVE'` | Integrity + point lookup | Verify partial-index support and insert/update write cost |
| Active execution by Ticket | Partial unique `ticket_executions(ticket_id) WHERE ended_at IS NULL` | Integrity + point lookup | Verify execution transition cost |
| Active batch membership by Ticket | Partial unique `mobilization_ticket_memberships(ticket_id) WHERE ended_at IS NULL` | Integrity + point lookup | Verify membership transition cost |
| Batch contents | `mobilization_ticket_memberships(batch_id, attached_at, membership_id)` | Bounded batch detail | Measure expected batch sizes and pagination |
| Recommendations | `tickets(customer_id, work_location_id, status, priority, created_at, ticket_id)` | Same Customer/Site eligible candidates | Prove rows scanned for max-20 keyset page; consider claim/skill authorization joins |
| User's active claims | `ticket_claims(assigned_to, state, created_at)` | Technician work queue | Only if this is a frequent measured endpoint |
| Batch active list | `mobilization_batches(team_id, status, updated_at, batch_id)` | Team/PIC active trips | Only if active-batch list is a frequent endpoint |
| Ticket audit timeline | `ticket_events(ticket_id, occurred_at, ticket_event_id)` | Bounded detail history | Apply pagination; test retention/volume |
| Delta feed | monotonic server sequence key | Incremental sync | Choose a global or partitioned sequence only after contention/write-cost analysis |

**Important:** partial unique indexes enforce correctness but still incur index maintenance on active/inactive transitions. Every candidate must be included in Rows Written simulation. Do not create every listed index in one migration before benchmarking.

## 7. Transaction boundaries (logical contracts)

| Command | Records that must commit atomically | Required guard |
|---|---|---|
| Create Ticket | Ticket + creation event + command receipt + reference allocation | Valid Customer/Work Location and authorized creator |
| Self-claim | Active claim + Ticket event + command receipt | Ticket eligible, actor authorized, no active claim |
| Supervisor dispatch | Active claim/assignment + Ticket event + receipt | Supervisor scope; named active Technician eligible |
| Start Work | Active execution + Ticket status/version + event + receipt | Claim active; actor is assigned Technician; no active execution |
| Submit Pending | Ticket status/version + close execution + release active claim + event + receipt | Active execution/version; reason/evidence policy; release makes Ticket available for a later valid claim |
| Submit Completion | Ticket status AWAITING_VERIFICATION + close execution + release active claim + event + receipt | Active execution/version; required evidence complete; verification queue owns next step |
| Verify approve/reject | Ticket status/version + event + receipt | Authorized verifier; rejection reason; distinct REVISION state |
| Reassign | Close old execution/claim as applicable + new claim + events + receipt | Authorized Supervisor/Superuser; preserve prior history |
| Create Batch | Batch + creation event + receipt | Valid PIC/team/customer/location and authorization |
| Attach Ticket | Membership + batch version/event + receipt | Ticket eligible for batch; Batch OPEN/IN_PROGRESS; no active membership |
| Detach Ticket | Close membership + event + receipt | PIC/Supervisor; reason; no active execution unless approved exception |
| Start/return/close Batch | Batch status/version + one mobilization event + receipt | Legal transition, PIC/Supervisor authority, no duplicate milestone |
| Cancel Batch | Batch status/version + cancellation event + receipt | Reason; per-Ticket disposition is explicit and separate |
| Cancel Ticket | Ticket status/version + release active execution/claim + event + receipt | Authorized role/reason and policy |
| Sync Ticket work packet | Ticket-specific accepted work data + state transition/event + receipt | Actor/device valid; expected version; payload schema valid |

Every transaction requires local fault injection at statement boundaries. A failed transaction must not leave a claim without its event/receipt, an execution without the matching Ticket transition, or an active membership attached to an ineligible Batch.

## 8. Read/write cost controls

- Operational screens return bounded projections, not full rows or unbounded event history.
- Recommendation query is triggered only after a successful first claim or explicit refresh; maximum 20 rows per page; keyset pagination; no separate COUNT.
- Ticket claim, execution, and membership checks should be point lookups protected by unique constraints, not repeated correlated scans across all Tickets.
- Batch lifecycle events are batch-level, not duplicated for each member Ticket.
- Do not maintain Customer/Site summary counters unless local full-cycle simulations prove they save more reads than their extra writes and index maintenance.
- Do not add a heartbeat write per online/offline client unless the recovery policy requires it and the cost is budgeted.
- Use per-Ticket independent outcomes for multi-claim; avoid a giant transaction whose failure rolls back unrelated Tickets.
- Sync only changed records/events after a server cursor; no full database replication. Do not introduce a single globally incremented sequence row without proving its write cost; compare per-entity version feeds or partitioned change cursors in the sync design.
- Report queries use bounded aggregates or archive, not live full-table scans.
- Simulate initial Ticketing load (80–150 Tickets/day) and future 8–15x Ticket volume; do not multiply concurrency by that factor without new evidence.
- Include KKH, SK24J, P2H, other modules, audit, sync, and index maintenance in the whole-system budget.
- Internal acceptance ceiling remains 3.5M D1 Rows Read/day and 70K Rows Written/day. The simulation must show reserve, not merely touch the ceiling.

## 9. Open technical inputs before DDL

The logical model can proceed, but these must be resolved before final DDL or implementation:

1. **Reference format/allocation:** whether Ticket/Batch refs are assigned online or allocated in blocks; uniqueness scope and gap tolerance.
2. **Authentication and roles:** identity provider, single-role versus multi-role model, and existing user/team/location authorization tables to reuse.
3. **Work packet structure:** exact checklist, finding, part, and evidence fields per Ticket type; avoid a generic oversized JSON design.
4. **Competency matrix:** required skills/certificates and verification source.
5. **Origin/return master:** controlled codes and whether different teams have different bases.
6. **Command receipt retention:** maximum offline interval/retry horizon and safe receipt expiry.
7. **Sync ordering:** whether one global server sequence is affordable or a partitioned cursor is required.
8. **Audit and legal retention:** retention periods and archival/restore obligations.
9. **Attachment constraints:** allowed formats, maximum file size, photo compression, upload retry, and integrity verification.
10. **Maximum batch size:** not inferred from the 20-item recommendation page limit.

These are policy/technical inputs, not reasons to invent values. Use conservative defaults only where already specified in the finalized business rules.

## 10. ERD review gates

Before DDL:
- Verify every finalized business rule maps to a table, constraint, or guarded command.
- Review whether claim and execution separation preserves self-claim, dispatch, pending, reassignment, and offline recovery.
- Review composite Customer/Work Location integrity.
- Review active partial unique constraints and event idempotency.
- Validate all state transitions and transaction contracts.
- Define the exact work packet tables from real checklist requirements.
- Select only indexes that pass local EXPLAIN and read/write measurement.

After ERD review:
1. Normalize state-transition matrix and command payload/result contracts.
2. Draft DDL in an isolated local branch.
3. Build local Workers/D1-compatible full-cycle workload simulation.
4. Compare old Group Claim and new Ticket-centric design using identical synthetic business volumes.
5. Project full-system Rows Read/Written including index maintenance and reserve.
6. Only if local simulation passes correctness and quota gates may a separate, quota-safe hosted test be proposed. Hosted D1 is not the next step.

**No production implementation, hosted D1 test, KKH change, PR merge, or paid service is authorized by this ERD draft.**
