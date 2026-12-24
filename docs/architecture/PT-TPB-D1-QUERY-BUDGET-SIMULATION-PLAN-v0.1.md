> **HISTORICAL QUERY/COMPETENCY BENCHMARK — SUPERSEDED 2026-12-24.** Competency eligibility rows and user-skill index measurements below are historical experiments only. Owner decision removes Competency Matrix, skill requirements, and all competency gates from MVP. Do not use those benchmark results to add skill tables/indexes or Claim/Execution filters. Current queue/authorization design excludes competency calculations.

# PT TPB D1 Query Budget and Local Simulation Plan v0.1

**Status:** Local Workers D1-compatible simulations are being executed and recorded below; no hosted Cloudflare D1 workload has been run.  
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
- Ticket queue has no search control or search predicate. It has only an optional Customer filter, mandatory authorized Work Location scope, actionable-status restriction, no automatic business sorting, and a 10-row page limit.
- Competency eligibility by Ticket Type and Technician/Skill.
- Current Team Membership and Work Location Scope.
- Active Batch discovery for PIC/team.
- Ticket and Batch event history.
- Receipt lookup and retention/archival scans.

The user-skill eligibility index `ix_user_skills_claim_eligibility(user_id, skill_id, verification_status)` has now demonstrated a local benefit and is retained in the review DDL: 5,149 to 60 Rows Read (98.83% reduction) over nine synthetic claim attempts with 1,000 unrelated user-skill rows, at one additional Rows Written per user-skill insert. No `ticket_skill_requirements` index is added because its net benefit has not been demonstrated.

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

### Latest validated local snapshot — Run #139

GitHub Actions Run #139 (`51203649215`) completed successfully:

- Existing POC-01 local Workers D1-compatible tests: 17/17.
- PT TPB DDL, command receipt/idempotency, and local R2 attachment tests: 34/34 (16 DDL + 12 receipt + 6 R2).
- IndexedDB outbox tests: 9/9.
- Local R2 attachment protocol tests: 6/6; no hosted R2 calls.
- Real Chromium offline-storage checks: 6/6.
- Total: 60 automated tests and 6 browser checks passed.

Key measured paths in the same local D1-compatible environment:

| Scenario | Rows Read | Rows Written | Scope |
|---|---:|---:|---|
| One full 10-command Ticket lifecycle | 78 | 155 | One synthetic Ticket, includes Pending and resume in a second Batch |
| Ten parallel seven-command Ticket lifecycles | 665 total | 970 total | Ten independent Tickets, ten Technician actors, one Customer/Work Location |
| Competency lookup, no user-skill index | 5,149 | — | Nine claim attempts, 1,000 unrelated user-skill rows |
| Competency lookup, with user-skill index | 60 | — | Same fixture; 98.83% lower Rows Read |
| User-skill insert, no index / with index | — | 2 / 3 | One additional index row write per user-skill insert |

Additional correctness evidence:
- Ten independent concurrent Ticket lifecycles closed all ten Tickets, released all ten Claims, closed all ten Batches, and left zero active executions or memberships.
- Ten actors racing for one Ticket produced one winner and nine conflicts; nine other Tickets were independently claimable.
- Claim authorization rejected expired/future location scopes, expired Team membership, inactive users, wrong role, wrong Team, and missing scope.
- Competency gate rejected missing, pending, rejected, expired, insufficient-level, and inactive-Skill credentials; expired requirement policies and optional requirements did not block.
- IndexedDB/Chromium tests covered v1-to-v2 migration, network-offline storage, evidence rollback, bounded pagination, terminal conflict preservation, and full page-reload persistence.

### What is still unproven

- All measurements above are local Workers D1-compatible or real-browser tests, not hosted D1 metering.
- Ten-actor lifecycle is a synthetic SQL model, not production Worker handlers or the complete Ticket Report workflow.
- The complete daily workload across Ticketing/Reports, KKH, SK24J, P2H, and other modules has not been simulated end-to-end.
- Actual IndexedDB-to-Worker sync and production Worker upload endpoints remain unimplemented. R2 upload/hash behavior is only tested against a local R2 emulator; resumable uploads, hosted R2 quotas, and orphan cleanup remain unproven.
- Full authorization middleware, Supervisor dispatch, competency administration, role/scope changes, and Superuser recovery are not end-to-end tested.
- Daily aggregate projections against the 3.5M Rows Read / 70K Rows Written ceilings remain pending.

**Decision: HOLD.** Local correctness and selected query paths have progressed, but whole-system capacity is not yet proven. Hosted D1 remains prohibited until the full local workload model meets the agreed reserve thresholds.

### Queue UI revision (Dec 22, 2026)
- Search has been removed from the Ticket queue; no Vehicle ID or free-text search query is executed from this screen.
- The only optional queue filter is Customer.
- No automatic business sorting and no status filter in the UI.
- Backend continues to enforce actionable Ticket statuses and authorized Work Location.
- Page size is 10.
- Customer-only filter retest passed locally; see `docs/technical/PT-TPB-DDL-LOCAL-QUERY-SCALE-EXPERIMENT.md`.


### Customer-only queue filter retest — Run #49
- Workflow Run #49 (`51101028550`) succeeded: legacy POC 17/17 and DDL 9/9, total 26/26.
- 100,000-row isolated fixture: default unsorted queue with Work Location + actionable statuses returned 10 rows at 12 Rows Read.
- Customer filter without dedicated Customer index: 10 rows at 12 Rows Read.
- Customer filter with candidate `(work_location_id, customer_id, status, ticket_id)` index: 10 rows at 12 Rows Read.
- Candidate Customer index did not reduce Rows Read; do not adopt based on this test.
- Queue has no search control, only optional Customer filter; no UI status filter or automatic business sorting; page size 10.
- Local first-page queue and Customer filter test PASS. Stable keyset pagination, complete authorization/eligibility, command-cycle cost, and whole-system daily budget remain NOT PROVEN. Hosted D1 remains prohibited.


### Authorized keyset pagination — Run #55
- Run #55 (`51102078730`) passed: POC 17/17 and DDL 10/10, total 27/27.
- Fixture: 100,000 Tickets, 20 Customers, 20 Work Locations; every Work Location contains all 20 Customers; duplicate creation timestamps; one active authorized Work Location scope.
- Stable cursor: `(created_at, ticket_id)`; 10 rows/page; actionable statuses only.
- Three default pages and two Customer-filter pages passed with no duplicate IDs, stable ordering, correct Customer restriction, and scope restriction.
- Current status-first index read 26/29 rows for default pages and 222/238 for Customer-filter pages.
- Alternative ordered index `(work_location_id, created_at, ticket_id, status)` read 11/12 for default pages.
- Adding Customer-leading alternative `(work_location_id, customer_id, created_at, ticket_id, status)` read 11/12 for Customer-filter pages.
- Candidate indexes remain benchmark-only until insert/status-update and full command-cycle Rows Written costs are measured. Do not alter production DDL yet.
- Run #54 initially failed because the fixture accidentally correlated Customer to Work Location; Run #55 corrected distribution and passed.
- Current gate: keyset correctness PASS in local simulation; index write amplification and full command-cycle budget remain pending; hosted D1 prohibited.
