> **EXPERIMENTAL TEST EVIDENCE — NOT A PRODUCTION READINESS CERTIFICATE.** This report applies only to the exact POC version, test data, environment and test scope recorded below. Do not infer hosted-provider, production, Android-device, capacity, security or operational readiness. For current verified CI results and remaining gates, use `docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md` and `AI-START-HERE.md`.

# POC-01 Host-Like D1 Query-Cost Simulation

Date: 2026-12-22

## Result

GitHub Actions run: https://github.com/denif94/app-development-roadmap/actions/runs/51066856367

- Run #27: PASS
- Existing regression suite: 16/16 passed
- Host-like simulation: 1/1 passed
- Total: 17/17 tests passed
- Runtime: Cloudflare Workers D1-compatible local runtime (Miniflare), not Cloudflare-hosted D1.
- No requests were sent to the dedicated Cloudflare D1 database.

## Method

A synthetic fixture of 20 Groups x 50 Tickets (1,000 Tickets) was created. The exact Group Claim eligibility `INSERT ... SELECT` statement from `src/operations.js`, including all correlated `EXISTS` / `NOT EXISTS` predicates, was measured twice against the same target Group:

1. Drop `idx_tickets_group_ticket_status` and measure the statement.
2. Create `idx_tickets_group_ticket_status ON tickets(ticket_group_id, ticket_id, status)` and measure the same statement again.

The test reads statement-level D1-compatible `meta.rows_read` and `meta.rows_written` values.

## Measurements

| Metric | Index OFF | Index ON |
|---|---:|---:|
| Rows Read | 2,003 | 105 |
| Rows Written | 3 | 3 |

Rows Read reduction:

`(2,003 - 105) / 2,003 * 100 = 94.76%`

The measured eligibility statement showed no Rows Written difference in this local runtime. This does not measure index-maintenance cost for subsequent Ticket INSERT/UPDATE/DELETE statements.

## Comparison with the last Cloudflare-hosted observation

Historical Cloudflare dashboard (last 24 hours):
- Total Rows Read: 410.76M
- Group Claim query Rows Read: 403.96M
- Other query Rows Read: approximately 6.80M
- Total Rows Written: 112.24K

A purely illustrative extrapolation applies the local 94.76% reduction to the historical Group Claim read volume:

- Estimated Group Claim Rows Read after index: approximately 21.18M
- Other historical Rows Read held unchanged: approximately 6.80M
- Estimated total: approximately 27.98M Rows Read

This is **not a hosted measurement or forecast**. It assumes the local relative reduction transfers to the hosted engine and historical workload, which has not been verified. Even under this optimistic extrapolation, total reads remain approximately 5.6x the 5M/day Free limit. Therefore this single index is not sufficient to make the current observed workload quota-safe.

## Limitations / next evidence required

1. Repeat the same controlled measurement on Cloudflare-hosted D1 only after a quota-safe plan is approved.
2. Measure full Group Claim lifecycle, including claim row, claim-ticket links, and guard statement.
3. Measure write amplification for Ticket INSERT/UPDATE with index OFF vs ON.
4. Measure Rows Written top statements using hosted Query Insights.
5. Test multiple group sizes and data distributions. The 1,000-ticket fixture does not establish behavior for every production distribution.
6. Do not rerun the old A-E stress harness.

## Decision

- Local query-cost simulation: PASS, 94.76% fewer Rows Read for the tested eligibility statement.
- Hosted efficiency claim: NOT PROVEN.
- Rows Written efficiency: NOT PROVEN for full workload.
- Gate 2: HOLD.
