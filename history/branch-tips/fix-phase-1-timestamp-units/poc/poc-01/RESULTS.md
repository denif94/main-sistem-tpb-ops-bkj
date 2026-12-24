# POC-01 Results

| Field | Value |
|---|---|
| POC ID | POC-01 |
| Status | LOCAL PASS — 8/8 tests; HOSTED D1 BLOCKED |
| Platform decision | Cloudflare ecosystem selected by owner |
| Database under test | Cloudflare D1 |
| Test environment | GitHub Actions + Cloudflare Workers Vitest/Miniflare local D1 runtime; hosted D1 not provisioned |
| Latest code-test commit | `ea2f98ad07f415b7fb17bec4728bcd6538442304` |
| Test date/time | 2026-12-22 15:29 WITA (local runtime) |
| Reviewer | Not assigned |

## Experiment status

| Experiment | Required run | Result | Evidence |
|---|---|---|---|
| A. Group Batch Claim | 20 concurrent claimants × 100 rounds | LOCAL PASS | GitHub Actions run #10 |
| B. Ticket Processor Lock | 20 concurrent processors × 100 rounds | LOCAL PASS | GitHub Actions run #10 |
| C. Device identity uniqueness/reuse | IMEI, SN, Unit ID, GSM; GPS/Dashcam cross-category; multiple identities on one device | LOCAL PASS | GitHub Actions run #10 |
| D. Reference allocation | 10,000 Ticket + 2,000 Group references | LOCAL PASS | GitHub Actions run #10 |
| E. Group cancellation | Failure injection + completion race | LOCAL PASS | GitHub Actions run #10 |

## Automated local D1-compatible test evidence

- GitHub Actions run #10: https://github.com/denif94/app-development-roadmap/actions/runs/51000506247
- Result: 1 test file passed; 8 tests passed; runtime 8.54 seconds.
- Runtime: Cloudflare Workers Vitest integration using local Miniflare/workerd D1 simulation.
- The local test suite passed all eight test cases, including 2,000 Group + 10,000 Ticket reference allocation, 20-way concurrency × 100 rounds for Group Claim and Processor Lock, identity uniqueness/reuse, inactive-claim rejection, multi-identity closure, and cancellation rollback/race checks.
- This is local-runtime evidence only. Hosted Cloudflare D1 remains untested.

## Supplemental SQL-pattern validation (not D1 evidence)

| Check | Result | Environment |
|---|---|---|
| SQLite schema and trigger syntax | PASS | Python standard-library SQLite |
| Group claim serialization | PASS — 100 rounds, 20 contenders each, exactly one winner per round | SQLite file database, 20 worker threads |
| Reference allocation | PASS — 2,000 Group references + 10,000 Ticket references, up to 50 worker threads | SQLite file database |

This supplemental run validates selected SQLite schema/SQL patterns only. It does **not** execute the JavaScript Worker, the Cloudflare Vitest integration, Miniflare, or hosted Cloudflare D1. It must not be represented as a POC-01 local-D1 pass or hosted-D1 pass.

## Observations

- The initial harness source has not yet been executed through its intended Vitest/Workers runtime.
- The local D1-compatible test runtime and hosted Cloudflare D1 are distinct evidence environments.
- Hosted D1 behavior remains unverified.
- No production or KKH database has been accessed.

## Sign-off

Not available until all experiments have run and evidence has been reviewed.
