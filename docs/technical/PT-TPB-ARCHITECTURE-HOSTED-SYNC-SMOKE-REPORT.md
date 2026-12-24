> **EXPERIMENTAL TEST EVIDENCE — NOT A PRODUCTION READINESS CERTIFICATE.** This report applies only to the exact POC version, test data, environment and test scope recorded below. Do not infer hosted-provider, production, Android-device, capacity, security or operational readiness. For current verified CI results and remaining gates, use `docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md` and `AI-START-HERE.md`.

# PT TPB Architecture — Hosted Sync Smoke Report

**Status:** PASS — bounded integration smoke only  
**Date:** 2026-12-23  
**Branch:** `architecture/pttpb-redesign-stage-1`  
**GitHub Actions:** [Run #6](https://github.com/denif94/app-development-roadmap/actions/runs/51243641791)  
**Evidence artifact:** [Hosted sync smoke JSON](https://github.com/denif94/app-development-roadmap/actions/runs/51243641791/artifacts/17626160169)

## 1. Test boundary

- Fresh, isolated Cloudflare D1 database: `pttpb-stage1-sync-smoke-51243641791`.
- Dedicated test Worker entrypoint: `src/architecture-sync-worker.js`.
- Synthetic fixtures only: two Tickets, one synthetic Customer, one Work Location, one Technician, one Device.
- Maximum two commands in one request.
- No stress/load test and no production/KKH data.
- No Cloudflare R2 request.
- No paid plan or service.

## 2. Results

| Check | Result |
|---|---|
| Worker health | PASS |
| HS256 session token verification | PASS |
| Unauthenticated request rejected | PASS |
| Independent per-Ticket outcomes | PASS |
| Valid Submit Pending transition | PASS |
| Stale expected version returns CONFLICT | PASS |
| Ticket state/version and event persisted | PASS |
| Active execution ended | PASS |
| Active claim released | PASS |
| Same command ID + same payload replays receipt | PASS |
| Same command ID + different payload rejected | PASS |
| Test-only row budget guard | PASS |

The accepted Ticket changed from `IN_PROGRESS` v1 to `PENDING` v2, with one event and no active claim/execution. The stale Ticket remained `IN_PROGRESS` v1 with its claim/execution intact and no transition event.

## 3. D1 usage evidence

| Hosted phase | Rows Read | Rows Written |
|---|---:|---:|
| Apply DDL (46 queries) | 64 | 100 |
| Seed two synthetic Tickets (9 queries) | 8 | 47 |
| Two command transaction batches | 27 | 18 |

The 27/18 command figures come directly from D1 result metadata for the two command batches. The totals above are **not the complete database daily meter**: they exclude actor/session lookups, receipt lookups, health, replay, idempotency-key reuse, and test inspection queries. Do not treat 99/165 as the full request total.

The command-batch safety guard was set to no more than 10,000 Rows Read and 1,000 Rows Written. The measured command batches were well below both limits.

## 4. Important implementation limits

This test validates one Worker command path against a real Cloudflare Worker and real hosted D1. It does not establish production readiness.

Not tested:
- Production identity provider, asymmetric JWT verification, refresh/revocation propagation, or full role/scope/competency matrix.
- All Ticket commands, Supervisor dispatch, Mobilization Batch lifecycle, verification, cancellation, or reporting.
- Actual PWA/IndexedDB-to-Worker transport in a browser.
- R2 upload, signed upload authorization, attachment integrity/cleanup, or storage budget.
- Concurrent hosted claim/start races or realistic daily workload.
- Full-system D1 Rows Read/Written forecast against the 3.5M/70K internal ceilings.

The HS256 key is generated per test run and masked in Actions logs. It is a test credential, not a production identity architecture.

## 5. Follow-up failure and post-test containment

A later follow-up run [#7](https://github.com/denif94/app-development-roadmap/actions/runs/51244213994) recreated the isolated D1 schema and fixtures but stopped at the test-only authentication diagnostic with `SIGNATURE_INVALID`. No sync command was submitted in that failed run. The root cause of the follow-up failures is not yet established. Run #7 reported `SIGNATURE_INVALID`; Run #8 returned 404 for the test-only auth diagnostic route, consistent with the previously locked-down Worker version still serving during deployment propagation. The branch now compares SHA-256 fingerprints (never the secret itself) and waits five seconds after secret upload, but Run #8 shows that a delay after Worker deployment is also needed. These diagnostic changes passed local CI but have not yet been validated in a successful hosted retry.

Despite both failures, the post-test lockdown step succeeded on Runs #7 and #8. It redeployed the Worker with both `ENABLE_TEST_METRICS=false` and `SYNC_API_ENABLED=false`, disabling test inspection/auth-diagnostic endpoints and the sync API. The current hosted Worker is therefore locked down. The successful Run #6 database remains available. The Run #7 database was removed by the Run #8 cleanup; the Run #8 database remains isolated with synthetic records only, while its Worker API is disabled.

## 6. Gate decision

**Bounded hosted integration smoke: PASS.**

**Production / capacity gate: HOLD.** The full-system local workload simulation, production authentication design, R2 integration, offline browser-to-Worker sync, and broader transaction coverage remain incomplete. Do not run the old A–E stress harness again. Do not deploy production, merge PR #1, change KKH, or enable paid services.
