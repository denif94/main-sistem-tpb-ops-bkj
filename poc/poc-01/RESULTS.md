# POC-01 Results

| Field | Value |
|---|---|
| POC ID | POC-01 |
| Status | BLOCKED — execution not started |
| Platform decision | Cloudflare ecosystem selected by owner |
| Database under test | Cloudflare D1 |
| Test environment | Not provisioned |
| Test commit | To be recorded after harness validation |
| Test date/time | Not run |
| Reviewer | Not assigned |

## Experiment status

| Experiment | Required run | Result | Evidence |
|---|---|---|---|
| A. Group Batch Claim | 20 concurrent claimants × 100 rounds | BLOCKED | Not run |
| B. Ticket Processor Lock | 20 concurrent processors × 100 rounds | BLOCKED | Not run |
| C. Device identity uniqueness/reuse | IMEI, SN, Unit ID, GSM; GPS/Dashcam cross-category | BLOCKED | Not run |
| D. Reference allocation | 10,000 Ticket + 2,000 Group references | BLOCKED | Not run |
| E. Group cancellation | Failure injection + completion race | BLOCKED | Not run |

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
