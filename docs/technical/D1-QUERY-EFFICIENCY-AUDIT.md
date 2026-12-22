# D1 Query Efficiency Audit — POC-01

| Field | Value |
|---|---|
| Scope | POC-01 isolated synthetic D1 workload |
| Branch | `poc/poc-01-d1-efficiency-audit` |
| Status | Local query-plan test passed; hosted before/after measurement pending |
| Production impact | None; no production or KKH database accessed |

## 1. Trigger and evidence

The dedicated POC account dashboard reported, for the selected last-24-hours window:
- 410.76 million rows read against the 5 million/day Free allowance.
- 112.24 thousand rows written against the 100 thousand/day Free allowance.
- 63.14 thousand queries.
- 5.71 MB database storage.

The read figure is approximately 82.15 times the daily allowance and the write figure approximately 112.24% of the daily allowance. The arithmetic average is approximately 6,506 rows read per query. This average is a diagnostic signal, not a per-query attribution.

The Cloudflare dashboard totals alone do not identify which SQL statements generated the consumption. Query Insights for the same 24-hour period is required to attribute the rows read/written to individual statements.

## 2. Workload shape found in the hosted runner

The hosted runner performs more than the A–E concurrency checks:
- A: 100 rounds; each round seeds a four-ticket group, sends 20 claim attempts, then inspects the group.
- B: 100 rounds; each round seeds a one-ticket group, claims it, sends 20 Start Work attempts, then inspects the group.
- C: four identity types, each with registration, duplicate attempt, closure, and reuse.
- D: 2,000 Group allocations, each creating a Group and first Ticket and reading both back; then 8,000 additional Ticket allocations. This stage uses up to 50 in-flight requests.
- D also performs sequence reads, a failed allocation, a provisional resolution, and inspection.
- E performs failure injection, inspection, status changes, cancellation/completion race, and final inspection.

The test intentionally accumulates synthetic historical rows in the dedicated database. It does not clean them between hosted runs. Repeated runs therefore operate against a larger history unless the isolated test database is reset under a controlled procedure.


## 2A. Cloudflare Query Insights evidence supplied after initial audit

The user supplied the top-query table for the dedicated POC database with the dashboard set to Last 24 hours. The dominant statement is the Group Claim eligibility INSERT:

- SQL shape: `INSERT INTO group_claims ... SELECT ...` with correlated EXISTS / NOT EXISTS checks against `tickets`, `processor_locks`, and `group_claims`.
- Executions: 6,907.
- Rows read: 403.96 million.
- Runtime share: 69.15%.
- Total time: 22.9 seconds; P50 4.8 ms; P99 7.4 ms.
- Average: approximately 58,493 rows read per execution.

This confirms the primary hotspot is Group Claim eligibility, not ticket insertion. The next largest listed group-member insert reads 3.9 million rows over 5,698 executions; the group-member count query reads 2.84 million over 464 executions. The top Group Claim statement accounts for the overwhelming majority of the observed read volume.

### Interpretation

The eligibility statement has multiple correlated predicates that repeatedly access `tickets` by `ticket_group_id`. Migration 0001 does not define an index beginning with `tickets.ticket_group_id`. This is the highest-confidence optimization target. The composite index `(ticket_group_id, ticket_id, status)` is intended to narrow those correlated checks to the target group and support ordered group inspection.

The evidence does not yet prove how much of the 403.96 million rows will be eliminated by this index. It must be verified with the D1 query plan and a controlled before/after measurement. The migration was narrowed to this one evidence-driven index; speculative indexes on device identities and audit events were removed to avoid unnecessary write amplification.

### Updated priority

1. Validate the Group Claim query plan after adding `idx_tickets_group_ticket_status`.
2. Measure Group Claim rows read and total D1 reads in a small, quota-safe hosted test using a fresh/reset dedicated test database only after the local workflow passes.
3. Then inspect the group-member insert and count query if they remain material contributors.
4. Do not optimize low-volume statements or add indexes without query evidence.

## 3. Source-level findings

### High-confidence findings

1. `tickets.ticket_group_id` has no index in migration 0001, while several repeated operations filter or update by this column:
   - Group claim eligibility checks;
   - Group cancellation;
   - Group inspection;
   - joins from claim/lock history to tickets.
2. `device_identity_registry` has a partial unique index on active identity value, but no index beginning with `device_id` for device-closure checks.
3. `audit_events` has no lookup index for entity/event history.
4. The remote runner uses `/poc/inspect/group` after each A/B round. That endpoint performs several queries, including group-to-ticket scans and joins. It is a test diagnostic endpoint, not a suitable production dashboard query pattern.
5. The D stage intentionally creates 10,000 Tickets and 2,000 Groups. This is useful for reference/concurrency correctness, but the hosted test currently does not report per-stage row-read/write deltas or query-level cost.

### Likely contributors; not yet proven

Missing group-scoped indexes are a credible source of repeated table scans as historical ticket rows accumulate. The 6,506 average rows read/query is consistent with inefficient scans, but cannot establish causation. Query Insights is needed before assigning the 410.76 million total to specific statements.

## 4. Additive index candidate

Migration `0002_query_efficiency_indexes.sql` currently adds exactly one index:
- `idx_tickets_group_ticket_status(ticket_group_id, ticket_id, status)`.

This index targets the evidenced Group Claim hotspot. It narrows group-scoped ticket checks by the leading `ticket_group_id` column and can support ordered ticket inspection. No device-identity or audit-events index is included in the current migration; those remain unimplemented and must not be described as active optimizations.

Earlier local SQLite planner simulation notes about identity and audit indexes are historical and do not validate the current migration. Experiment F checks the full Group Claim eligibility INSERT, including its correlated EXISTS / NOT EXISTS predicates, as well as three targeted ticket lookup shapes. The expanded assertion passed in GitHub Actions Run #8 (2026-12-22): JUnit reports 9 tests, 0 failures, 0 errors, and 0 skipped. Experiment F passed with the full Group Claim eligibility INSERT and its correlated predicates. Evidence artifact: `poc-01-efficiency-local-evidence` (artifact ID `17541767646`).

This is not Cloudflare hosted D1 measurement and does not establish quota savings. D1 query plans and before/after hosted metrics remain required.

These indexes are candidates, not proof of quota compliance. Indexes add storage and write-maintenance overhead; retain only indexes that demonstrate a net benefit.

## 5. Required next measurements

1. Capture Query Insights for the same 24-hour window, sorted by rows read, rows written, executions, and duration.
2. Record the top SQL statements and their execution counts / total rows read / average rows read.
3. Run local D1-compatible tests against migration 0002 and verify the ticket-group query plans, including the complete Group Claim eligibility INSERT with all correlated EXISTS / NOT EXISTS predicates. The full-query plan check passed in GitHub Actions Run #8 (2026-12-22), commit `fd7307ecfaab2ba4bfd0a052dc4cd12d59cba824`; JUnit evidence reports 9/9 tests passing. This is local D1-compatible evidence, not a Cloudflare-hosted D1 measurement.
4. Add per-stage timing and query-cost instrumentation to the remote harness, without logging secrets or personal data.
5. For any future hosted retest, use a fresh, dedicated test database or a formally reset POC database. Do not repeat the full stress suite against the currently quota-exhausted database.
6. Stage hosted tests: schema/index validation; small representative workload; baseline 80–150 tickets/day equivalent; then higher-volume scenarios. Stop before quota risk and do not run the full 10,000-ticket stress test by default.
7. Compare measured D1 usage with the combined-module budget, not ticket volume alone.

## 6. Decision

- Gate 2 remains HOLD.
- No production deployment, KKH modification, or production-data migration is authorized by this audit.
- Do not upgrade to a paid Cloudflare plan or enable paid overages.
- Do not run another hosted POC-01 stress test until query attribution, index validation, and a quota-safe test plan are complete.
- D1 remains a candidate; the current evidence demonstrates a serious efficiency problem in the POC workload, not that D1 is categorically unsuitable.

## 7. Acceptance criteria for closing this audit

- Query Insights top contributors documented.
- Candidate indexes justified by query plans and measured before/after row reads.
- Local tests pass after migration 0002, with a recorded workflow run and test artifact.
- Hosted staged retest plan has a hard stop below quota exhaustion.
- Projected combined-module usage fits within Rp0 limits with operational headroom.
