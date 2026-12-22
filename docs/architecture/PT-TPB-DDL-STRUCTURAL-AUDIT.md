# PT TPB DDL v0.1 — Structural Audit

**Status:** Architecture review only; not approved for deployment  
**Branch:** `architecture/pttpb-redesign-stage-1`  
**Scope:** DDL, ERD/Data Dictionary, State-Transition/Command Contracts, and the SQLite smoke-test harness.

## 1. Executive result

The DDL remains a useful core-schema draft, but it is **not ready for implementation or hosted D1 testing**. The central Ticket/Claim/Execution/Batch separation is consistent with the approved business rules. Several operational details still require query-level validation and policy configuration.

Current structure contains 20 tables, 21 indexes (9 unique/partial-unique and 12 non-unique), and 4 append-only event triggers. The DDL is kept under `docs/architecture/`; it is not a migration and has not been applied to any database.

## 2. Findings and required treatment

### DDL-A01 — Overdue recommendation semantics were not represented in Ticket schema

**Severity:** Medium; corrected in current draft.

The recommendation contract orders overdue work ahead of ordinary work, but the original Ticket row had no due timestamp. The DDL now includes nullable `tickets.due_at`.

- `due_at` is a server-assigned snapshot, not a client-controlled field.
- It remains NULL until an approved SLA/deadline policy exists.
- No SLA duration, customer-specific commitment, or overdue grace period has been invented.
- The queue query must treat NULL as “no configured deadline”, not as overdue.
- The current queue index does not prove that the complete priority/deadline ordering is index-supported. Validate with EXPLAIN and Rows Read before changing it.

### DDL-A02 — Competency lookup paths are not indexed yet

**Severity:** Medium; measurement required.

The DDL includes `ticket_skill_requirements` and `user_skills`, but no dedicated indexes for the expected eligibility check by Ticket Type, Technician, Skill, verification state, and validity interval.

Candidate indexes to benchmark (not yet added):
- `ticket_skill_requirements(ticket_type_id, required_flag, skill_id)`
- `user_skills(user_id, skill_id, verification_status)`

Do not add both automatically. Build representative data, capture EXPLAIN QUERY PLAN and Rows Read, then include index-maintenance Rows Written in the comparison. If the competency matrix remains unconfigured, the skill gate stays disabled as already specified.

### DDL-A03 — Effective-date validity is a server-side invariant

**Severity:** Medium; command contract requirement.

Current partial unique indexes use `status = 'ACTIVE'` for Team Membership and Work Location Scope. A row whose `valid_until` has passed but whose status remains ACTIVE still occupies the unique slot.

Every authorization query must check both:
- lifecycle status is ACTIVE; and
- `valid_from <= server_now` and (`valid_until IS NULL OR valid_until > server_now`).

Grant/replacement commands must close the previous row (status INACTIVE, valid_until set) atomically before creating a replacement. Do not use the partial index as proof that a time-limited grant is currently valid.

The same effective-date rule applies to competency requirements and user skills. Expired competency records must not authorize execution even if their status was not yet administratively changed.

### DDL-A04 — Batch membership release is a required atomic close operation

**Severity:** High; represented in the current draft and contracts.

When a Batch is CLOSED or CANCELLED, all remaining active membership rows must be ended in the same `DB.batch()` command using `BATCH_CLOSED` or `BATCH_CANCELLED`. This releases Tickets for later trips without changing their Ticket status. The local validator now includes a regression case for reattaching the same Ticket to a later Batch after membership end.

### DDL-A05 — Event version is descriptive, not unique

**Severity:** High; corrected in current draft.

A single Ticket or Batch command may legitimately append multiple meaningful events under one resulting entity version. Event tables must not enforce uniqueness on (entity_id, entity_version). Retry idempotency belongs to `command_receipts`, whose unique key is (actor_user_id, device_id, command_id).

### DDL-A06 — Command receipt and event retention are unresolved

**Severity:** Medium; policy decision required.

Receipts and append-only events grow with usage. No retention period or archive/compaction procedure is encoded. Do not delete receipts while clients may still retry commands within the supported retry window. Define receipt retention, event retention, and archive verification before production implementation.

### DDL-A07 — Work packet and operational evidence schema is intentionally incomplete

**Severity:** High for implementation readiness; explicitly out of scope for this DDL.

The current DDL does not yet model checklists, findings, parts, structured repair decisions, photo requirements, or report-ticket payloads. Attachments only store metadata and an R2 object key. This draft cannot yet support the complete Ticket business workflow.

### DDL-A08 — D1 compatibility and quota efficiency are not proven

**Severity:** Critical gate.

The stock-SQLite smoke harness is not a Workers D1-compatible simulation. No current passing run is available for the latest DDL revision. No local Rows Read/Rows Written workload replay has been completed for the current schema and indexes.

The next validation must use a local Workers D1-compatible runtime and include:
- schema creation and foreign-key enforcement;
- uniqueness and lifecycle constraints;
- rollback injection at every statement boundary for each multi-statement command;
- command receipt replay and payload-hash mismatch;
- realistic queue, recommendation, competency, and Batch lookups;
- Rows Read and Rows Written including index maintenance.

## 3. Index inventory and provisional query paths

The indexes in the draft are candidates, not approved final indexes. The current set covers:
- Ticket queue by Work Location and status;
- Ticket lookup by Customer/Work Location/status;
- claim lookup by assignee/state;
- execution lookup by Technician/active state;
- active Batch membership lookup;
- Team Membership and Location Scope authorization lookup;
- Ticket and Batch event history;
- attachment state lookup;
- receipt time-based retention/archival lookup.

Competency lookup, active Batch discovery, and exact recommendation ordering still need query-plan evidence. Avoid adding indexes based solely on a guessed future workload: every index adds write and storage cost.

## 4. Validation status

- Schema/constraint smoke test: **not yet verified for the latest revision**.
- The previous Actions attempt reached schema creation but stopped at a fixture-arity error. Fixtures were changed to use explicit column lists afterward.
- No successful Actions run has been observed for the latest validator revision.
- A dedicated Workers D1-compatible DDL test harness is now prepared under `poc/poc-01/test/ddl-draft.test.js`, using a separate local D1 binding/config so it does not collide with the legacy POC schema. CI is configured to invoke it, but no successful workflow run is available yet.
- Workers D1-compatible simulation: **prepared, not executed/verified**.
- Rows Read/Rows Written simulation: **not run**.
- Hosted Cloudflare D1: **not run**.

No KKH, production database, live PT TPB data, paid service, or hosted D1 resource was touched by this audit.

## 5. Gate decision

**Gate remains HOLD.**

Before DDL can become a migration:
1. Obtain a passing smoke/constraint run on the exact latest commit.
2. Run local Workers D1-compatible transaction and rollback tests.
3. Complete the Ticket work-packet/evidence model and the missing command contracts.
4. Benchmark query paths and index write amplification with synthetic workload data.
5. Demonstrate whole-system projected usage below 3.5 million D1 Rows Read and 70 thousand Rows Written per day, retaining the agreed reserve.

Only after these gates pass should a separate migration draft be prepared for explicit review. No migration is authorized by this report.
