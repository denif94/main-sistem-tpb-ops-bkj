> **OWNER POLICY OVERRIDE — 2026-12-24.** This review contains historical competency-table/index findings that are superseded. The owner has removed Competency Matrix calculations, competency gates, and all in-app safety workflows from the MVP. Current DDL contains no skills, user_skills, or ticket_skill_requirements tables/indexes. Use the current DDL draft and Policy Decision Register as implementation authority; old competency benchmark data is historical only.

# PT TPB DDL v0.1 — Design Review Notes

**Status:** Draft for architecture review; not approved for deployment  
**Branch:** `architecture/pttpb-redesign-stage-1`  
**DDL source:** [PT-TPB-DDL-DRAFT-v0.1.sql](./PT-TPB-DDL-DRAFT-v0.1.sql)  
**Structural audit:** [PT-TPB-DDL-STRUCTURAL-AUDIT.md](./PT-TPB-DDL-STRUCTURAL-AUDIT.md)  
**Query budget/simulation plan:** [PT-TPB-D1-QUERY-BUDGET-SIMULATION-PLAN-v0.1.md](./PT-TPB-D1-QUERY-BUDGET-SIMULATION-PLAN-v0.1.md)  
**Competency benchmark:** [PT-TPB-COMPETENCY-CLAIM-GATE-INDEX-BENCHMARK.md](../technical/PT-TPB-COMPETENCY-CLAIM-GATE-INDEX-BENCHMARK.md)  
**R2 attachment protocol:** [PT-TPB-R2-ATTACHMENT-PROTOCOL-v0.1.md](./PT-TPB-R2-ATTACHMENT-PROTOCOL-v0.1.md)  
**Local D1 test:** [ddl-draft.test.js](../../poc/poc-01/test/ddl-draft.test.js) · [Vitest config](../../poc/poc-01/vitest.ddl.config.js)

## 1. Scope

This draft translates the current ERD and State-Transition/Command Contracts into D1/SQLite-compatible table definitions and database constraints. It is deliberately stored under `docs/architecture/`, not under a migration directory.

Included:
- Customer, Work Location, User, Team, location scope, Ticket Type, Skill and competency-policy structures.
- Ticket, claim, execution, Mobilization Batch and membership history.
- Ticket and Batch business-event history.
- Attachment metadata, registered devices, and idempotency receipts.
- Partial unique indexes for active claim, execution and Batch membership.
- A small access-path index set, including the measured competency lookup index `ix_user_skills_claim_eligibility`.

Excluded because policy or workload evidence is not ready:
- Ticket work-packet/checklist/finding/parts schema.
- SLA policy configuration; `tickets.due_at` is a nullable server snapshot only and is not calculated until policy is approved.
- Human-readable Ticket/Batch reference allocation.
- Sync cursor/feed implementation.
- Reporting aggregates.
- Customer/Site summary counters.
- Batch-cancellation per-Ticket disposition persistence.
- Retention/archival implementation.

## 2. Key integrity choices

| Invariant | Database enforcement | Server transaction still required |
|---|---|---|
| Ticket and Work Location belong to the same Customer | Composite foreign key | Validate active master records and actor scope |
| At most one active claim per Ticket | Partial unique index | Claim authorization, status eligibility, idempotency |
| At most one active execution per Ticket | Partial unique index | Active claim/assignee match and legal state transition |
| At most one active Batch membership per Ticket | Partial unique index over rows with ended_at IS NULL | Batch state, Customer/Location/team compatibility; Batch close/cancel must end remaining memberships atomically |
| No duplicate active Ticket membership in the same Batch | Partial unique index | Attach/detach authorization |
| Device belongs to the command actor | Composite foreign key | Device must not be revoked; session must be valid |
| One receipt per actor/device/command key | Unique constraint | Compare payload hash and return original result |
| Audit history cannot be edited/deleted accidentally | Append-only triggers on Ticket/Batch events | Retention/export policy and privileged access |
| Ticket/Batch lifecycle timestamps align with terminal state | CHECK constraints | State transitions, version increments and event insertion |

The database does **not** by itself prove that an active execution belongs to the active claim assignee, that a Technician belongs to the Batch Team, or that the user has a current Work Location scope. Those checks must be included in the same guarded command transaction as the state changes.

## 3. Important implementation rules

1. Every accepted canonical mutation increments the relevant entity version exactly once.
2. The command transaction writes canonical state, claim/execution/membership changes, event history, and idempotency receipt atomically through Worker `DB.batch()`; do not issue explicit BEGIN/COMMIT/ROLLBACK statements through D1.
3. For multi-Ticket claim, each Ticket has an independent command/receipt outcome; a conflict on one Ticket must not roll back unrelated successful Tickets.
4. Submit Pending and Submit Completion end execution and release the active claim in the same transaction.
5. Verification approval sets CLOSED; rejection sets REVISION. Worker submission must never set CLOSED.
6. Batch closure/cancellation must end all remaining active membership rows as BATCH_CLOSED/BATCH_CANCELLED in the same transaction; it must not silently change Ticket status or cancel Tickets.
7. The application must not trust actor, role, assignment, status, or scope supplied by the client.
8. Local work remains in IndexedDB until server acknowledgement; DDL does not implement local storage or synchronization.

Event version fields are descriptive, not unique keys: multiple legitimate audit events may share one Ticket/Batch version. Event tables therefore do not impose uniqueness on `(entity_id, entity_version)`; the command receipt is the retry/idempotency boundary.

## 4. Index policy

The SQL file includes a deliberately small set of access-path indexes. Each non-unique performance index must be justified by EXPLAIN QUERY PLAN, Rows Read reduction, and its incremental Rows Written cost.

### Competency lookup index

`ix_user_skills_claim_eligibility(user_id, skill_id, verification_status)` is retained in this review draft after a local synthetic benchmark with 1,000 unrelated user-skill rows:

- Nine claim attempts before index: 5,149 Rows Read; query plan `SCAN us`.
- Same attempts with index: 60 Rows Read; query plan `SEARCH us USING INDEX`.
- Measured Rows Read reduction: 98.83%.
- One user-skill insert increased from 2 to 3 Rows Written in the local D1-compatible runtime.

The index is a measured candidate, not proof of hosted D1 cost. It is included in the draft because the read reduction is substantial and the measured incremental cost is one extra row write per user-skill mutation. Reassess using actual credential-change volume and the complete operational workload before deployment.

No dedicated `ticket_skill_requirements` index is added yet; its lookup path has not demonstrated a net benefit at realistic policy volume.

Partial unique indexes that enforce business invariants are not optional performance indexes; their write cost is part of the integrity budget and must be included in simulation. No queue counters, summary tables, global sequence rows, or global sync-sequence rows are introduced in this draft.

## 5. Open items carried forward

- Confirm identity provider and whether one role per user is sufficient.
- Confirm whether PIC eligibility requires active Team membership, Supervisor authority, location scope, or a defined combination.
- Confirm whether an active Team membership / location scope is closed by setting status INACTIVE when its validity window ends.
- Define approved priority codes, reason-code catalogue, and Ticket type list.
- Define verifier separation-of-duty policy.
- Define Ticket reference and Batch reference format/allocation.
- Define sync cursor strategy without a shared global write hotspot.
- Define command-receipt retry horizon and retention.
- Define attachment size/type limits and evidence policy.
- Define company/legal retention and archive requirements.

## 6. Current validation status

Latest full local validation: GitHub Actions Run #139 (run ID `51203649215`) — **60 automated tests passed and 6 real-Chromium browser checks passed**.

- Existing POC-01 local Workers D1-compatible suite: 17/17.
- PT TPB DDL and command-receipt suites: 28/28 (16 DDL tests + 12 receipt/idempotency tests).
- IndexedDB outbox suite: 9/9, including schema v1-to-v2 migration, bounded keyset paging, conflict reconciliation, and multi-connection duplicate-enqueue behavior.
- Real Chromium: 6/6 offline storage checks passed, including full page reload persistence and atomic rollback when evidence insertion fails.
- Ten independent Ticket lifecycles were executed concurrently by ten synthetic Technician actors. The local simulation recorded 665 Rows Read and 970 Rows Written across 70 commands and 300 SQL statements.
- Authorization SQL tests reject expired/future Work Location scopes, expired Team membership, inactive users, wrong roles, wrong Teams, and missing scope.
- Competency SQL tests reject missing, pending, rejected, expired, insufficient-level, and inactive-skill credentials. Expired and optional competency policies do not block claims.
- The competency index benchmark reduced Rows Read from 5,149 to 60 (98.83%) in the synthetic fixture, with one extra Rows Written per user-skill insert. The eligibility predicate also rejects a verified user-skill record when its Skill master is inactive.

All these measurements are local Workers D1-compatible or real-browser test results. They do **not** establish hosted Cloudflare D1 quota use, production Worker handler correctness, or full-system daily capacity. The latest DDL structural audit and query-budget plan remain the governing design records.

## 7. Validation gates

### Completed in local test environments

- SQL syntax and foreign-key smoke validation.
- Constraint tests for duplicate active Claim, Execution and Batch Membership.
- Append-only Ticket/Batch event guard tests.
- Local atomic rollback and lifecycle-model tests, including Ticket Claim/Start/Submit/Verify and Batch attach/close behavior.
- Workers D1-compatible local runtime tests, including ten concurrent independent Ticket lifecycles.
- IndexedDB outbox persistence, schema migration, keyset paging, conflict retention/reconciliation, and four real-Chromium offline storage checks.
- Competency gate predicate tests and a measured user-skill index tradeoff.

### Still required before DDL acceptance or production implementation

- Production Worker command handlers and authorization middleware; current SQL tests are models, not end-to-end API tests.
- Complete lifecycle rollback coverage for all final business commands, including Batch cancellation and administrative recovery.
- Actual IndexedDB-to-Worker sync, idempotent conflict resolution, attachment upload to R2, server-side hash verification, resumable uploads, and orphan cleanup.
- Approved competency matrix, skill levels, verifier separation-of-duty, role/scope administration, and recovery grace period.
- Full-system workload simulation across Ticketing/Reports, KKH, SK24J, P2H and other modules, including query/index writes, audit, sync and attachments.
- Daily whole-system projections at or below 3.5M Rows Read and 70K Rows Written, with the agreed reserve.
- Architecture/ERD cross-check and closure of remaining business/legal policy gaps.

**Overall DDL gate remains HOLD.** Passing local tests does not authorize hosted D1 load tests, migration, production deployment, KKH changes, PR merge, or any paid service. Hosted D1 remains prohibited until local host-like simulations and aggregate budget projections meet the agreed thresholds.
