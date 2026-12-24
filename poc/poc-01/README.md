# EXPERIMENTAL POC ONLY — NOT THE PRODUCTION APPLICATION

This directory is a controlled proof-of-concept and test harness. It is not production-ready, is not authorized for deployment, and must not be used as the final implementation baseline. It may contain historical assumptions or prototype code that conflict with current product decisions.

Before using any artifact, read the repository-root `AI-START-HERE.md`, `docs/readiness/REPOSITORY-DOCUMENT-REGISTER-v1.0.md` and `docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md`. Current business authority is `main` plus the final decision register. This POC can prove only its explicitly executed test scope.

---

> **HISTORICAL POC README — NOT THE CURRENT TARGET MODEL.** This original harness documents Group Claim and Processor Lock tests. Keep it only as historical test evidence. Do not use it to define current Ticketing behavior or rerun its old hosted stress workload. See [the Consolidated Engineering Baseline](../../docs/architecture/PT-TPB-CONSOLIDATED-BASELINE-v1.0.md).

# POC-01 — Cloudflare D1 Atomicity & Concurrency

**Status: Efficiency-branch local tests passed (9/9, including the full Group Claim query-plan assertion); hosted Cloudflare D1 before/after measurement remains blocked pending a quota-safe plan.**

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

The safest arrangement is a **separate Cloudflare account used only for POC-01**, not the account that hosts KKH or company production resources. This keeps the test token and test Worker outside the production account.

The account owner must complete these one-time actions because this session has no direct Cloudflare account connection:

1. Create or designate a separate Cloudflare account for POC-01. Keep it on the Free plan.
2. In that account, create a D1 database named exactly `pttpb-poc01-test`. Do not use an existing database. Copy its database ID.
3. Create an account API token for CI/CD, scoped only to this dedicated POC account. Grant the minimum permissions needed by this workflow: Workers Admin (the workflow creates the POC Worker) and D1 Edit (the workflow applies the POC migration). Do not use the Global API Key. Cloudflare recommends scoped API tokens for CI/CD. See [Cloudflare authorization guidance](https://developers.cloudflare.com/workers/authorization/) and [GitHub Actions deployment guidance](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/).
4. In GitHub repository Settings → Secrets and variables → Actions → New repository secret, add these four secrets:
   - `CLOUDFLARE_API_TOKEN`: the dedicated account API token.
   - `CLOUDFLARE_ACCOUNT_ID`: the dedicated POC Cloudflare Account ID.
   - `POC_D1_DATABASE_ID`: the database ID copied in step 2.
   - `POC_SECRET`: a long, random secret generated for the POC Worker. Do not send it in chat or commit it.
5. In GitHub repository Settings → Secrets and variables → Actions → Variables, add repository variable `POC01_REMOTE_ENABLED` with value `true`. This is the explicit owner-controlled switch that permits hosted test runs.

### What happens automatically

After the one-time setup, a subsequent commit to the POC branch triggers the hosted workflow. It will:

1. Create a temporary Wrangler config using the D1 database ID from GitHub Secrets (the ID is not committed).
2. Apply the POC migration to the dedicated remote D1 database.
3. Deploy the POC Worker to the dedicated Cloudflare account.
4. Set the Worker-only `POC_SECRET`.
5. Run all hosted experiments A–E against that D1 database.
6. Upload `test-results/remote-summary.json` as GitHub Actions evidence.

The workflow does not run merely because the variable is enabled; a subsequent qualifying push is required. No manual test commands or independent testing are required from the owner.

### Safety and limits

- Do not use the Cloudflare account that hosts KKH or production systems.
- Never point this workflow at production D1 or use real PT TPB records.
- The remote runner creates synthetic records and currently does not clean them up automatically. Use a dedicated database that can be reset after evidence has been reviewed.
- The workflow deploys only the named POC Worker from this folder. The API token is stored only as a GitHub Secret and is never written to source files.
- Keep the Cloudflare account on Free; no paid fallback or automatic upgrade is allowed.
- If the dedicated account, database, token, or GitHub Secrets are not configured, hosted testing remains BLOCKED. No Cloudflare credentials should be shared in this conversation.

## Important D1 design constraints being tested

D1 does not expose interactive `BEGIN/COMMIT` transactions through the Worker binding. Multi-statement atomic operations use `DB.batch([...])`; conditional state transitions must use guarded writes and database constraints. This harness deliberately tests those patterns instead of a read-then-write pre-check.

## Test report

See `RESULTS.md`. Every remote test result must include date/time (WITA), environment, commit SHA, concurrency, repetitions, raw outcomes, and reviewer. Result values remain BLOCKED until evidence is attached.

## Official references

- D1 SQL transactions and batch semantics: https://developers.cloudflare.com/d1/sql-api/sql-statements/
- D1 conditional atomic updates: https://developers.cloudflare.com/d1/best-practices/query-d1/
- D1 limits and single-threaded execution: https://developers.cloudflare.com/d1/platform/limits/
- Workers Vitest integration: https://developers.cloudflare.com/workers/testing/vitest-integration/


## Query-efficiency audit branch

The branch `poc/poc-01-d1-efficiency-audit` adds an additive index migration in `migrations/0002_query_efficiency_indexes.sql`, query-plan assertions, and an isolated local D1-compatible GitHub Actions workflow. This branch does not target the hosted Cloudflare test database and must not be used to trigger another hosted stress run.

The index migration is a candidate optimization. Local CI passed in [GitHub Actions Run #8](https://github.com/denif94/app-development-roadmap/actions/runs/51045781196): 9 tests passed, 0 failed, 0 errors, 0 skipped. Experiment F checked the complete Group Claim eligibility INSERT and its correlated predicates. This confirms local query-plan selection only; it does not measure Cloudflare-hosted row-read savings. A quota-controlled hosted before/after measurement is still required before adoption into the primary POC branch. The current quota-exhausted hosted database must not be stress-tested again.
