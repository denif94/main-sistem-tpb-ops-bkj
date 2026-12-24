> **EXPERIMENTAL TEST EVIDENCE — NOT A PRODUCTION READINESS CERTIFICATE.** This report applies only to the exact POC version, test data, environment and test scope recorded below. Do not infer hosted-provider, production, Android-device, capacity, security or operational readiness. For current verified CI results and remaining gates, use `docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md` and `AI-START-HERE.md`.

# POC-01 — Hosted Workload Replay Simulation (Historical Dataset)

**Date:** 2026-12-22  
**Mode:** Offline analytical replay; no Cloudflare D1 request was issued.  
**Source:** Previously inspected POC-01 hosted runner and recorded hosted summary / Query Insights supplied by the owner.

## 1. Purpose and limits

This report reconstructs the prior hosted test workload using its known synthetic fixture sizes and historical D1 Query Insights. It estimates the pressure that the old test design placed on D1 and models the operational ticket volume previously supplied by the owner.

This is not a new hosted run, not a local D1 engine benchmark, and not evidence of post-index performance. The prior Query Insights window covered repeated activity and cannot be attributed exclusively to one workflow run.

## 2. Reconstructed historical runner

The previous hosted runner used concurrency 20 and 100 rounds.

| Experiment | Reconstructed activity | Requests to POC Worker |
|---|---|---:|
| A — Group Claim | 100 groups × 4 tickets; 2,000 claim attempts; 100 group inspections; one ineligible-group case | 2,504 |
| B — Start Work | 100 one-ticket groups; 100 prerequisite claims; 2,000 Start Work attempts; 100 inspections | 2,300 |
| C — Device identity | 4 identity types; register, duplicate attempt, close, reuse | 16 |
| D — Reference allocation | 2,000 Groups; 10,000 Tickets; provisional resolution and failure/sequence checks | 8,008 |
| E — Rollback/race | One 3-ticket group; injected rollback; status updates; cancellation/completion race | 8 |
| **Total** | | **12,836 HTTP requests** |

These are HTTP calls to the POC Worker reconstructed from the runner source. They are not the number of SQL statements and must not be interpreted as D1 row counts.

The workload created at least:
- 2,202 Groups (A: 101, B: 100, D: 2,000, E: 1).
- 10,506 Tickets (A: 403, B: 100, D: 10,000, E: 3).
- 200 successful Group Claims from A and B.
- 500 Group Claim Ticket relationships (400 from A, 100 from B).
- 100 successful Processor Locks from B.
- 8 successful device registrations across initial registration and reuse, plus 4 device/identity closures.
- Additional status, sequence, audit, and rollback operations.

The Group and Ticket totals count successfully created entities in the runner's intended fixtures; they exclude deliberately failed allocations and rolled-back inserts.

## 3. Historical read hotspot

The supplied 24-hour Query Insights extract showed:

- Group Claim eligibility INSERT: 6,907 executions.
- Rows Read: 403.96 million.
- Average: approximately 58,493 Rows Read per execution.
- Total D1 Rows Read in that dashboard window: 410.76 million.
- This statement accounted for approximately 98.3% of the reported Rows Read.

The 6,907 executions are from the dashboard's 24-hour window and may include multiple test runs/retries. Do not claim they equal the 2,100 Group Claim attempts reconstructed from one runner invocation.

### Analytical replay using the observed average

For a conservative illustration only, applying the observed 58,493 Rows Read/execution to the 2,100 Group Claim attempts in one reconstructed runner gives:

**2,100 × 58,493 ≈ 122.84 million Rows Read.**

This is a modeled estimate, not an observed per-run measurement. Actual attempts can scan different amounts depending on table size, indexes, and eligibility state.

## 4. Operational workload projection before optimization

Owner-provided initial Ticketing volume is 80–150 tickets/day (50–100 operational tickets plus 30–50 Ticket Reports). The number of Group Claim attempts is not confirmed. If, as a deliberately conservative stress assumption, each ticket generated one execution of the same inefficient Group Claim statement:

| Daily Group Claim executions | Modeled Rows Read at historical average | Share of 5M Free read limit |
|---:|---:|---:|
| 80 | 4.68 million | 93.6% |
| 100 | 5.85 million | 117.0% |
| 150 | 8.77 million | 175.5% |

This demonstrates why the old query cannot be carried into production unchanged if its scan cost persists. It is not a forecast of actual production consumption: not every ticket necessarily creates a Group Claim, and the observed average came from a polluted/high-volume test database.

The 8–15× future ticket scenario (640–2,250 tickets/day) would multiply the modeled pressure proportionally only if Group Claim frequency and per-execution scan cost remained the same. That assumption is not validated.

## 5. Write pressure reconstruction

The historical summary did not provide a per-statement Rows Written ranking, so exact total writes cannot be reconstructed. Source inspection nevertheless confirms significant write amplification:

- Each successful Ticket insert fires a sequence UPDATE.
- Each successful Group insert fires a sequence UPDATE.
- A Group Claim writes a claim row plus one relationship row per ticket.
- A successful Start Work writes a processor lock and changes ticket status.
- Device register/close changes both device and identity-registry tables.
- Cancellation may update a Group and multiple child/claim/lock rows; cancellation triggers add audit rows.
- Index maintenance adds write work for affected rows.

The old runner is not quota-safe for repeat hosted testing: it allocates 2,000 Groups and 10,000 Tickets in Experiment D, and it leaves synthetic history in the database. Re-running it can compound retained data and write consumption.

## 6. Before/after index simulation

### Before index — historical evidence
- Group Claim query average: approximately 58,493 Rows Read/execution.
- Total for 6,907 executions: 403.96 million Rows Read.

### After index — what can and cannot be inferred
Migration 0002 adds the candidate index on tickets(ticket_group_id, ticket_id, status). The local full-query EXPLAIN assertion passed in CI (9/9 tests), confirming the local planner can use the index for the full eligibility query.

A reliable numeric post-index Rows Read estimate cannot be derived from EXPLAIN alone. The exact benefit depends on the number of tickets in each target group and the correlated checks against processor_locks and group_claims. The new index also adds write-maintenance cost.

Therefore:
- No percentage read reduction is claimed.
- No net read/write benefit is claimed.
- The index remains a candidate, not an approved production index.

## 7. Recommended bounded next experiment

When the isolated D1 account has reset and dashboard headroom is confirmed:

1. Do not run the old A–E stress runner.
2. Use a fixed, tiny synthetic fixture: for example, 5 Groups with 1, 4, and 10 Tickets each, plus a small fixed number of claim/lock records.
3. Capture the exact Group Claim SQL result metadata (Rows Read and Rows Written) for a fixed number of eligible and ineligible attempts.
4. Capture baseline before migration 0002.
5. Apply migration 0002 only to the isolated POC database.
6. Repeat the exact same fixture and query count; compare per-statement Rows Read, Rows Written, and duration.
7. Stop if aggregate daily consumption attributable to this experiment reaches 10% of the 70% internal planning envelope (350,000 Rows Read or 7,000 Rows Written), or earlier if consumption is unexpectedly high.
8. Capture Query Insights separately sorted by Rows Read and Rows Written.

This cap is a conservative test policy proposal, not a Cloudflare platform limit. The experiment should not start until the owner can verify dashboard headroom after reset.

## 8. Outcome

- Historical workload reconstruction: COMPLETE.
- HTTP request count reconstructed: 12,836.
- Historical Group Claim read pressure modeled: COMPLETE, with explicit uncertainty.
- Exact historical Rows Written: NOT AVAILABLE.
- Post-index hosted measurement: NOT RUN.
- Gate 2: HOLD.
- Production / KKH: untouched.
- Paid services / automatic upgrades: none.
