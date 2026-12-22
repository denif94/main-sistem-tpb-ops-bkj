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
