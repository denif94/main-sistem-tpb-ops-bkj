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

## Observations

- Harness source has been prepared but has not yet been executed.
- The local D1-compatible test runtime and hosted Cloudflare D1 are distinct evidence environments.
- Hosted D1 behavior remains unverified.
- No production or KKH database has been accessed.

## Sign-off

Not available until all experiments have run and evidence has been reviewed.
