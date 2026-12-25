# Task 09 — WITA Midnight Scheduler Hardening Handover

**Repository:** `https://github.com/denif94/main-sistem-tpb-ops-bkj`
**Branch:** `main`
**Task 08 tip / Task 09 starting commit:** `8182d18474719be154e1af8c72e65948aad79f5b`
**Date:** 2026-12-25
**Scope:** Resolve Task 07 findings **H-01** (WITA midnight Cron Trigger not configured), **M-08** (500-candidate limit), and **L-06** (missing time/date protection and extra PENDING/REVISION claim cleanup in the mandatory transition). Prepare deployment configuration and documentation only. No deployment occurred. No production Worker, Cron Trigger, database, bucket, or other production resource was created. No other Task 07 finding was implemented and Task 10 was not started.

---

## 1. Original findings verified against source

| Finding | Task 07 statement | Verified in source before changes |
|---|---|---|
| **H-01** | The Worker `scheduled()` handler existed, but `app/wrangler.jsonc` had no `triggers` block. The mandatory 00:00 WITA auto-PENDING transition would not run in deployment. | `app/src/index.js` exported `scheduled(event, env)`; `app/wrangler.jsonc` had no `triggers` key. |
| **M-08** | `runWitaBoundaryPending` selected candidates with `LIMIT 500`, then unconditionally set `scheduler_runs.completed_at`. Later same-date invocations skipped because the run was already "completed". | `app/src/jobs/wita-boundary.js` candidate query ended `ORDER BY t.created_at ASC, t.ticket_id ASC LIMIT 500`; completion update ran after one loop. |
| **L-06** | The job accepted any `now`/`businessDate` without checking the 00:00 WITA boundary, so a daytime or manual invocation could force active Tickets to PENDING. The same mandatory run also released claims on PENDING/REVISION Tickets (`SYSTEM_AUTO_RELEASE_CLAIM`), beyond the stated canonical transition. | No time guard existed. Candidate query included `t.status IN ('PENDING', 'REVISION')` with an active claim. |

The `scheduled()` handler also fell back to `Date.now()` when `event.scheduledTime` was missing or invalid, so a bad invocation could use the wall clock instead of the authoritative scheduled time.

---

## 2. Root causes

1. **H-01:** Deployment configuration had no Cloudflare Cron Trigger. The schedule was only implied by code, comments, and handovers. `app/wrangler.jsonc` had no `triggers.crons`.
2. **M-08:** The candidate query was capped at 500 rows, and the job treated the end of that single query loop as completion. There was no cursor, no recount, no remaining count, and no partial/failed state in `scheduler_runs`.
3. **L-06:** The job had no validation that the execution timestamp was at 00:00 WITA. The `businessDate` parameter could also be supplied independently of `now`. The optional PENDING/REVISION claim cleanup was mixed into the same mandatory transition query and command loop.

---

## 3. Exact business-date and timezone implementation

All business dates remain **Asia/Makassar (WITA)**, UTC+08:00, with no daylight saving time.

- `app/src/lib/wita.js`:
  - `getWitaBusinessDate(utcMs)` derives `YYYY-MM-DD` using `Intl.DateTimeFormat` with `timeZone: "Asia/Makassar"`.
  - `witaDayStartUtcMs(witaDate)` converts 00:00 WITA to UTC epoch milliseconds: `Date.UTC(year, month - 1, day) - 8 hours`.
  - `evaluateWitaBoundaryTime(utcMs, { toleranceMs })` derives the WITA business date from the supplied timestamp, computes the exact 00:00 WITA boundary instant, and accepts only `0 <= timestamp - boundary <= toleranceMs`.
  - `WITA_BOUNDARY_GRACE_MS` is **5 minutes** (00:00:00.000–00:05:00.000 WITA) to absorb normal Cron delivery delay and immediate retries. Normal working hours 06:00–18:00 WITA can never pass the guard.
  - `isWitaMidnightBoundary(utcMs)` exposes the boolean check.
- UTC equivalents: **16:00 UTC on the previous calendar day** is 00:00 WITA on the next WITA date. No UTC calendar-date shortcut is used.
- `businessDate` is always derived from the execution timestamp. Caller-supplied `businessDate` override was removed.

---

## 4. Time guard design (Scope A)

The Worker `scheduled(event, env)` handler in `app/src/index.js`:

1. Reads `event.scheduledTime` as the authoritative execution time.
2. Rejects a missing, non-numeric, non-finite, or non-positive timestamp with status `SKIPPED_INVALID_TIMESTAMP` and reason `INVALID_SCHEDULED_TIME`. It never falls back to `Date.now()`.
3. Calls `runWitaBoundaryPending(env.DB, { now: scheduledTime })`.

`runWitaBoundaryPending` applies the guard before any Ticket write:

1. Invalid timestamp → `SKIPPED_INVALID_TIMESTAMP`, no DB write.
2. Already-completed run for that WITA business date → `ALREADY_COMPLETED`, `skipped: true`, `alreadyCompleted: true`, no Ticket write. This keeps existing same-date idempotency.
3. Timestamp outside the 00:00–00:05 WITA window → `SKIPPED_TIME_GUARD` with reason `TIME_GUARD_REJECTED` and `guardReason` (`NOT_BOUNDARY_WINDOW` or `BEFORE_BOUNDARY`). No `scheduler_runs` row is created and no Ticket is modified.
4. Only a valid boundary invocation creates/continues the `scheduler_runs` row and processes Tickets.

A direct call to `runWitaBoundaryPending` with daytime time is rejected by the same guard, so a manual or misconfigured invocation cannot force PENDING during working hours. Frontend clocks and manually supplied business dates are not used.

---

## 5. Scheduler eligibility rules and transition outcomes (Scope C)

Mandatory transition (executed by the scheduled job):

| Source state | Additional condition | Outcome |
|---|---|---|
| `IN_PROGRESS` | Has an `ACTIVE` claim **or** an active execution (`ticket_executions.ended_at IS NULL`) | → `PENDING` with `pending_reason_code = AUTO_PENDING_DAY_BOUNDARY`; version +1; active execution ended with `end_reason_code = AUTO_PENDING_DAY_BOUNDARY`; active claim set to `RELEASED` with the same reason; `AUTO_PENDING_DAY_BOUNDARY` SYSTEM event; `TICKET_AUTO_PENDING_DAY_BOUNDARY` audit row; deterministic command receipt `sys-wita-<businessDate>-pending-<ticketId>`. |
| `QUEUED` | Has an `ACTIVE` claim (claimed but not started) | → `PENDING` with the same reason, claim release, event, audit, and receipt. No execution is created or modified. |
| `QUEUED` without an active claim | — | Unchanged. |
| `PENDING` | Any claim state | Unchanged by the mandatory transition. Claim cleanup is separate (below). |
| `REVISION` | Any claim state | Unchanged by the mandatory transition. Claim cleanup is separate (below). |
| `AWAITING_VERIFICATION` | — | Unchanged. |
| `CLOSED` | — | Unchanged, terminal. |
| `CANCELLED` | — | Unchanged, terminal. |

**Separate stale-claim cleanup:** `runStaleClaimCleanup(db, { now })` is exported separately and is **not called by `scheduled()`**. When explicitly invoked with owner authorization, it releases an active unstarted claim on `PENDING`/`REVISION` Tickets, leaves the Ticket status unchanged, increments version, writes `AUTO_CLAIM_RELEASED` event + `TICKET_CLAIM_AUTO_RELEASED` audit + receipt `sys-wita-<businessDate>-release-<ticketId>`, and uses its own `scheduler_runs` job name `WITA_STALE_CLAIM_CLEANUP`. This preserves the previous conservative cleanup capability without mixing it into the mandatory midnight rule. **No PENDING/REVISION status or reason is changed by the scheduled job.**

---

## 6. Chunking and retry design (Scope B)

- `LIMIT 500` was removed.
- Candidates are read with **bounded keyset pagination** (`LIMIT` default **100**, maximum 500) ordered by `created_at ASC, ticket_id ASC`, using `(created_at, ticket_id)` as a stable cursor. Only one bounded chunk is held in memory at a time.
- Each Ticket is processed in its own `DB.batch()` transaction. The Ticket UPDATE is guarded by `ticket_id`, `version`, prior `status`, and the eligibility condition. Execution end, claim release, event, audit, and receipt are gated by the resulting Ticket version / deterministic receipt.
- Deterministic receipt IDs plus version guards prevent duplicate transitions, duplicate lifecycle events, duplicate audit rows, and duplicate receipts. A retry skips already-transitioned Tickets because they are no longer eligible; an existing receipt also counts as skipped.
- After each processed Ticket, progress is written to `scheduler_runs.summary_json` (`status: RUNNING`, processed count, skipped count, processed Ticket IDs, chunk count, attempt count, execution ID).
- After each pass, the job runs a `COUNT(*)` recount over the same eligibility rule. `scheduler_runs.completed_at` is set **only when the recount returns 0**. If a late eligible Ticket appears behind the cursor, the job rescans from the start (bounded by 20 passes).
- On processing failure, the run row stays incomplete (`completed_at NULL`) with `status: FAILED`, processed count, remaining count, and sanitized error text. The error is logged and re-thrown so the platform/operator can retry.
- A retry with the same boundary timestamp (or another timestamp inside the 00:00–00:05 WITA window) continues safely. Progress counters merge with the earlier attempt, and no duplicate events/audits/receipts are written.
- Failure during the middle of a multi-chunk run was proven with a synthetic SQLite trigger that aborts one Ticket update in chunk 2; after dropping the trigger, the retry completed the remaining 3 Tickets and each Ticket had exactly one event, audit row, and receipt.

---

## 7. Failure handling and monitoring (Scope E)

Every invocation writes one structured JSON log event through the existing sanitized logger (`app/src/lib/logger.js`):

- `wita_boundary_run_completed` (info)
- `wita_boundary_run_skipped` (info/warn)
- `wita_boundary_run_failed` (error)
- `wita_boundary_run_partial` (error)

Fields: `jobName`, `executionId`, `businessDate`, `executionTimestamp`, `status`, `processedCount`, `skippedCount`, `remainingCount`, `reason`/`guardReason`, `error`. The sanitizer redacts sensitive keys; the job logs no passwords, tokens, credentials, personal data, or evidence contents. `scheduler_runs.summary_json` stores the same operational fields for later inspection. No paid monitoring dependency was added. Cloudflare Workers Observability is already enabled in `wrangler.jsonc`; Cloudflare logs can be inspected with Dashboard Observability or `wrangler tail` after an authorized deployment.

---

## 8. Cron configuration prepared (Scope D)

`app/wrangler.jsonc` now contains:

```jsonc
"triggers": {
  "crons": ["0 16 * * *"]
}
```

- `0 16 * * *` UTC = 00:00 Asia/Makassar daily (WITA has no DST).
- The Worker entry point remains `src/index.js`, whose default export contains `fetch` and `scheduled`.
- Local development: `wrangler dev` does not execute Cron Triggers automatically. Local testing uses direct `worker.scheduled()` calls in Vitest or `wrangler dev --test-scheduled` with a manual scheduled request. No local scheduling behavior was added.
- No production account, Worker, Cron Trigger, D1, or R2 resource was created or deployed. The existing D1/R2 names and IDs in `wrangler.jsonc` remain local placeholders and were not changed.

### Remaining manual production activation steps

These steps need the project owner and live Cloudflare account access, and were **not** performed:

1. Replace the placeholder Worker name, D1 `database_id`/name, and R2 bucket name in the authorized production configuration, and set production variables/observability as approved (Task 07 deployment readiness work; not part of Task 09).
2. Deploy under explicit owner authorization, for example from `app/`: `npx wrangler deploy` (this uploads the Worker and activates the `0 16 * * *` Cron Trigger from `wrangler.jsonc`). Alternatively, in the Cloudflare Dashboard: Worker → Settings → Trigger Events → Cron Triggers → add `0 16 * * *` (UTC).
3. Verify the trigger is active: Cloudflare Dashboard Worker → Settings → Trigger Events → Cron Triggers shows `0 16 * * *`; or `npx wrangler deployments list` / `npx wrangler tail` to watch scheduled invocations in WITA.
4. Verify a successful scheduled run after 16:00 UTC: check the Worker log for `wita_boundary_run_completed` (or observe `{"ok":true}` scheduled invocation), query `scheduler_runs` for job `WITA_DAY_BOUNDARY_PENDING` and the WITA business date with `completed_at` set and `processedCount`/`remainingCount = 0`, then confirm `tickets` status `PENDING`, `ticket_events` `AUTO_PENDING_DAY_BOUNDARY`, `audit_events` `TICKET_AUTO_PENDING_DAY_BOUNDARY`, and `command_receipts` `sys-wita-<date>-pending-<ticketId>` for the synthetic staging data.
5. Optionally test the deployed trigger without waiting for midnight only if the owner authorizes a staging test; do not change production schedules for testing.

---

## 9. Tests and actual local results

New test file: `app/test/wita-boundary-hardening.test.js` (8 tests). Existing Task 02/05/08 tests were not weakened.

| Required coverage | Test location | Result |
|---|---|---|
| Correct 00:00 WITA boundary | `wita-boundary-hardening.test.js` boundary transition + diagnostics | PASS |
| UTC-to-WITA conversion, day/month/leap-day/year boundaries | helper test | PASS |
| Daytime/pre-boundary/missing timestamp rejection or safe skip | time-guard test + `scheduled()` invalid timestamp | PASS |
| Duplicate invocation for the same business date | idempotency test | PASS |
| More than 500 eligible Tickets | 505 Tickets seeded, default chunking, 6+ chunks | PASS |
| Multiple processing chunks | `chunkCount >= 6` in 505 test; `chunkSize: 2` retry test | PASS |
| Failure during a middle chunk followed by retry | synthetic SQLite trigger aborts Ticket 3 of 5 in chunk 2 | PASS |
| No duplicate lifecycle events after retry | per-Ticket event/audit/receipt count = 1 | PASS |
| Already-completed (CLOSED) Tickets unchanged | special-state test | PASS |
| Cancelled Tickets unchanged | special-state test | PASS |
| PENDING and REVISION Tickets unchanged; cleanup separate | special-state test + explicit `runStaleClaimCleanup` | PASS |
| Offline synchronization after midnight | `wita-boundary-hardening.test.js` focused check + existing `sync-offline.test.js` full flow | PASS |
| Completion only after all candidates processed | 505 test completion row; failure test incomplete until retry | PASS |
| Diagnostics fields and no sensitive data | structured log assertions | PASS |
| Existing lifecycle/auth regressions | full Vitest suite | PASS |

Actual commands and results on the Task 09 working tree (local workspace Node v24.22.1, synthetic data only):

| Command | Actual result |
|---|---|
| `cd app && node scripts/validate-migrations-local.mjs` | **PASS** — exit 0; 5 migrations, 23 tables, 38 indexes, 45 triggers; fresh and 0004→0005 upgrade checks pass. No migration was changed. |
| `cd app && npm test` | **PASS** — **30 test files, 165/165 tests passed**, 0 failed, 0 skipped. Includes new 8 Task 09 tests, Task 08 concurrency tests, existing WITA time, offline sync, lifecycle and auth tests. |
| `cd app && npm run build:check` | **PASS** — exit 0; 30 assets, Worker upload 463.74 KiB / gzip 86.23 KiB; dry-run only, no deployment. |
| `cd app && node scripts/backup-restore-local.mjs` | **PASS** — exit 0, integrity OK with 0 findings. |
| `cd app && node scripts/integrity-check-local.mjs` | **PASS** — exit 0; required synthetic findings detected; row counts unchanged; no automatic repair. |
| `python3 scripts/validate_pttpb_docs.py` | **PASS** — `10 required documents and all invariant checks.` |
| `npx --yes yaml-lint .github/workflows/pttpb-ci.yml` | **PASS** — `YAML Lint successful.` (after the Node pin correction below). |

### Hosted GitHub Actions result

- First hosted `PT TPB Application CI` run for Task 09 commit `0e40ed6` (run `51797271027`) completed with **failure** at step **Run complete Vitest test suite**. Cause recorded in the job log: Node `22.13.0` was below the installed dependency engine requirements (`wrangler@4.176.0`, `miniflare@5.20261216.0`, `undici@8.13.1`, `@cloudflare/workers-utils@0.67.0` all require Node `>=22.19.0`), so Vitest config loading failed in `undici` (`Cannot read properties of undefined (reading 'bind')`). Install dependencies and migration validation succeeded; build/backup/integrity/docs steps were skipped after the failure.
- Correction: `.github/workflows/pttpb-ci.yml` Node version pin changed from `22.13.0` to **`22.19.0`**, which satisfies both `node:sqlite` availability (unflagged from 22.13.0) and the dependency engines (`>=22.19.0`). No test or check was weakened.
- The hosted result of the corrected workflow run is reported in the Task 09 completion report after push. Local results above are separate from the hosted result.
- The existing `PT TPB Documentation Readiness Validation` run for the same commit completed with **success**.

Not run or not verifiable locally:

- **Hosted Cloudflare Cron/Worker/D1/R2 test:** no production or staging resource was created or deployed.
- Local checks ran on Node v24.22.1; CI pins Node 22.19.0. The exact CI Node runtime was not executed locally; hosted CI verifies it.

---

## 10. Files changed

| File | Change |
|---|---|
| `app/src/lib/wita.js` | Added `WITA_BOUNDARY_GRACE_MS`, `evaluateWitaBoundaryTime`, `isWitaMidnightBoundary`; existing conversion helpers preserved. |
| `app/src/jobs/wita-boundary.js` | Time guard, keyset chunking (default 100), per-Ticket transaction/progress, PRD eligibility only (`IN_PROGRESS` claimed/started and claimed `QUEUED`), recount before completion, failed/partial state, diagnostics logs, separate `runStaleClaimCleanup`. |
| `app/src/index.js` | `scheduled()` now uses only a valid `event.scheduledTime`; invalid timestamps return `SKIPPED_INVALID_TIMESTAMP` and never fall back to `Date.now()`. |
| `app/wrangler.jsonc` | Added `triggers.crons: ["0 16 * * *"]` with local/test-scheduled note. Placeholder resource names/IDs unchanged. |
| `app/test/wita-boundary-hardening.test.js` | New 8-test hardening suite (505-candidate chunking, mid-chunk failure/retry, time guard, state exclusions, separate cleanup, diagnostics). |
| `app/README.md` | Updated WITA scheduler paragraph to match Task 09 configuration and note no deployment. |
| `docs/handover/TASK-09-WITA-MIDNIGHT-SCHEDULER-HARDENING-HANDOVER.md` | This handover. |

Not changed: ticket lifecycle rules, batch rules, customer/location rules, evidence/offline sync rules, backup architecture/destination, auth algorithm/PBKDF2 iterations/password policy, device master, recurring Report Ticket generation, migrations/schema, production Cloudflare resource settings, Task 07 audit/roadmap, `app/package.json`/lockfile. The Task 08 CI workflow logic was kept; only its Node version pin changed from `22.13.0` to `22.19.0` after the first hosted run showed dependency engine requirements above `22.13.0` (`>=22.19.0`). No production resources were created or deployed. Task 10 was not started.

---

## 11. Known limitations

1. **Cron delivery and retry window:** the guard accepts only 00:00:00–00:05:00 WITA. A platform retry carrying the original `scheduledTime` is accepted; a manual invocation later in the day is rejected by design. There is no separate admin replay endpoint; a safe continuation requires replaying with the original boundary timestamp (or inside the grace window) or an owner-authorized operational procedure.
2. **No missed-run backfill:** if no invocation happens for a WITA date, the job does not retroactively process that date. This matches the canonical "missed runs are not backfilled" rule for recurring report periods and is documented for the boundary job; a missed run is visible only through monitoring/logs, not an automatic alert.
3. **Progress storage size:** `summary_json` stores processed Ticket IDs for the business date. It is bounded by the candidate count per day and fits the existing schema; no schema change was made. At very large daily volume the JSON grows linearly with processed Tickets.
4. **No schema migration:** diagnostics use the existing `scheduler_runs.summary_json` column. No new index or table was added; the existing `idx_tickets_queue` supports ordering, and eligibility uses existing claim/execution indexes.
5. **Hosted verification pending:** Cloudflare Cron delivery, actual trigger activation, Worker/D1 timing, and hosted scheduler evidence remain unproven until an explicitly authorized staging/production deployment. Task 07 verdict **A. NOT READY** remains in effect; other findings (H-02–H-05, M-01–M-10 except the part of M-08 closed here, L-01–L-09) remain open.
6. **Stale-claim cleanup is not automatic:** `runStaleClaimCleanup` must be invoked explicitly after owner authorization; PENDING/REVISION active claims are left untouched by the scheduled midnight job by design.

---

## 12. Confirmation

- No Cloudflare Worker, Cron Trigger, D1 database, R2 bucket, or other production resource was created.
- No deployment or production write occurred.
- All tests used synthetic local data only.
- Only Task 09 files were changed on `main`; no other branch was created, no force push was used, and Task 10 was not started.
