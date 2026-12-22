# POC-01 — Cloudflare D1 Atomicity & Concurrency

**Status: Local D1-compatible tests passed; hosted Cloudflare D1 remains pending isolated account setup and remote execution.**

This isolated experiment tests Cloudflare D1 transaction and concurrency behavior for the PT TPB operational system. It uses synthetic records only.

## Scope

- A. Group Batch Claim: 20 simultaneous claimants × 100 rounds.
- B. Ticket Processor Lock: 20 simultaneous processors × 100 rounds.
- C. Device identity uniqueness and permitted reuse after closure.
- D. 10,000 Ticket references + 2,000 Group references allocated concurrently.
- E. Group cancellation atomicity, failure rollback, and race against Ticket completion.

## Safety boundary

- This folder is a POC-only project. Do not connect it to production D1/R2 or the existing KKH database.
- Local tests use the isolated local D1 emulator.
- Remote tests require a separately created D1 database named for this POC and a separate test Worker environment.
- Never place Cloudflare API tokens, account IDs, production database IDs, or real PT TPB records in Git.
- Do not run destructive commands against an existing database.
- The remote database ID placeholder must be replaced only with a newly created, dedicated test database ID.

## Requirements

- Node.js 22.12.0 or newer.
- npm.
- Cloudflare account only for the later remote test; local tests do not need Cloudflare credentials.

## Local execution

From this directory:

```powershell
npm install
npm test
```

The tests run against a local D1-compatible runtime through Cloudflare's Workers Vitest integration. A local pass is necessary but does not prove hosted D1 behavior. D1 databases process queries one at a time; the hosted concurrency tests therefore measure queued competing requests, uniqueness, and transaction outcomes rather than simultaneous parallel SQL execution.

## Remote hosted-D1 execution

Remote testing is intentionally separated from local CI. The hosted test Worker must bind only to a newly created, dedicated POC-01 D1 database. Never bind it to KKH or production data.

### One-time owner setup

The Cloudflare account owner must complete the initial infrastructure authorization because this session has no direct Cloudflare account connection:

1. In Cloudflare, create a new D1 database named `pttpb-poc01-test`. Do not reuse an existing database.
2. Deploy this POC Worker to the test environment using the test-only Wrangler configuration. Replace the placeholder database ID locally; never commit the real ID. Apply only the POC migration to the newly created test database.
3. Set the Worker secret `POC_SECRET` to a long random value. Do not send it in chat or commit it.
4. Confirm the deployed Worker is dedicated to POC-01 and uses only the test D1 database.
5. In GitHub repository Settings → Secrets and variables → Actions → New repository secret, add:
   - `POC_BASE_URL`: the exact HTTPS `workers.dev` URL of the dedicated POC Worker.
   - `POC_SECRET`: the same secret configured on that Worker.
6. In GitHub repository Settings → Secrets and variables → Actions → Variables, add repository variable `POC01_REMOTE_ENABLED` with value `true`. This is the explicit owner-controlled switch that permits hosted test runs.
7. Do not add Cloudflare tokens to this test workflow. The remote test workflow only calls the already deployed Worker; it does not provision or deploy Cloudflare resources.

### Run the hosted test

The hosted workflow is push-triggered on the POC branch and runs only when `POC01_REMOTE_ENABLED=true`. After the owner has completed the Cloudflare setup, added both repository secrets, and enabled the variable, a subsequent commit to the POC branch will trigger the remote suite. The workflow validates the endpoint and secret before running. It uploads `test-results/remote-summary.json` as evidence.

The workflow does not run merely because the variable is enabled; a subsequent qualifying push is required. No manual test commands are required from the owner.

The workflow validates that both repository secrets exist and that the base URL is HTTPS on `workers.dev`. It then runs `npm run test:remote` and uploads `test-results/remote-summary.json` as evidence. The workflow cannot start unless the explicit confirmation input is enabled.

### Safety and limits

- Never point `POC_BASE_URL` to a production Worker.
- Never use the KKH database or real PT TPB records.
- Keep the test database disposable and isolated.
- Confirm the Cloudflare account remains on the Free plan; no paid fallback or automatic upgrade is allowed.
- The test creates synthetic records and currently does not clean them up automatically. Use a dedicated database that can be reset after evidence has been reviewed.
- The remote runner uses the Worker secret for every POST request. Do not expose the secret in logs, issue comments, or source files.
- If the owner has not completed the one-time Cloudflare setup and GitHub secret entry, hosted execution remains blocked. No user-run test commands are required after setup.

## Important D1 design constraints being tested

D1 does not expose interactive `BEGIN/COMMIT` transactions through the Worker binding. Multi-statement atomic operations use `DB.batch([...])`; conditional state transitions must use guarded writes and database constraints. This harness deliberately tests those patterns instead of a read-then-write pre-check.

## Test report

See `RESULTS.md`. Every remote test result must include date/time (WITA), environment, commit SHA, concurrency, repetitions, raw outcomes, and reviewer. Result values remain BLOCKED until evidence is attached.

## Official references

- D1 SQL transactions and batch semantics: https://developers.cloudflare.com/d1/sql-api/sql-statements/
- D1 conditional atomic updates: https://developers.cloudflare.com/d1/best-practices/query-d1/
- D1 limits and single-threaded execution: https://developers.cloudflare.com/d1/platform/limits/
- Workers Vitest integration: https://developers.cloudflare.com/workers/testing/vitest-integration/
