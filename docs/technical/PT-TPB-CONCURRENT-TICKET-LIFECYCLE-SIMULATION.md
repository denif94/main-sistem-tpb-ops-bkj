> **EXPERIMENTAL TEST EVIDENCE — NOT A PRODUCTION READINESS CERTIFICATE.** This report applies only to the exact POC version, test data, environment and test scope recorded below. Do not infer hosted-provider, production, Android-device, capacity, security or operational readiness. For current verified CI results and remaining gates, use `docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md` and `AI-START-HERE.md`.

# PT TPB Concurrent Ticket Lifecycle Simulation — 10 Actors

**Status:** PASS for the local D1-compatible SQL simulation only. Not a hosted Cloudflare D1 measurement and not a production Worker integration test.

## 1. Test purpose

Validate that ten concurrently active Technician actors can process ten separate Tickets under one Customer and one Work Location without cross-Ticket state leakage, duplicate active ownership, or incomplete Mobilization Batch closure.

This models the initial concurrency assumption of 8–10 simultaneous Ticketing users. It does not model future concurrency growth.

## 2. Synthetic workload

- 10 Technician users, each with an active device, Team membership, and Work Location scope.
- 1 Supervisor/PIC with active device and authorized Work Location scope.
- 10 independent Tickets for the same Customer and Work Location.
- 10 independent Mobilization Batches.
- All ten Ticket lifecycle routines are executed concurrently with `Promise.all`.
- Each Ticket follows seven business commands:
  1. Create Ticket.
  2. Self-claim.
  3. Create Batch and attach Ticket.
  4. Start mobilization and work.
  5. Submit for verification.
  6. Return and close Batch.
  7. Supervisor verifies and closes Ticket.
- Each command includes its relevant state writes, business event, and command receipt insert.

## 3. Run #94 result

CI: https://github.com/denif94/app-development-roadmap/actions/runs/51203649215

| Metric | Result |
|---|---:|
| Concurrent Technician actors | 10 |
| Independent Tickets | 10 |
| Business commands | 70 |
| SQL statements | 300 |
| D1-compatible Rows Read | 665 |
| D1-compatible Rows Written | 970 |
| Average per Ticket for this seven-command path | 66.5 read / 97 write |

Final invariants:

- 10/10 Tickets are `CLOSED`.
- 10/10 Claims are `RELEASED`.
- 10/10 Mobilization Batches are `CLOSED`.
- 0 active Ticket Executions remain.
- 0 active Batch memberships remain.
- 70 command receipts were written.

## 4. Interpretation

The simulation passed the ten-actor independent-lifecycle invariant in the local Workers D1-compatible runtime. It shows that separate Ticket lifecycles can complete concurrently without introducing shared Ticket/Batch ownership collisions in this SQL model.

The measured 66.5 Rows Read / 97 Rows Written per Ticket is specific to this seven-command path. It is **not directly comparable** to the earlier 10-command lifecycle replay (78 read / 155 written), which includes Pending, a second physical Batch, and resume. The two paths have different business operations.

## 5. Limitations

- Local Workers D1-compatible runtime only; no hosted Cloudflare D1 request was made.
- Synthetic SQL command paths, not production Worker command handlers.
- The test writes command receipts but does not execute the full idempotency/replay helper.
- No actual authorization middleware, skill/competency matrix, device revocation checks, photos/R2, IndexedDB sync, or conflict recovery in this lifecycle replay.
- One Customer, one Work Location, one Team, and one Supervisor/PIC.
- Does not model simultaneous contention on the same Ticket, queue recommendation workload, reporting, Ticket Reports, KKH, SK24J, P2H, or other modules.
- Rows Read/Written are local D1-compatible metadata and must not be treated as confirmed hosted D1 accounting.

## 6. Gate decision

**Local ten-actor lifecycle simulation: PASS.**

**Overall D1 quota/capacity gate: HOLD.** The full-system workload, real Worker handlers, authorization/competency checks, IndexedDB-to-Worker sync, attachment/R2 lifecycle, and hosted Query Insights cost remain unproven. Do not run hosted D1 load tests until the remaining local simulations and aggregate budget model satisfy the agreed reserve thresholds.
