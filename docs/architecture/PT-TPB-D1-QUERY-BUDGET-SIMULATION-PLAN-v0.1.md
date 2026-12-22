# PT TPB D1 Query Budget and Local Simulation Plan v0.1

**Status:** Test specification; no D1 workload has been executed from this document.  
**Branch:** `architecture/pttpb-redesign-stage-1`  
**Related:** DDL Draft v0.1, DDL Structural Audit, workload assumptions in project context.

## 1. Hard operating envelope

The whole PT TPB application must stay within the internal daily ceiling:

| Metric | D1 Free daily quota | Internal ceiling (70%) |
|---|---:|---:|
| Rows Read | 5,000,000 | 3,500,000 |
| Rows Written | 100,000 | 70,000 |

These are aggregate limits across all modules, API endpoints, audit rows, sync receipts, and index maintenance. The Ticketing module cannot consume the full application ceiling.

Provisional module allocation (planning only, not measured):

| Workload | Rows Read/day | Rows Written/day |
|---|---:|---:|
| Ticketing + Ticket Report | 2,000,000 | 40,000 |
| KKH + SK24J | 700,000 | 15,000 |
| P2H | 300,000 | 7,000 |
| Other modules/integrations | 200,000 | 3,000 |
| Reserve inside the 70% ceiling | 300,000 | 5,000 |
| **Total** | **3,500,000** | **70,000** |

Do not treat this allocation as observed consumption. Aggregate D1 metrics remain authoritative.

## 2. Confirmed initial workload envelope

- Operational Tickets + Ticket Reports combined: 80–150 new/processed Tickets per day.
- Ticketing concurrent users: 8–10 simultaneously active.
- The future 8–15x growth factor applies to Ticket volume only; it does not imply a matching increase in concurrent users.
- KKH, SK24J, P2H: one use per user per day; daily active-user counts remain unspecified.
- Other modules are expected to be at or below KKH-level activity unless later measured.

The first simulation must use the upper initial Ticket volume (150/day) and 10 concurrent users. Future volume scenarios must be separate and must not silently multiply concurrency.

## 3. Command paths to measure

Measure the full command cycle, not just one INSERT:

| Command path | Reads to measure | Writes to measure |
|---|---|---|
| Create Ticket | Customer/Location/type authorization, duplicate/idempotency lookup, Ticket insert preconditions | Ticket, event, receipt, index maintenance |
| Claim/dispatch | Ticket status/version, scope, role, claim uniqueness | Claim, Ticket event, receipt, index maintenance |
| Start Work | Active claim, Technician/team/scope/competency, Ticket/Batch state | Execution, Ticket state/version/event, receipt |
| Submit Pending | Active execution/claim, Ticket version, evidence metadata | End execution/claim, Ticket state/reason/event, receipt |
| Submit Completion | Same as Pending plus required evidence checks | End execution/claim, AWAITING_VERIFICATION, event, receipt |
| Verify approve/reject | Ticket state/version, verifier permission, evidence references | CLOSED or REVISION, event, receipt |
| Recommendation | Customer + exact Work Location + statuses + scope/team/competency + active claims | No writes unless the user explicitly claims a selected Ticket |
| Batch create/attach/detach | PIC/team/scope, Ticket compatibility, membership state | Batch/membership/event/receipt |
| Batch start/return/close/cancel | Batch version/state, active executions, membership dispositions | Batch + events + membership end rows + receipts |
| Sync upload/download | Receipt lookup, expected entity version, changed records only | Receipts, accepted command changes, attachment metadata |
| Attachment upload acknowledgement | Attachment owner/state/hash | Attachment metadata state and audit/receipt as required |

For every command, record SQL executions, Rows Read, Rows Written, duration, and success/conflict outcome. Count index maintenance. Do not estimate cost by number of returned rows.

## 4. Synthetic data sizes

Use deterministic synthetic fixtures only. Do not copy production or KKH data.

| Dataset | Purpose |
|---|---|
| 1,000 Tickets | Functional correctness and basic query-plan checks |
| 10,000 Tickets | Initial selectivity and pagination checks |
| 100,000 Tickets | Stress query-plan and index selectivity |
| 150 new Tickets/day | Initial upper-bound daily command-cycle replay |
| 10 concurrent command actors | Initial concurrency target |

For every Ticket fixture, include varied statuses, priorities, Customers, Work Locations, creation ages, optional due_at values, claims, execution history, Batch membership history, and attachment metadata. Distribute active rows realistically; do not make all rows eligible for the same query.

No retention horizon has been approved. Therefore 100,000 Tickets is a query-plan test size, not a claim about expected retained production volume.

## 5. Query-plan and index experiments

For each hot query:
1. Capture `EXPLAIN QUERY PLAN` with the current DDL.
2. Record local D1-compatible Rows Read/Rows Written.
3. Repeat with one candidate index added or removed.
4. Include the write cost of inserts, state changes, membership changes, and history appends.
5. Keep an index only when it produces a measurable net benefit against the full command cycle.

Specific paths still requiring evidence:
- Ticket queue retrieval without business sorting, including stable keyset pagination and user Work Location scope.
- Search by exact Ticket identifier/reference and numeric Vehicle ID (digits-only, exact equality, Work Location scoped); broad full-text search is not the default and requires separate evidence.
- Competency eligibility by Ticket Type and Technician/Skill.
- Current Team Membership and Work Location Scope.
- Active Batch discovery for PIC/team.
- Ticket and Batch event history.
- Receipt lookup and retention/archival scans.

Do not add the candidate competency indexes listed in the structural audit until this experiment demonstrates benefit.

## 6. Acceptance criteria

A local host-like run passes only when all conditions hold:

- All DDL tables, indexes, foreign keys, and triggers initialize successfully in the Workers D1-compatible runtime.
- Duplicate active claims, executions, and Batch memberships are rejected.
- Valid lifecycle closure allows a Ticket to enter a later Batch.
- All invalid transitions are rejected without partial writes.
- Failure injection at each statement boundary proves atomic rollback.
- Duplicate command replay returns the original outcome without duplicate business events or mutations.
- Same command ID with a different payload hash is rejected as an idempotency conflict.
- Stale versions and revoked devices cannot overwrite canonical state.
- Query pagination is bounded and does not perform unneeded full counts.
- The complete initial daily workload, across all specified modules or explicit conservative placeholders for unknown DAU, remains under the internal 3.5m Rows Read / 70k Rows Written ceiling.
- The model retains enough headroom for unmeasured modules; do not use the entire 70% envelope for Ticketing.

A local simulation is not proof of actual hosted D1 metering. Hosted testing remains blocked until local simulation passes and a quota-safe, low-volume hosted validation plan is separately approved.

## 7. Current status

- Dedicated local Workers D1-compatible DDL harness executed successfully in GitHub Actions run #34: POC 17/17 and DDL 5/5 tests passed.
- Expanded query tests passed in run #35: DDL 6/6, including a 10,000-Ticket recommendation query.
- Candidate index experiment passed in run #36: DDL 7/7. The candidate composite index was rejected because it did not reduce Rows Read or remove the temporary sort and increased one measured Ticket insert from 5 to 6 Rows Written.
- 100,000-Ticket sorted recommendation query in run #37 returned 20 rows but read 9,996 rows and used a temporary B-tree for ordering.
- Run #42 passed: POC 17/17 and DDL 9/9. With sorting removed, an indexed Work Location + actionable-status query returned 10 rows at 11 Rows Read. Customer + Work Location returned 10 rows at 11 Rows Read. A leading-wildcard summary search returned one row at 5,001 Rows Read; exact Ticket ID lookup returned one row at 1 Rows Read.
- Run #43 passed: POC 17/17 and DDL 10/10. A separate 100,000-row local Vehicle lookup fixture returned 10 matches at 10 Rows Read using exact digits-only Vehicle ID + Work Location with a composite index, versus 45,001 Rows Read without the index. Vehicle ID is not yet modeled in the DDL; this was a local-only fixture.
- Detailed measurements and interpretation: `docs/technical/PT-TPB-DDL-LOCAL-QUERY-SCALE-EXPERIMENT.md`.
- Schema/constraint smoke tests now pass locally. The first-page queue query looks efficient in this fixture, but stable pagination, broad text search, full eligibility predicates, and complete command-cycle Rows Read/Rows Written replay are not yet proven.
- Failure injection across every command boundary, command receipt replay/payload mismatch, stale version/device revocation, competency eligibility, and all-module daily workload remain untested.
- Hosted D1: prohibited at this stage.

**Decision: HOLD.** Adopt unsorted first-page retrieval as the leading candidate, not as a production-approved query. Next prove stable indexed keyset pagination, model Vehicle and Ticket-to-Vehicle relationships, then validate exact numeric Vehicle ID search on that normalized schema and add Work Location scope, competency, active claim/execution exclusions, and full command-cycle read/write accounting. Do not prepare a production migration or run hosted D1 yet.
