# Task 08 — Account Activation Race Fix & CI Quality Gate Handover

**Repository:** `https://github.com/denif94/main-sistem-tpb-ops-bkj`
**Branch:** `main`
**Task 07 audit baseline:** `b15adf7b47710b52ff12ad4e9446008be9f54a3f`
**Task 08 starting commit:** `8e2283bbdab5833d1024cbaf07a68bc70230a3a8` (Task 07 audit documents)
**Date:** 2026-12-25
**Scope:** Fix finding **M-06** (concurrent account activation race) and establish **L-09** (GitHub Actions application quality gate). No other Task 07 remediation was started. No deployment occurred. No production or paid resource was created.

---

## 1. Problem identified

Task 07 finding **M-06** (`docs/audit/TASK-07-INDEPENDENT-PROJECT-AUDIT.md`, §9) reported that two simultaneous `POST /api/v1/auth/activate` requests could both commit credential changes for the same activation code, and the losing request could overwrite the password and append an audit row even though it returned `ACTIVATION_CODE_INVALID`.

The audit description was verified against the actual source before any change:

- `app/src/db/user-repository.js` `activateAccount()` selected an unused, unexpired `user_activation_codes` row outside the write transaction.
- It then ran one `db.batch()` with three statements:
  1. an unconditional `INSERT ... ON CONFLICT(user_id) DO UPDATE` into `user_credentials`;
  2. `UPDATE user_activation_codes SET used_at = ? WHERE code_id = ? AND used_at IS NULL`;
  3. an unconditional `INSERT INTO audit_events` with `ACCOUNT_ACTIVATED`.
- Only after the batch committed did it check `results[1].meta.changes !== 1` and throw `ACTIVATION_CODE_INVALID`.

Task 07 finding **L-09** reported that no GitHub Actions workflow ran the application checks. The existing `.github/workflows/pttpb-docs-validation.yml` only ran `scripts/validate_pttpb_docs.py` and the OpenAPI lint on documentation path changes.

---

## 2. Root cause

`DB.batch()` in D1 is an atomic SQL transaction, but it does not abort or roll back because one statement inside the batch matched zero rows. The guard `WHERE used_at IS NULL` was correct, but the credential upsert and the audit insert were not conditioned on that guard succeeding.

When two requests read the same unused code row before either batch committed (the window is wide because both requests compute PBKDF2 hashes before the batch), the first batch consumed the code and the second batch:

- updated the activation code row with 0 rows changed;
- still inserted or overwrote `user_credentials` with the second request's password;
- still inserted a second `ACCOUNT_ACTIVATED` audit row;
- then threw `ACTIVATION_CODE_INVALID` after the transaction had already committed.

The result was a credential that did not match the caller who received HTTP 200, plus inconsistent audit history.

---

## 3. Files changed

| File | Change |
|---|---|
| `app/src/db/user-repository.js` | `activateAccount()` now consumes the code first and makes the credential upsert and audit insert conditional on that update via `SELECT ... WHERE changes() = 1`. The post-batch failure check now inspects the code UPDATE result (`results[0]`). No schema, migration, password algorithm, or iteration count changed. |
| `app/test/auth-activation-concurrency.test.js` | New test file: two simultaneous activations with the same code and different passwords, invalid code, already-used code, and expired code. |
| `.github/workflows/pttpb-ci.yml` | New GitHub Actions workflow that runs the seven existing validation commands on push to `main`, pull requests targeting `main`, and manual dispatch. |
| `docs/handover/TASK-08-ACTIVATION-RACE-CI-HANDOVER.md` | This handover document. |

No database schema or migration was changed. No authentication algorithm, password policy, or PBKDF2 iteration count was changed. No Task 01–06 business rule was changed. The audit documents were not modified.

---

## 4. Atomicity solution

`activateAccount()` now runs this `db.batch()` order in one D1 transaction:

1. **Consume the code first, guarded:**
   ```sql
   UPDATE user_activation_codes SET used_at = ?
   WHERE code_id = ? AND user_id = ? AND used_at IS NULL AND expires_at > ?
   ```
   Only one concurrent request can change 1 row; all others change 0 rows. The same `now` value used for the pre-check expiry test is used here, so a valid code at pre-check time still passes.
2. **Credential insert/update guarded by the code update:** `INSERT INTO user_credentials (...) SELECT ?,?,?,?,?,?,? WHERE changes() = 1 ON CONFLICT(user_id) DO UPDATE SET ...`. SQLite `changes()` returns the row count of the immediately preceding UPDATE on the same transaction connection. A losing request has `changes() = 0` and inserts or updates nothing.
3. **Audit insert guarded the same way:** `INSERT INTO audit_events (...) SELECT ... WHERE changes() = 1`. After the guarded credential statement, `changes()` is 1 only for the winner and 0 for a loser, so no losing audit row is written.

After the batch, `Number(results?.[0]?.meta?.changes ?? 0) !== 1` throws `ACTIVATION_CODE_INVALID`. Because the losing batch changed no rows in any table, the committed transaction is a no-op; a winner commits the code consumption, credential, and audit row together. If any statement fails, the D1 batch rolls back as before.

The `changes() = 1` guard pattern is already used in this project (`app/src/db/customer-repository.js`, `app/src/db/location-repository.js`, and the POC command receipts), so the change follows existing conventions.

Behavior that stayed the same:

- Code is hashed with SHA-256, single-use, 24-hour TTL, and uppercase-trimmed input.
- Password policy and PBKDF2-SHA256 with 100,000 iterations are unchanged.
- Error codes and messages are unchanged (`ACTIVATION_CODE_INVALID`, `ACTIVATION_CODE_EXPIRED`, `VALIDATION_ERROR`).
- Invalid, expired, and already-used code paths still fail before any credential write.

---

## 5. Concurrency test design and result

**Test file:** `app/test/auth-activation-concurrency.test.js` (Vitest, Cloudflare Workers test runtime with local D1).

| Test | Design | Result |
|---|---|---|
| Allows exactly one of two simultaneous activations with the same code | Superuser issues a valid code; two `POST /api/v1/auth/activate` requests start together with `Promise.all` using different passwords (`ConcurrentWinnerA1`, `ConcurrentWinnerB2`). Asserts statuses are exactly `{200, 400}`, loser error is `ACTIVATION_CODE_INVALID`, stored credential verifies only the winner's password, exactly one `ACCOUNT_ACTIVATED` audit row exists, exactly one code is marked used, winner can log in, loser password fails with `INVALID_CREDENTIALS`. | **PASS** |
| Rejects an invalid activation code without creating credentials or audit rows | Valid account and issued code; request uses a wrong code. Asserts `400 ACTIVATION_CODE_INVALID`, no `user_credentials` row, zero `ACCOUNT_ACTIVATED` audit rows. | **PASS** |
| Rejects an already-used code without changing credentials or audit history | Successful activation first, then a second activation with the same code and a new password. Asserts the second returns `400 ACTIVATION_CODE_INVALID`; credential hash, salt, iterations, `password_changed_at`, and `updated_at` are byte-for-byte unchanged; audit count unchanged; original password still logs in; new password fails. | **PASS** |
| Rejects an expired code without changing credentials or audit history | Code row inserted with `expires_at` in the past. Asserts `400 ACTIVATION_CODE_EXPIRED`, no credential row, zero audit rows. | **PASS** |

**Pre-fix proof:** The new test file was run against the original `activateAccount()` from commit `8e2283b` (temporary restore of the old file, then the fix was restored). Result: **1 failed, 3 passed** — the simultaneous-activation test failed as expected on the old implementation. With the fixed implementation: **4 passed**.

Existing activation coverage in `app/test/auth.test.js` (valid activation, weak password rejection, code reuse rejection, expired code, hash-only storage, 24-hour TTL) still passes unchanged.

---

## 6. CI workflow configuration

**File:** `.github/workflows/pttpb-ci.yml`
**Workflow name:** `PT TPB Application CI`
**Job:** `application-quality-gate` on `ubuntu-24.04`, timeout 30 minutes.

Triggers:

- `push` to `main`
- `pull_request` targeting `main`
- `workflow_dispatch` (manual)

Permissions: `contents: read` only. No repository secrets, Cloudflare tokens, or production credentials are referenced. Concurrency group cancels superseded runs on the same ref. Every step runs a real command and any non-zero exit status fails the job and the workflow.

| Step | Working directory | Command |
|---|---|---|
| Checkout | repo root | `actions/checkout@v4` |
| Set up Node.js | repo root | `actions/setup-node@v4`, `node-version: '22.13.0'`, npm cache keyed on `app/package-lock.json` |
| Set up Python | repo root | `actions/setup-python@v5`, Python 3.12 |
| Install dependencies from lockfile | `app` | `npm ci --no-audit --no-fund` |
| Validate database migrations (local fresh and upgrade) | `app` | `node scripts/validate-migrations-local.mjs` |
| Run complete Vitest test suite | `app` | `npm test` (`vitest run`) |
| Run production build dry-run | `app` | `npm run build:check` (`wrangler deploy --dry-run`, no deploy, no auth required) |
| Run local backup/restore validation | `app` | `node scripts/backup-restore-local.mjs` |
| Run local data integrity scanner | `app` | `node scripts/integrity-check-local.mjs` |
| Validate PT TPB documentation | repo root | `python3 scripts/validate_pttpb_docs.py` |

Why Node `22.13.0`: `app/package.json` requires Node `>=22.0.0`, and the Task 06 local scripts import `node:sqlite`, which is available without `--experimental-sqlite` only from Node `22.13.0` onward. The version is pinned exactly for reproducible runs.

Why the existing scripts are used directly: all seven commands already exist and pass locally. No replacement scripts or new dependencies were added. The existing `.github/workflows/pttpb-docs-validation.yml` still runs as before; the new workflow adds the application gates and runs the documentation validator for every push and pull request to `main` regardless of changed paths.

### 6.1 How to interpret failed checks

Open the failed workflow run, then the failed step. Each step maps to one check:

| Failed step | Meaning | Typical cause / action |
|---|---|---|
| Install dependencies from lockfile | `npm ci` failed | `app/package-lock.json` and `app/package.json` disagree, lockfile is corrupt, or the registry is unavailable. Fix the lockfile; do not switch to `npm install`. |
| Validate database migrations | Local fresh install or 0004→0005 upgrade check failed | A migration file is invalid, breaks an expected table/index/trigger, or loses data on upgrade. Read the assertion message in the step log. |
| Run complete Vitest test suite | One or more Vitest tests failed | Read the failing test file and assertion. Do not skip or weaken a test to pass CI. |
| Run production build dry-run | `wrangler deploy --dry-run` failed | Bundle/config error (`wrangler.jsonc`, imports, syntax, asset directory). Dry-run never deploys. |
| Run local backup/restore validation | Local backup, verify, or isolated restore failed | Backup/restore regression or integrity failure. Read the assertion label in the log. |
| Run local data integrity scanner | Scanner did not detect required synthetic corruption or changed data | Integrity scanner regression. The scanner must stay read-only. |
| Validate PT TPB documentation | Required document or invariant check failed | Re-run `python3 scripts/validate_pttpb_docs.py` locally; restore the missing document or invariant text. |

A workflow failure blocks merge to `main` when branch protection requires this check. Local reproduction: run the same command from the same working directory shown in the table above.

---

## 7. Commands executed and actual results

All commands were executed in this workspace on `main` at the commit before the Task 08 commit, with synthetic local data only.

| # | Command | Result observed |
|---|---|---|
| 1 | `git remote -v`, `git branch -a`, `git status --porcelain`, `git log`, `git ls-remote origin refs/heads/main` | Remote = `https://github.com/denif94/main-sistem-tpb-ops-bkj.git`; remote `main` = `8e2283bbdab5833d1024cbaf07a68bc70230a3a8`; working tree clean; switched from `freebuff/15219b5f053a735ba1598039` to `main` before editing. |
| 2 | `cd app && npx vitest run test/auth-activation-concurrency.test.js test/auth.test.js` | **PASS** — 2 files, 12 tests (4 new + 8 existing auth). |
| 3 | New concurrency test against original `activateAccount()` (temporary) | **EXPECTED FAIL** — 1 failed, 3 passed; confirms the test detects M-06. Fix restored immediately. |
| 4 | `cd app && npm test` (`vitest run`) | **PASS** — **29 test files, 157/157 tests passed**, 0 failed, 0 skipped. |
| 5 | `cd app && node scripts/validate-migrations-local.mjs` | **PASS** — exit 0 (fresh install and 0004→0005 upgrade). |
| 6 | `cd app && npm run build:check` | **PASS** — exit 0; 30 assets, Worker bundle 454.07 KiB / gzip 84.03 KiB; dry-run only, no deployment. Also ran with an empty `HOME` to confirm no Cloudflare login/config is required. |
| 7 | `cd app && node scripts/backup-restore-local.mjs` | **PASS** — exit 0. |
| 8 | `cd app && node scripts/integrity-check-local.mjs` | **PASS** — exit 0; required synthetic findings detected; row counts unchanged; no auto repair. |
| 9 | `python3 scripts/validate_pttpb_docs.py` (after creating this handover) | **PASS** — `PT TPB documentation validation PASS: 10 required documents and all invariant checks.` |
| 10 | `npx --yes yaml-lint .github/workflows/pttpb-ci.yml` | **PASS** — `YAML Lint successful.` Local `python3` has no `yaml` module, so the YAML parser check used `yaml-lint` instead. |
| 11 | Workflow command-path check | Every referenced script and npm script exists in the repository at the pinned paths and ran locally (rows 4–9). |
| 12 | `git status --porcelain`, diff review, secret scan | Only Task 08 files are changed/untracked; `.wrangler/` output is gitignored; no secrets, tokens, credentials, or generated files are staged. |

Checks not executed or not verifiable locally:

- The GitHub Actions workflow has not run on GitHub runners at the time of writing; the first run occurs after the push to `main`. Local YAML lint and local execution of every step command are the evidence available before that run.
- Local checks ran on Node v24.22.1 (workspace Node). CI pins Node 22.13.0; that exact runtime was not executed locally. Compatibility is based on `engines.node >= 22.0.0` and the Node 22.13.0 `node:sqlite` unflagging documented by Node.js.
- No hosted Cloudflare D1/R2/Worker test, browser E2E, or production check was run.

---

## 8. Known limitations

1. **M-06 fix is at the D1 transaction boundary:** correctness depends on D1 serializing write transactions and on SQLite `changes()` reflecting the immediately preceding statement inside a `db.batch()`. This matches the project's existing `changes() = 1` guard pattern and is covered by the concurrent test in the local Workers Vitest runtime. It was not load-tested against hosted D1 under real network concurrency.
2. **No schema change:** the fix uses the existing `used_at` column; no new column or constraint was added. `user_activation_codes` keeps its existing immutability trigger.
3. **CI does not deploy or create Cloudflare resources:** the build step is a dry-run only. Hosted D1/R2/Cron verification remains a later, separately authorized task.
4. **No branch protection change:** the workflow will report a failed check, but making it a required merge gate needs repository branch-protection settings controlled by the repository owner; this task did not change repository settings.
5. **Existing stale labels not changed:** `app/public/index.html` and README still reference earlier task ranges; that is Task 07 finding **L-08**, outside Task 08 scope.
6. **Documentation validator dependency:** `scripts/validate_pttpb_docs.py` uses only the Python standard library; the workflow installs Python 3.12 for it. The Redocly OpenAPI lint remains in the existing docs workflow and was not duplicated here.

---

## 9. Remaining Task 07 findings not addressed

Task 08 implements only **M-06** and **L-09**. The following Task 07 findings and verification gaps remain open and unchanged:

- **High:** `H-01` WITA Cron Trigger not configured; `H-02` backup is manual, unencrypted, same-bucket, not scheduled, no Google Drive; `H-03` backup duplication/scale/empty-target restore and RPO risk; `H-04` PBKDF2 100k vs Workers Free 10 ms CPU; `H-05` no device binding/revocation, no 24-hour offline lease, no local encryption.
- **Medium:** `M-01` Device Master and derived counts; `M-02` recurring Report Ticket generation; `M-03` dispatch/force release/verifier reassignment; `M-04` work-hour rule optional enforcement; `M-05` Batch PIC not validated against users; `M-07` backup verification/recovery gaps; `M-08` WITA boundary `LIMIT 500` truncation; `M-09` completion evidence gate not execution-scoped; `M-10` batch photos remain interim references.
- **Low/Informational:** `L-01` Origin/CSRF middleware; `L-02` CSP/HSTS/Permissions-Policy headers; `L-03` API rate limits; `L-04` login enumeration/timing; `L-05` integrity scanner coverage; `L-06` WITA job time guard; `L-07` queue "newest" ambiguity; `L-08` stale UI/doc labels; `I-01` observability/cost alerts; `I-02` Worker Static Assets vs Pages architecture decision; `I-03` backup monitoring/runbook.
- **Verification gaps:** hosted D1/R2/Cron and auth CPU tests, real browser/device tests, production configuration, and a re-audit before any readiness verdict change.

Task 07 verdict **A. NOT READY** remains in effect. No production deployment or remediation beyond M-06 and L-09 is authorized by this task.
