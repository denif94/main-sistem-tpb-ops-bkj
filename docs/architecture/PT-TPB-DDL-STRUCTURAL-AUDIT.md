> **HISTORICAL AUDIT SNAPSHOT — POLICY OVERRIDE 2026-12-24.** DDL-A02 and all competency lookup/index recommendations are superseded for MVP. No competency or safety workflow is to be implemented. Use the owner-approved Policy Decision Register and current DDL draft. This file is historical evidence, not current implementation authority.

# PT TPB DDL v0.1 — Structural Audit

**Status:** Architecture review only; not approved for deployment  
**Branch:** `architecture/pttpb-redesign-stage-1`  
**Scope:** DDL, ERD/Data Dictionary, State-Transition/Command Contracts, and the SQLite smoke-test harness.

## 1. Executive result

The DDL remains a useful core-schema draft, but it is **not ready for implementation or hosted D1 testing**. The central Ticket/Claim/Execution/Batch separation is consistent with the approved business rules. Several operational details still require query-level validation and policy configuration.

Current structure contains 21 tables, 24 indexes (10 unique/partial-unique and 14 non-unique), and 15 triggers: 6 append-only event guards plus 9 lifecycle/relationship integrity guards. The DDL is kept under `docs/architecture/`; it is not a migration and has only been loaded in the isolated local D1-compatible test runtime, never in hosted or production D1.

## 2. Findings and required treatment

### DDL-A01 — Overdue recommendation semantics were not represented in Ticket schema

**Severity:** Medium; corrected in current draft.

The recommendation contract orders overdue work ahead of ordinary work, but the original Ticket row had no due timestamp. The DDL now includes nullable `tickets.due_at`.

- `due_at` is a server-assigned snapshot, not a client-controlled field.
- It remains NULL until an approved SLA/deadline policy exists.
- No SLA duration, customer-specific commitment, or overdue grace period has been invented.
- The queue query must treat NULL as “no configured deadline”, not as overdue.
- The current queue index does not prove that the complete priority/deadline ordering is index-supported. Validate with EXPLAIN and Rows Read before changing it.

### DDL-A02 — Competency lookup path measured; one selective index retained in draft

**Severity:** Medium; production integration still required.

The local competency claim test now checks that every active required skill has a current `VERIFIED` user-skill record at or above the configured minimum level, within its validity window, and linked to an `ACTIVE` skill master. It rejects missing, pending, rejected, expired, insufficient-level, and inactive-skill credentials; expired requirements and optional requirements do not block a claim.

Synthetic benchmark with 1,000 unrelated user-skill rows and eight claim attempts:
- Without the candidate index: 5,149 Rows Read; EXPLAIN reports `SCAN us`.
- With `user_skills(user_id, skill_id, verification_status)`: 60 Rows Read; EXPLAIN reports an indexed SEARCH.
- Rows Read reduction: 98.83%.
- A user-skill insert increased from 2 to 3 Rows Written in the local D1-compatible runtime (one extra index write).

Decision: retain `ix_user_skills_claim_eligibility` in the review DDL draft because the measured read reduction is large relative to one extra write per user-skill mutation. Reassess using the full operational workload before deployment. No index is added yet for `ticket_skill_requirements`; its small lookup path has not demonstrated a net benefit. If the competency matrix is not configured for a Ticket Type, no skill requirement is invented.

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

When a Batch is CLOSED or CANCELLED, all remaining active membership rows must be ended in the same `DB.batch()` command using `BATCH_CLOSED` or `BATCH_CANCELLED`. This releases Tickets for later trips without changing their Ticket status. A new DDL trigger rejects a terminal Batch transition while any active membership remains. The Worker command must still perform membership-end and Batch-state updates in one atomic `DB.batch()`; the trigger alone cannot prove transaction grouping. Regression tests cover both close and cancellation, and reattachment to a later Batch.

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

The dedicated local Workers D1-compatible harness now passes schema/constraint smoke tests and bounded query experiments. However, the full command-cycle Rows Read/Rows Written workload replay has not been completed.

The next validation must continue in a local Workers D1-compatible runtime and include:
- schema creation and foreign-key enforcement;
- uniqueness and lifecycle constraints;
- rollback injection at every statement boundary for each multi-statement command;
- command receipt replay and payload-hash mismatch;
- realistic queue, recommendation, competency, and Batch lookups;
- Rows Read and Rows Written including index maintenance.

### DDL-A09 — Device registration and revocation now have an audited local prototype

**Severity:** High for access control; local prototype implemented, production gates remain.

The DDL now includes:
- `ux_devices_one_active_per_user`, enforcing at most one ACTIVE device per user;
- `device_events`, with append-only UPDATE/DELETE rejection triggers;
- `ix_device_events_user_occurred` for bounded device history lookup.

The local Worker prototype provides:
- Firebase UID to ACTIVE D1 user resolution for first-device registration;
- `POST /api/v1/devices/register`, rejecting a second active device and preventing reuse of a revoked device ID;
- `POST /api/v1/devices/{device_id}/revoke`, aligned with the target API contract, restricted to SUPERUSER, and blocking self-revocation;
- idempotent command receipts and atomic device + audit + receipt writes;
- injected receipt-insert failures proving rollback for both registration and revocation.

Local D1-compatible test run #286 passed 12/12 device lifecycle tests, including a concurrent first-device registration race (one winner, one conflict, one active device, one event, one receipt). The API is disabled unless `DEVICE_API_ENABLED=true`.

Limitations: tests use synthetic RS256 keys/JWKS, not a live Firebase project; there is no browser device-management UI, cryptographic device proof-of-possession, all-Superuser-lost recovery, or whole-system row-cost measurement. This is not production approval.

### DDL-A10 — Execution ownership is bound to an immutable active Claim

**Severity:** High; corrected in the review draft and covered by local regression tests.

The earlier schema stored `technician_id` on an Execution without a declarative relationship to the Claim that authorized the work. The draft now stores `ticket_executions.claim_id` with a foreign key to `ticket_claims` and adds integrity guards that:

- permit Execution creation only when the referenced Claim is ACTIVE and its Ticket and assignee match the new Execution;
- prevent Claim identity (`claim_id`, `ticket_id`, `assigned_to`) and Execution ownership identity from being rewritten;
- prevent releasing/superseding a Claim while its Execution is still active.

The Worker must end the Execution before releasing the Claim. This matches the existing pending-command statement order. A redundant composite UNIQUE index was considered and rejected: Claim primary-key lookup plus triggers enforces the same relationship without adding an index write to every Claim mutation. This remains a draft design and must be included in the full D1 workload measurement.

### DDL-A11 — Batch membership enforces exact Customer and Work Location compatibility

**Severity:** High; corrected in the review draft.

Membership INSERT/UPDATE triggers require the Ticket and Batch to have the same Customer and exact Work Location. They also reject adding membership to a Batch outside OPEN/IN_PROGRESS. The guards use existing primary-key lookups and introduce no additional index.

No cross-location exception workflow is implemented. Until an explicitly authorized and audited exception model is designed, the DDL enforces the strict one-Customer/one-Work-Location rule.

### DDL-A12 — Terminal Batch state requires all memberships to be ended

**Severity:** High; corrected in the review draft.

A trigger rejects changing a Batch to CLOSED or CANCELLED while any membership remains active. The command implementation must end memberships with the correct end type and actor, then update Batch state in the same atomic D1 batch. Batch close/cancel still does not close, cancel, or verify member Tickets. Per-Ticket cancellation disposition and checks for unstarted claims remain Worker-command responsibilities and are not fully represented by this DDL.

### DDL-A13 — Work Packet template and execution ownership guards

**Severity:** High for implementation integrity; added to the isolated Work Packet DDL experiment, not the base DDL.

The separate PT-TPB-WORK-PACKET-DDL-EXPERIMENT-v0.1.sql now enforces:
- activated template schema/version identity cannot be rewritten;
- activated templates cannot be deleted; retired versions are immutable;
- packet creation starts in DRAFT and requires an ACTIVE matching template;
- packet creator must be the Technician who owns the active Execution for an IN_PROGRESS Ticket;
- schema and payload SHA-256 fields require 64-character lowercase hexadecimal values.

Local Workers D1-compatible Work Packet tests now pass 8/8, including template immutability, inactive-template rejection, wrong execution owner, and direct-submit rejection. This experiment is not folded into the base DDL and has no production Worker command endpoint. The Worker must still calculate and compare the actual payload/template hashes and validate the payload against the approved template.

### DDL-A14 — Attachment-link UPDATE could bypass submitted-packet immutability

**Severity:** High; corrected in the isolated Work Packet DDL experiment.

The original UPDATE guard checked only whether the old packet was submitted. A link could be moved from a draft packet to a submitted packet by changing its packet/Ticket/attachment references. The trigger now also requires the new target packet to remain DRAFT and match the new Ticket. A regression test covers this bypass; the Work Packet suite passes 8/8.

### DDL-A15 — R2 attachment protocol remains a local helper, not an integrated upload service

**Severity:** High for release readiness; prototype boundary confirmed.

The local R2 emulator tests cover accepted-command gating, server-side SHA-256, metadata read-back, retry reconciliation, object-key collision, and read-back integrity. However, the helper is not connected to an authenticated Worker route or the Work Packet command. Maximum byte size, media allowlist, concurrent upload races, resumable upload, orphan cleanup/retention, and hosted R2 quota/latency remain unimplemented or unmeasured. Do not treat the six local R2 tests as an end-to-end attachment service.

## 3. Index inventory and provisional query paths

The indexes in the draft are candidates, not approved final indexes. The current set covers:
- Ticket queue by Work Location and status;
- Ticket lookup by Customer/Work Location/status;
- claim lookup by assignee/state;
- execution lookup by Technician/active state;
- active Batch membership lookup;
- Team Membership and Location Scope authorization lookup;
- one ACTIVE device per user;
- Ticket, Batch, and Device event history;
- attachment state lookup;
- receipt time-based retention/archival lookup.

Competency lookup, active Batch discovery, and exact recommendation ordering still need query-plan evidence. Avoid adding indexes based solely on a guessed future workload: every index adds write and storage cost.

## 4. Validation status

- Schema/constraint smoke test: **PASS** on local Workers D1-compatible runtime, run #34 (5/5 DDL tests).
- Expanded 10,000-Ticket recommendation query test: **PASS**, run #35 (6/6 DDL tests); 992 Rows Read for 20 returned rows, with temporary B-tree sort.
- Candidate composite recommendation index experiment: **REJECTED**, run #36 (7/7 DDL tests); query Rows Read changed from 992 to 996, sort remained, and one Ticket insert Rows Written increased from 5 to 6.
- 100,000-Ticket recommendation scale test: **PASS as a test**, run #37 (8/8 DDL tests); 9,996 Rows Read for 20 returned rows, with temporary B-tree sort.
- Detailed benchmark: `docs/technical/PT-TPB-DDL-LOCAL-QUERY-SCALE-EXPERIMENT.md`.
- Workers D1-compatible simulation: **executed for schema constraints and query-scale experiments**; it is not hosted D1 evidence.
- Full whole-system Rows Read/Rows Written workload simulation: **not run**.
- Local device lifecycle prototype: **11/11 tests PASS** in run #286, including idempotent replay, second-device rejection, revoked-device rejection, Superuser-only revocation, self-revocation guard, immediate online rejection after revocation, and injected rollback.
- Local test run #286: POC 42/42; DDL/command/Worker/device suite 62/62; Work Packet 6/6; IndexedDB 27/27; real Chromium 10/10.
- Firebase verifier tests use synthetic RS256 keys and injected JWKS. Live Google JWKS retrieval and a real Firebase project were **not tested**.
- Latest full local CI on branch `fix/phase-1-timestamp-units`, commit `deab46c`: **SUCCESS**. It passed existing POC-01 tests, the expanded DDL/Claim/Execution/Batch integrity suite, Work Packet schema experiment, browser-local IndexedDB tests, and real Chromium offline-storage tests. See [workflow run #51354791620](https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51354791620).
- Hosted Cloudflare D1: **not run and remains blocked**.

No KKH, production database, live PT TPB data, paid service, or hosted D1 resource was touched by these tests.

### Latest isolated repair-branch validation — Run #355

GitHub Actions Run #355 on branch fix/phase-1-timestamp-units, commit 2a0b359, completed successfully:
- DDL syntax/core validator: PASS.
- POC-01 local suite: 43/43.
- Base DDL/command/Worker suite: 69/69.
- Isolated Work Packet schema experiment: 8/8.
- IndexedDB/offline suite: 28/28.
- Real Chromium offline-storage checks: 10/10.
- Total: 148 automated tests plus 10 browser checks.

The Work Packet experiment measured one minimal packet insert at 3 Rows Read / 5 Rows Written, attachment metadata insert at 1 / 6, and attachment-link insert at 2 / 4. Combined for one packet with one evidence item: 6 Rows Read / 15 Rows Written. This corrects the earlier 3 Rows Read aggregate in the Work Packet proposal. All measurements are local Workers D1-compatible only.

## 5. Gate decision

**Gate remains HOLD.**

Before DDL can become a migration:
1. Redesign the recommendation query to avoid the measured 9,996 Rows Read / 20-result behavior at 100,000 Tickets, while preserving business ordering.
2. Complete the Ticket work-packet/evidence model and missing command contracts.
3. Implement and locally test command transactions, idempotent replay, stale-version rejection, and rollback at every statement boundary.
4. Benchmark all hot query paths and index write amplification with synthetic workload data.
5. Demonstrate whole-system projected usage below 3.5 million D1 Rows Read and 70 thousand Rows Written per day, retaining the agreed reserve.

Only after these gates pass should a separate migration draft be prepared for explicit review. No migration is authorized by this report.
