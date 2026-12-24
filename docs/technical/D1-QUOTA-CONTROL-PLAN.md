> **HISTORICAL / NON-CANONICAL — DO NOT IMPLEMENT FROM THIS FILE.** Retained for audit trail and historical context only. Active authority: `AI-START-HERE.md`, `docs/readiness/INDEX.md`, `docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md`, and canonical files listed in `docs/readiness/REPOSITORY-DOCUMENT-REGISTER-v1.0.md`. If this file conflicts with those sources, this file is superseded.

# PT TPB — D1 Daily Quota Control & Efficiency Plan

**Status:** Design baseline only. No production changes. Hosted validation remains pending.

## 1. Workload assumptions supplied by the owner

- Operational tickets: 50–100 created/processed per day.
- Ticket Reports: 30–50 per day.
- Combined initial Ticketing volume: 80–150 tickets/day.
- Ticketing concurrency: 8–10 simultaneous active users.
- Future ticket volume scenario: 8–15× initial volume (640–2,250/day). This multiplier does not apply to concurrency.
- KKH, SK24J, and P2H: approximately one use per user per day. Daily active user counts by module are not yet specified.
- Other modules are expected to have similar or lower use than KKH.
- Ongoing service cost target: Rp0; no automatic paid upgrade or paid overage.

## 2. Official Free-tier ceilings and internal safety ceiling

Cloudflare D1 Free allowance used for planning:
- 5,000,000 Rows Read/day.
- 100,000 Rows Written/day.

Proposed PT TPB internal planning ceiling: 70% of each daily allowance.
- 3,500,000 Rows Read/day.
- 70,000 Rows Written/day.
- Reserve: 1,500,000 Rows Read and 30,000 Rows Written.

The 70% ceiling is a conservative internal target, not a Cloudflare feature or a guarantee of capacity.

## 3. Provisional module allocation

| Module / reserve | Read/day | Write/day |
|---|---:|---:|
| Ticketing + Ticket Report | 2,000,000 | 40,000 |
| KKH + SK24J | 700,000 | 15,000 |
| P2H | 300,000 | 7,000 |
| Other modules + integrations | 200,000 | 3,000 |
| Operational reserve inside the 70% envelope | 300,000 | 5,000 |
| **Total internal ceiling** | **3,500,000** | **70,000** |

These allocations are provisional because actual daily active users and per-workflow metering are not yet available. The aggregate D1 meter always wins over module budgets. Do not treat the allocations as permission to consume all assigned capacity.

At 150 tickets/day, the Ticketing allocation corresponds to a planning average of approximately 13,333 Rows Read and 267 Rows Written per ticket. This is a budget envelope, not a target. It must include the complete ticket lifecycle and shared operations, not only ticket creation.

## 4. Read optimization requirements

1. Prioritize the measured Group Claim eligibility SQL. Its 6,907 executions read 403.96 million rows in the supplied 24-hour Query Insights extract (about 58,493 rows/execution).
2. Keep the single evidence-driven index candidate 'tickets(ticket_group_id, ticket_id, status)' isolated until hosted before/after evidence demonstrates net benefit.
3. Review all high-volume filters, joins, EXISTS / NOT EXISTS, sorting, and pagination against actual query plans.
4. Remove SELECT * where not needed; return only required columns.
5. Use bounded keyset pagination for operational lists; avoid unbounded historical list queries.
6. Avoid repeated COUNT(*) and dashboard-wide scans. Prefer precomputed or cached summaries only where the cache's own refresh writes are lower than the avoided reads.
7. Cache relatively static master/configuration data outside D1 only after the selected cache's free-tier quotas and consistency behavior are validated.
8. Do not add indexes speculatively. Each index adds storage and write-maintenance overhead.

## 5. Write optimization requirements

1. Do not write to D1 for page views, filters, ordinary dashboard refreshes, or polling that has not detected a real state change.
2. Use idempotency keys for create/claim/sync operations so retries do not create duplicate rows.
3. Batch related statements when atomicity is required, but remember that batching reduces round trips, not metered rows written.
4. Store image/video binaries in R2; keep only metadata and object references in D1. Avoid repeatedly updating metadata for unchanged files.
5. Audit meaningful state transitions, not every display or navigation event.
6. Batch offline synchronization and deduplicate events before applying them.
7. Keep reference sequence allocation correct and atomic. The current trigger design writes a sequence row per new Ticket and Group; any alternative must preserve uniqueness and rollback semantics before it can replace it.
8. Review cancellation and closure operations carefully because one logical action may update many related rows and produce audit-trigger writes.
9. Measure the write cost of each proposed index. A read optimization that causes excessive write amplification is not automatically acceptable.

## 6. Per-transaction measurement

Cloudflare D1 returns per-statement 'meta.rows_read' and 'meta.rows_written' values from Worker Binding results. The measurement harness should capture these fields per statement and aggregate them in request telemetry or an external test artifact. Do not persist per-query counters into D1: doing so adds writes and distorts the result.

For each workflow, measure a full business cycle:
- Ticket create, claim, Start Work, status changes, documentation metadata, completion, Supervisor verification, closure.
- Ticket Report create, review, and closure.
- KKH/SK24J/P2H normal completion and correction/retry paths.
- Offline sync including duplicate/retry handling.
- Device identity register/change/close flows.

Report both total and average metered rows per workflow, including indexes and triggers. Capture failed/conflicting attempts separately because they may still execute reads and/or writes.

## 7. Warning and restriction policy

Use the aggregate daily D1 usage as the authoritative meter. Suggested thresholds:

| Usage of either daily quota | Action |
|---|---|
| 50% | Notify Superusers; normal operations continue. |
| 70% | Warn; suppress nonessential reports, expensive dashboards, excess polling, and background refresh. |
| 85% | Critical warning; stop nonessential batch/report/export operations and reduce refresh frequency. |
| 90% | Enter restricted mode for nonessential functions; preserve critical ticket lifecycle operations where safe. |
| 100% | Cloudflare may reject D1 queries until reset. Do not assume the application can continue writing. |

Read and write thresholds must be evaluated independently. If either reaches a threshold, apply the corresponding restriction. Do not allow a healthy read budget to mask exhausted write quota, or vice versa.

A globally reliable automatic kill switch is not yet implemented. D1 per-statement metadata is available, but an aggregate daily counter shared across Worker instances needs a separate design. Do not create a D1 counter row updated on every request. First validate the cost, consistency, and free-tier limits of any external/shared metering mechanism. Until then, use Cloudflare dashboard/analytics monitoring plus conservative feature controls and explicit operator procedures; do not claim automated enforcement.

## 8. Quota-safe hosted validation protocol

The existing hosted A–E test runner is prohibited for efficiency validation. It creates 2,000 Groups and 10,000 Tickets per run, triggers sequence writes, performs many claim/lock/status operations, and retains historical test data between runs.

After the quota reset:
1. Confirm the database is below both daily ceilings and record the starting Rows Read/Rows Written values.
2. Capture Query Insights sorted by Rows Read and separately by Rows Written for the same 24-hour window. Record top statements, executions, total and average row counts.
3. Use a bounded, synthetic dataset and a small fixed number of calls. Set an explicit stop threshold well below the 70% internal ceiling; stop if either metric rises unexpectedly.
4. Capture baseline query-plan and per-statement metadata before applying the index.
5. Apply migration 0002 only to the isolated POC database, then repeat the exact same query and dataset shape with an identifiable query variant.
6. Compare Rows Read, Rows Written, duration, and index/storage impact. Do not compare runs with different data sizes or query counts.
7. Do not rerun the concurrency stress suite or the 10,000-ticket allocation stage.
8. If baseline and after-index readings cannot be isolated reliably in Query Insights, use the returned per-statement D1 metadata in the test Worker and preserve the exact evidence artifact.
9. Stop before 10% of the internal daily envelope is consumed by this measurement, unless a separately reviewed budget authorizes otherwise. This is a proposed test cap, not a platform limit.

The current quota-exhausted database must not be tested again until Cloudflare's reset has passed and its dashboard confirms usable headroom. A daily reset occurs at 00:00 UTC (08:00 WITA).

## 9. Current POC findings and open evidence

### Confirmed
- Group Claim eligibility INSERT is the dominant measured Rows Read hotspot: 403.96M rows over 6,907 executions in the supplied Query Insights window.
- Full Group Claim query-plan assertion with correlated predicates passed in local CI (Run #8, 9/9 tests).
- Source code confirms sequence-trigger writes, multi-table claim/lock operations, and multi-row cancellation writes.

### Not yet confirmed
- Top Rows Written SQL statements: not supplied in the current Query Insights extract.
- Hosted before/after row-read savings from migration 0002.
- Hosted write amplification caused by the new index.
- Real per-ticket lifecycle cost under the expected 80–150 tickets/day.
- Combined-module daily cost including KKH, SK24J, P2H, and other modules.
- A reliable automatic global quota kill switch.

## 10. Gate 2 acceptance criteria

Gate 2 stays HOLD until all of the following are evidenced:
- Query Insights top contributors documented for both Rows Read and Rows Written.
- Full query plan and hosted before/after measurements support every retained index.
- Complete workflows have measured per-operation and per-ticket Rows Read/Written costs.
- Combined-module daily projections fit inside the 70% internal ceiling with operational reserve.
- Warning/restriction behavior is implemented and tested without relying on D1 writes for every request.
- No automatic paid upgrade, paid overage, production database test, or KKH modification.

## References

- Cloudflare D1 pricing and row counting: https://developers.cloudflare.com/d1/platform/pricing/
- D1 return metadata: https://developers.cloudflare.com/d1/worker-api/return-object/
- D1 metrics and Query Insights: https://developers.cloudflare.com/d1/observability/metrics-analytics/
