# POC-01 — Cloudflare D1 Atomicity & Concurrency

**Status: Harness prepared; not yet executed. No PASS claim is made.**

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

Remote execution is a separate step and must not be enabled until a dedicated test database exists.

1. Create a new D1 database specifically for POC-01. Do not reuse the KKH or production database.
2. Copy `wrangler.jsonc` to `wrangler.local.jsonc` using `Copy-Item wrangler.jsonc wrangler.local.jsonc`, then replace the test environment database ID in that local copy only. The local file is ignored by Git; do not commit the real ID.
3. Apply the migration to that test database only.
4. Deploy the POC Worker to the test environment only.
5. Set the Worker secret with `npx wrangler secret put POC_SECRET --env test --config wrangler.local.jsonc`.
6. In PowerShell, set `$env:POC_BASE_URL="https://<test-worker>.workers.dev"` and `$env:POC_SECRET="<secret>"`.
7. Run `npm run test:remote` from this directory.
8. Confirm the account remains on the free plan and no paid fallback is enabled.
9. Record request logs and database snapshots. The script prints a JSON summary; preserve it as the POC evidence.

The Vitest suite is local; `scripts/remote-run.mjs` exercises the deployed test Worker and hosted D1. Local success is not hosted evidence. The remote script's result must be preserved and reviewed before POC-01 can pass.

## Expected commands after creating the isolated D1 database

```powershell
npx wrangler d1 migrations apply pttpb-poc01-test --remote --env test --config wrangler.local.jsonc
npx wrangler deploy --env test --config wrangler.local.jsonc
```

Verify the selected database name and ID in the Wrangler output before confirming any remote operation. Stop if it identifies any database other than the dedicated POC database.

## Important D1 design constraints being tested

D1 does not expose interactive `BEGIN/COMMIT` transactions through the Worker binding. Multi-statement atomic operations use `DB.batch([...])`; conditional state transitions must use guarded writes and database constraints. This harness deliberately tests those patterns instead of a read-then-write pre-check.

## Test report

See `RESULTS.md`. Every remote test result must include date/time (WITA), environment, commit SHA, concurrency, repetitions, raw outcomes, and reviewer. Result values remain BLOCKED until evidence is attached.

## Official references

- D1 SQL transactions and batch semantics: https://developers.cloudflare.com/d1/sql-api/sql-statements/
- D1 conditional atomic updates: https://developers.cloudflare.com/d1/best-practices/query-d1/
- D1 limits and single-threaded execution: https://developers.cloudflare.com/d1/platform/limits/
- Workers Vitest integration: https://developers.cloudflare.com/workers/testing/vitest-integration/
