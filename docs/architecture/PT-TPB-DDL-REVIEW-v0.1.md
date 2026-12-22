# PT TPB DDL v0.1 — Design Review Notes

**Status:** Draft for architecture review; not approved for deployment  
**Branch:** `architecture/pttpb-redesign-stage-1`  
**DDL source:** [PT-TPB-DDL-DRAFT-v0.1.sql](./PT-TPB-DDL-DRAFT-v0.1.sql)  
**Structural audit:** [PT-TPB-DDL-STRUCTURAL-AUDIT.md](./PT-TPB-DDL-STRUCTURAL-AUDIT.md)  
**Query budget/simulation plan:** [PT-TPB-D1-QUERY-BUDGET-SIMULATION-PLAN-v0.1.md](./PT-TPB-D1-QUERY-BUDGET-SIMULATION-PLAN-v0.1.md)  
**Local D1 test:** [ddl-draft.test.js](../../poc/poc-01/test/ddl-draft.test.js) · [Vitest config](../../poc/poc-01/vitest.ddl.config.js)

## 1. Scope

This draft translates the current ERD and State-Transition/Command Contracts into D1/SQLite-compatible table definitions and database constraints. It is deliberately stored under `docs/architecture/`, not under a migration directory.

Included:
- Customer, Work Location, User, Team, location scope, Ticket Type, Skill and competency-policy structures.
- Ticket, claim, execution, Mobilization Batch and membership history.
- Ticket and Batch business-event history.
- Attachment metadata, registered devices, and idempotency receipts.
- Partial unique indexes for active claim, execution and Batch membership.
- A small candidate set of access-path indexes.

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

The SQL file includes candidate indexes for known query paths, not blanket approval to deploy them. Before acceptance, compare each index against the same representative full-cycle workload with the index absent/present and record:
- EXPLAIN QUERY PLAN;
- Rows Read per command and per daily scenario;
- Rows Written including index maintenance;
- storage footprint and write latency where measurable.

A candidate index must be removed if its incremental write cost does not produce a net system-level benefit. Partial unique indexes that enforce business invariants are not optional performance indexes; their write cost is part of the integrity budget and must be included in simulation.

No queue counters, summary tables, global sequence rows, or global sync-sequence rows are introduced in this draft.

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

- GitHub Actions run #13 (run ID `51085648215`) successfully executed the DDL script through SQLite schema creation, then stopped at the first fixture insert because the test supplied 11 values to the 10-column `user_location_scopes` table.
- The fixture was corrected in a later commit. A successful rerun has not yet been observed, so constraint smoke tests are **not yet counted as passing**.
- The DDL has since been revised for Batch membership end-state, competency evidence attachment ownership, explicit fixture column lists, and nullable server-assigned `due_at`; the current revision still requires a fresh smoke run.
- An isolated Workers D1-compatible DDL test harness and CI invocation have been prepared; no successful workflow run has been observed yet.
- No Rows Read/Rows Written full-cycle workload simulation has been completed for this DDL revision.
- The latest DDL structural audit and query-budget test plan are documented in the linked reports above.

## 7. Validation gates

DDL v0.1 is not accepted until all of the following are complete:

- SQL syntax and foreign-key smoke validation.
- Constraint tests for duplicate active claim, execution and membership rejection.
- Append-only event guard tests.
- Atomic rollback tests for Ticket claim/start/submit/verify and Batch attach/close/cancel command sequences.
- Workers D1-compatible local host simulation, not only stock SQLite syntax checks.
- Full-cycle workload simulation including index maintenance, retries, sync, audit and attachments metadata.
- Daily whole-system projections remain at or below 3.5M Rows Read and 70K Rows Written, with the agreed reserve.
- Architecture and ERD cross-check, including all explicit policy gaps.

**No hosted Cloudflare D1 request, migration, production deployment, KKH change, PR merge, or paid service is authorized by this draft.**
