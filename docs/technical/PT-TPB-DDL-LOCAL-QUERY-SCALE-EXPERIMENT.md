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


## 5. Unsorted queue and search row-read experiment — Run #42

**Workflow:** Run #42 — `51097173500` (success), commit `e27f44d80fc9375a5cf4195d5cab9b6b34a4c1f5`.  
**Runtime:** Local Workers D1-compatible runtime; not hosted Cloudflare D1.  
**Fixture:** 100,000 synthetic Tickets, 20 Work Locations, one synthetic Customer.  
**Suite:** Legacy POC 17/17; DDL suite 9/9.

The experiment removed all automatic ORDER BY clauses and measured the proposed 10-row first page, Customer filtering, and search:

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
