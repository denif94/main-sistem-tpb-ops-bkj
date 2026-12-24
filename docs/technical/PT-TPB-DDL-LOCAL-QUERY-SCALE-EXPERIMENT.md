> **EXPERIMENTAL TEST EVIDENCE — NOT A PRODUCTION READINESS CERTIFICATE.** This report applies only to the exact POC version, test data, environment and test scope recorded below. Do not infer hosted-provider, production, Android-device, capacity, security or operational readiness. For current verified CI results and remaining gates, use `docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md` and `AI-START-HERE.md`.

# PT TPB DDL v0.1 — Local Query Scale and Index Experiment

**Status:** Local Workers D1-compatible simulation; not hosted Cloudflare D1.  
**Branch:** `architecture/pttpb-redesign-stage-1`  
**Commit under test:** `27d2c9c69e192455db8ec381a875585652339eb7`  
**Workflow:** Run #37 — `51091703041` (success)  
**Scope:** Synthetic Ticket recommendation ordering and one candidate index experiment only.

## 1. Results

All tests in the run passed:
- Legacy POC local suite: 17/17.
- PT TPB DDL suite: 8/8.
- DDL initialized successfully on the isolated local Workers D1-compatible binding.
- No hosted D1, production database, KKH data, or paid service was used.

### Query scale

The tested recommendation query filters one Work Location and the statuses REVISION, QUEUED, and PENDING, then orders REVISION first, followed by the combined urgent/overdue bucket, then creation time and Ticket ID. It returns at most 20 rows.

| Total synthetic Tickets | Work Locations | Rows Read | Rows Written | Query plan |
|---:|---:|---:|---:|---|
| 10,000 | 20 | 992 | 0 | Indexed search + temporary B-tree sort |
| 100,000 | 20 | 9,996 | 0 | Indexed search + temporary B-tree sort |

The 10x increase in fixture size produced approximately 10.08x Rows Read for this query. This is a scale observation for this synthetic distribution, not a daily operational forecast.

At 100,000 Tickets, the query still uses `ix_tickets_queue_location_status_created` to narrow by Work Location and Status, but SQLite reports `USE TEMP B-TREE FOR ORDER BY`. The CASE-based business ordering is not satisfied by the current index.

### Candidate composite index experiment

Candidate index tested and then dropped:
```sql
CREATE INDEX ix_experiment_ticket_recommendation
ON tickets(work_location_id, status, priority, due_at, created_at, ticket_id);
```

| Measurement | Without candidate index | With candidate index |
|---|---:|---:|
| One Ticket insert Rows Written | 5 | 6 |
| Recommendation query Rows Read | 992 | 996 |
| Temporary B-tree sort | Yes | Yes |

**Decision: reject this candidate index.** It did not reduce the query's Rows Read, did not remove the temporary sort, and added one Rows Written to the measured Ticket insert (5 to 6, +20% in this single local operation). It was experimental and is not part of the DDL.

## 2. Interpretation

1. The existing queue index is useful for location/status filtering.
2. The current recommendation query remains inefficient at larger retained Ticket counts because business ordering requires a temporary sort after the indexed filter.
3. Blindly adding a wider composite index is not justified. The measured candidate was worse on both observed dimensions.
4. A better next experiment is query-shape redesign: bounded status/priority buckets or separate indexed candidate retrievals with deterministic merge, while preserving REVISION-first and urgent/overdue ordering. Any split query must prove it cannot omit a later urgent/overdue candidate from the top 20.
5. No new production index should be added until the redesigned query shows a measurable net improvement after index-maintenance writes are included.

## 3. What this does not prove

This is not a full recommendation implementation. The benchmark does not include:
- active claim/execution exclusion;
- user Work Location scope and team membership authorization;
- competency/skill requirements;
- Ticket assignment eligibility and server-side revalidation;
- pagination beyond the first page;
- command receipts, audit/event writes, attachment metadata, or sync;
- multi-user concurrency;
- Ticket lifecycle command transactions;
- other PT TPB modules or daily workload replay.

The 100,000-Ticket fixture is a query-plan stress dataset, not an approved production retention horizon. Local Workers D1-compatible Rows Read/Rows Written are comparative evidence only; hosted D1 Query Insights remains authoritative, but hosted testing is still blocked.

## 4. Gate

**DDL structural smoke tests: PASS.**  
**Recommendation query efficiency: FAIL / redesign required.**  
**Full command-cycle simulation: NOT RUN.**  
**Whole-system daily budget: NOT PROVEN.**  
**Gate 2: HOLD.**

Keep the internal whole-system ceilings at 3.5 million Rows Read/day and 70 thousand Rows Written/day, including index maintenance and all modules. Do not run hosted D1 tests until the local full-cycle simulation meets those ceilings with reserve.


## 5. Unsorted queue and Customer-filter row-read experiment — Run #42

**Workflow:** Run #42 — `51097173500` (success), commit `e27f44d80fc9375a5cf4195d5cab9b6b34a4c1f5`.  
**Runtime:** Local Workers D1-compatible runtime; not hosted Cloudflare D1.  
**Fixture:** 100,000 synthetic Tickets, 20 Work Locations, one synthetic Customer.  
**Suite:** Legacy POC 17/17; DDL suite 9/9.

The experiment removed all automatic ORDER BY clauses and measured the proposed 10-row first page, Customer filtering, and search as a separate diagnostic. The current queue design subsequently removes search entirely:

| Query shape | Returned | Rows Read | Rows Written | Plan |
|---|---:|---:|---:|---|
| Work Location + eligible statuses, no sort, LIMIT 10 | 10 | **11** | 0 | Existing queue index |
| Customer only + eligible statuses, no sort, LIMIT 10 | 10 | 17 | 0 | Customer/location/status index, customer prefix |
| Customer + Work Location + eligible statuses, no sort, LIMIT 10 | 10 | **11** | 0 | Customer/location/status index |
| Summary contains search (`LIKE '%term%'`) | 1 | **5,001** | 0 | Queue index then scan/filter |
| Exact Ticket ID search | 1 | **1** | 0 | Ticket primary-key index |

### Interpretation

1. Removing automatic sorting reduced the first-page query from 9,996 Rows Read to 11 in this synthetic fixture, while returning 10 rows. This is a comparative local result, not a hosted guarantee.
2. The Customer filter did not add a meaningful read penalty when paired with the Work Location constraint and its current composite index.
3. A leading-wildcard contains search remains expensive: one matching result required 5,001 Rows Read. Keeping a generic contains-search over large text fields would undermine the queue optimization.
4. Exact primary-key lookup required one Row Read. Search should therefore be field-aware: exact Ticket ID/reference lookup should use indexed identifiers; broad text search needs a separately designed full-text strategy and separate write-amplification test.
5. The unsorted query result has no guaranteed stable order. A page number / OFFSET approach can repeat or skip rows as Tickets change. Before implementation, pagination must define a stable cursor order. An index-ordered keyset cursor is preferable to OFFSET, but its exact query plan and Rows Read must be benchmarked. "No user-visible sorting" does not mean the database can promise stable pagination without a cursor order.

### Current best candidate

- Keep server-side eligibility restriction: only actionable statuses are returned; do not include CLOSED/CANCELLED.
- Apply authorized Work Location scope in the backend.
- Optional Customer filter; do not scan all customers/locations outside the user's scope.
- No business-priority sorting on the default queue.
- 10 results per page.
- Use keyset pagination with a stable indexed cursor after its query plan is proven.
- Separate exact identifier search from free-text search. Do not implement `LIKE '%term%'` across summary/reference/customer fields as the default search path.
- Test full-text search (including FTS index maintenance writes) before deciding whether broad text search is retained.

**Gate remains HOLD:** this experiment only covers first-page queue retrieval and simple search predicates. It does not include authorization joins, active claim/execution exclusions, skills, full-text indexing, stable pagination, full command cycles, sync, audit writes, or other modules. No hosted D1 test was run.


## 6. Numeric Vehicle ID exact-search experiment — Run #43

**Workflow:** Run #43 — `51098351029` (success), commit `67dd1bf304e4a5a7aed5eae726d25f9f87396345`.  
**Runtime:** Local Workers D1-compatible runtime; not hosted Cloudflare D1.  
**Fixture:** 100,000 synthetic Vehicle-to-Ticket lookup rows, 20 Work Locations, 5,000 distinct numeric Vehicle IDs.  
**Suite:** Legacy POC 17/17; DDL suite 10/10.

The DDL v0.1 currently has no Vehicle entity or Vehicle ID field. Therefore this experiment used a separate local-only fixture table; it did not change the operational DDL.

| Query shape | Returned | Rows Read | Query plan |
|---|---:|---:|---|
| Exact Vehicle ID + Work Location, without index | 10 | **45,001** | Full table scan |
| Exact Vehicle ID + Work Location, with composite index | 10 | **10** | Indexed search |

Candidate index:
```sql
CREATE INDEX ix_vehicle_search_location_id
ON vehicle_search_fixture(work_location_id, vehicle_id);
```

Additional observations:
- One matching Vehicle ID may return multiple Tickets; the result is capped at 10. Production behavior must define whether the UI lists Tickets or a Vehicle detail with related Tickets.
- Same numeric Vehicle ID values were deliberately allowed at different Work Locations. Work Location scoping is therefore part of the lookup and authorization predicate.
- Vehicle ID was stored as TEXT with digits-only validation. Input `00001` preserved leading zeros and matched correctly.
- Invalid alphanumeric input `12A34` matched zero rows.
- Measured insert Rows Written were 3 without and 3 with the candidate index in this local fixture. This is one isolated insert measurement, not proof of zero write overhead for hosted D1 or bulk updates.

### Recommendation

For the search field, accept digits only and use exact equality, never `LIKE '%term%'`. Keep Vehicle ID stored as TEXT to preserve formatting/leading zeros. Include the authorized Work Location (or authorized scope predicate) in the lookup. The composite index is a strong candidate for a real Vehicle master / Ticket-to-Vehicle relationship, but must be tested against the final normalized schema and complete write lifecycle before adoption.

**Gate remains HOLD:** the local fixture demonstrates a large read reduction for exact numeric lookup, but it is not a test of a production Vehicle schema, real data distribution, multiple vehicle associations, stable queue pagination, full-text needs, or complete authorization/command cycles. No hosted D1 request was made.


## 6. Queue search removal and Customer-only filter retest — Run #48

**Workflow:** Run #48 — `51100066469` (failure), commit `45acb7b493102415e939c89b4763c4bb4bbb050e`.  
**Failure cause:** the newly added formatted Vehicle ID test attempted to create `vehicle_search_fixture`, which already existed from the preceding numeric Vehicle ID test in the same isolated D1 test database. This was a fixture/table-name collision, not a query assertion failure. The legacy POC suite passed 17/17; the DDL suite had 10 passes and 1 fixture setup failure.

The user then removed the search option from the Ticket queue. The numeric and formatted Vehicle ID queue-search experiments were removed from the active test suite. The replacement test isolates the queue and measures only:
- default queue: mandatory Work Location + actionable statuses, no sorting, LIMIT 10;
- optional Customer filter: same Work Location + Customer + actionable statuses, LIMIT 10;
- Customer filter with a candidate composite index, including query plan and Rows Read.

Fixture: 100,000 Tickets, 20 Customers, 20 Work Locations, five statuses. No search predicate is included.

**Current design:** no search control or search query in the Ticket queue; one optional Customer filter; no status filter; no automatic business sorting; 10 results per page. Backend still restricts to actionable statuses and the user's authorized Work Location.

**Retest status:** pending GitHub Actions execution. No Rows Read result is claimed yet. Candidate Customer index must be evaluated against insert/update write amplification before retention. Stable pagination and full authorization/eligibility remain unproven.


## 7. Customer-only queue filter retest — Run #49

**Workflow:** Run #49 — `51101028550` (success), commit `327b930fc3e7b79b10f5a81c95ee3dfe4e5eb58f`.  
**Runtime:** Local Workers D1-compatible runtime; not hosted Cloudflare D1.  
**Suite:** Legacy POC 17/17; DDL suite 9/9. Total 26/26 tests passed.

The failed Run #48 was a test-fixture collision: the two sequential Vehicle ID tests attempted to create the same fixture table. The revised test removes Vehicle ID and all search tests from the queue suite and measures only default queue retrieval and optional Customer filtering.

Fixture: 100,000 synthetic queue rows, 20 Customers, 20 Work Locations, five statuses.

| Query | Returned | Rows Read | Rows Written | Query plan |
|---|---:|---:|---:|---|
| Default queue, Work Location + actionable statuses, LIMIT 10 | 10 | **12** | 0 | Existing location/status index |
| Customer filter, without dedicated Customer index | 10 | **12** | 0 | Existing location/status index |
| Customer filter, with candidate composite index | 10 | **12** | 0 | Candidate covering index |

Candidate index:
```sql
CREATE INDEX ix_queue_fixture_location_customer_status
ON queue_customer_fixture(work_location_id, customer_id, status, ticket_id);
```

### Interpretation

1. The default unsorted 10-row queue reads 12 rows in this fixture.
2. Applying Customer filter also reads 12 rows without a dedicated Customer index.
3. Adding a dedicated Customer index does not reduce measured Rows Read (12 to 12). Its covering-index plan changes, but no read benefit is demonstrated.
4. Therefore **do not retain the candidate Customer index based on this test**. It would add index maintenance cost without measured Rows Read reduction.
5. The test is synthetic and the Customer distribution aligns with Work Location; it does not prove behavior for skewed Customer sizes or the final normalized production schema.
6. The query test does not yet include all real authorization joins, active claim/execution exclusions, competency checks, stable keyset pagination, or full-cycle writes.

### Current queue design decision

- No search control or search query in the Ticket queue.
- One optional Filter by Customer control.
- No status filter in the UI.
- No automatic business sorting.
- Backend still enforces actionable statuses and authorized Work Location.
- 10 Ticket rows per page.
- No new Customer index adopted from this experiment.

**Gate remains HOLD.** Local queue retrieval test: PASS. Customer filter: PASS. Additional Customer index benefit: NOT DEMONSTRATED. Stable pagination and full command-cycle / whole-system budget: NOT PROVEN. No hosted D1 test was run.


## 8. Authorized keyset pagination — Run #55

**Workflow:** Run #55 — `51102078730` (success), commit `131e6b2b634b47edcd1170aece9ee104da0e60f9`.  
**Runtime:** Local Workers D1-compatible runtime; not hosted Cloudflare D1.  
**Suite:** POC 17/17; DDL 10/10; total 27/27 passed.

The first attempt (Run #54) failed because the synthetic fixture accidentally assigned one Customer to each Work Location, leaving the selected Customer absent from the chosen location. The fixture was corrected so each Work Location contains all 20 Customers; the test now asserts that distribution before measuring. Run #55 passed.

The test uses 100,000 rows, 20 Customers, 20 Work Locations, duplicate `created_at` values, one active authorized Work Location for the test user, and actionable-status filtering. It traverses three default pages and two Customer-filtered pages using the stable cursor `(created_at, ticket_id)`.

### Rows Read comparison

| Index shape | Default page 1 | Default page 2 | Customer page 1 | Customer page 2 |
|---|---:|---:|---:|---:|
| Current `(work_location_id, status, created_at, ticket_id)` | 26 | 29 | 222 | 238 |
| Add `(work_location_id, created_at, ticket_id, status)` | **11** | **12** | 188 | — |
| Also add `(work_location_id, customer_id, created_at, ticket_id, status)` | — | — | **11** | **12** |

Current plan uses the status-first index and a temporary B-tree sort. The ordered alternative uses the Work Location + created-time index and does not report a temporary sort. The Customer-specific alternative uses its covering index.

### Correctness checks passed

- Only the test user's authorized Work Location is eligible.
- Only `REVISION`, `QUEUED`, and `PENDING` rows are returned.
- Cursor is the pair `created_at, ticket_id`, so duplicate timestamps do not create duplicate/omitted rows across pages.
- First three default pages contain 30 unique Ticket IDs in stable order.
- Customer filter is retained on subsequent pages and returns only the selected Customer.
- Results from candidate index shapes match baseline result IDs.

### Decision

The current index shape is measurably inefficient for keyset pagination with multiple actionable statuses. The ordered index reduces default page reads from 26/29 to 11/12. Customer-filter reads fall from 222/238 to 11/12 only when the Customer-leading alternative is also present.

**Do not yet add either candidate to the production DDL.** The test so far measures reads and query plans, not the extra index maintenance for the full create/claim/status/verification lifecycle. A follow-up local test is measuring insert and status-update Rows Written for the current index, the ordered index, and the Customer index. Keep the architecture gate HOLD until those write costs and full command-cycle cost are reviewed.
