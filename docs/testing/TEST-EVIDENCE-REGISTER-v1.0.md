# Test Evidence Register v1.0

**As of:** 2026-12-24 | **Branch:** main

A green CI run proves only the exact tests and code revision in that run.

## Local task implementation evidence (non-CI, self-tested)

These runs are local engineering checks, not CI runs, hosted proof, UAT or independent audit. They do not change the HOLD verdict below.

| Task | Baseline | Local command | Result | Scope / limits |
|---|---|---|---|---|
| Task 01 — Customer Master & Work Location | `5c13bd0e1b5d1d99c228626271819279ea477db2` | `npm test`, `npm run build:check`, docs validator in `app/` | PASS (36/36 Vitest at Task 01; full regression re-run in Task 02 as part of 68/68) | Local D1/Workers only; no production auth, no hosted resources, no browser E2E |
| Task 02 — Ticketing Core & Ticket Lifecycle | `c4ca31e2f050bd2b4bd70e8e6a35ade158cdeeeb` | `cd app && npx vitest run` | PASS — 9 files, 68/68 tests (Task 01 36/36 + Task 02 32/32) | Local Vitest + local D1 only; covers creation/numbering, lifecycle, WITA boundary job (direct call), role/security, frontend rendering/API client |
| Task 02 — build and migrations | `c4ca31e2f050bd2b4bd70e8e6a35ade158cdeeeb` | `npm run build:check`; `npm run db:migrate:local` | PASS — dry-run build 160.03 KiB (gzip 28.78 KiB); migration `0001` 17 commands + `0002` 30 commands applied locally | No deployment; no Cloudflare Cron Trigger; `ENVIRONMENT=production` + `ALLOW_DEV_AUTH_ADAPTER=false` in config |
| Task 02 — local server smoke | `c4ca31e2f050bd2b4bd70e8e6a35ade158cdeeeb` | `npm run dev -- --port 3000`; `GET /api/v1/health`; `GET /api/v1/tickets` | PASS — HTTP 200 health; HTTP 200 empty queue with dev Technician headers | Local dev auth adapter only; no browser click-through |
| Task 02 — docs validator | Task 02 docs update | `python3 scripts/validate_pttpb_docs.py` | PASS — 10 required documents and all invariant checks | Validator checks document invariants, not runtime behavior |
| Browser / Playwright E2E, independent audit, hosted D1/R2/Cron, offline sync | — | — | NOT RUN | Out of scope / not implemented; see `docs/handover/TASK-02-TICKETING-CORE-HANDOVER.md` |
| Task 03 — Mobilization Batch | `9991220a188116ee50b08c8f4fe26604c837328c` | `cd app && npx vitest run` | PASS — 14 files, 99/99 tests (Task 01 36/36 + Task 02 32/32 + Task 03 31/31) | Local Vitest + local D1 only; covers Batch creation/numbering, membership/suggestions, optional batching, lifecycle/close guards, concurrency, role/PIC security, DB immutability triggers, frontend rendering/API client, Ticket regression |
| Task 03 — build and migration | `9991220a188116ee50b08c8f4fe26604c837328c` | `npm run build:check`; `npm run db:migrate:local` | PASS — dry-run build 240.84 KiB (gzip 40.84 KiB), 19 assets; migration `0003_mobilization_batches.sql` 26 commands applied locally | No deployment; `ENVIRONMENT=production` + `ALLOW_DEV_AUTH_ADAPTER=false` in config |
| Task 03 — local server smoke | `9991220a188116ee50b08c8f4fe26604c837328c` | `npm run dev -- --port 8799`; `GET /api/v1/health`; `GET /api/v1/mobilization-batches`; `GET /` | PASS — HTTP 200 health, 200 empty Batch list with dev Technician headers, 200 index containing `nav-batches` | Local dev auth adapter only; no browser click-through; process stopped after smoke |
| Task 03 — docs validator | Task 03 docs update | `python3 scripts/validate_pttpb_docs.py` | PASS — 10 required documents and all invariant checks | Validator checks document invariants, not runtime behavior |
| Task 03 — browser / Playwright E2E, independent audit, hosted D1/R2/Cron, offline sync | — | — | NOT RUN | Out of scope / not implemented; see `docs/handover/TASK-03-MOBILIZATION-BATCH-HANDOVER.md` |
| Task 04 — Authentication, Users & Location Scopes | `32e0c2d740108e79686c8fcbd0d076111eedfac0` | `cd app && npx vitest run` | PASS — 18 files, 119/119 tests (Task 01 36/36 + Task 02 32/32 + Task 03 31/31 + Task 04 20/20: auth 8, users 4, scopes 2, auth-frontend 6) | Local Vitest + local D1 only; covers login/logout/session expiry/rate limit/activation codes/production fail-closed, user CRUD/role safety/multiple Superusers/history, location scope enforcement across Customers/Locations/Tickets/Batches and role matrix, frontend states, Task 01–03 regression |
| Task 04 — build and migration | `32e0c2d740108e79686c8fcbd0d076111eedfac0` | `npm run build:check`; `npm run db:migrate:local` | PASS — dry-run build 314.04 KiB (gzip 55.68 KiB), 26 assets; migration `0004_auth_users_location_scopes.sql` 23 commands applied locally | No deployment; `ENVIRONMENT=production` + `ALLOW_DEV_AUTH_ADAPTER=false` in config |
| Task 04 — local dev smoke | `32e0c2d740108e79686c8fcbd0d076111eedfac0` | `npm run dev -- --port 8798`; health, auth-mode, dev bootstrap, login, `/me`, logout, `/` index | PASS — 200 health; dev bootstrap 201; synthetic superuser login 200 with cookie; `/me` 200 `authSource=SESSION`; logout 200; `/me` after logout 401; index contains `nav-users` | Local dev mode only; process stopped and port closed; no browser click-through |
| Task 04 — docs validator | Task 04 docs update | `python3 scripts/validate_pttpb_docs.py` | PASS — 10 required documents and all invariant checks | Validator checks document invariants, not runtime behavior |
| Task 04 — browser / Playwright E2E, independent audit, hosted D1/R2/Cron, device registration, offline sync | — | — | NOT RUN | Out of scope / not implemented; see `docs/handover/TASK-04-AUTHENTICATION-USERS-LOCATION-SCOPES-HANDOVER.md` |
| Task 05 — Evidence, Photo Workflow & Offline Synchronization | `7fa5fd5f7b91dc32bcc7527c8fa9f1945860e082` | `cd app && npx vitest run` | PASS — 22 files, 144/144 tests (Task 01–04 regression 119/119 + Task 05 25/25: evidence 7, sync-offline 5, offline-storage 3, sync-engine 10) | Local Vitest + local D1/R2 emulation only; covers upload validation/idempotency/limits/scope, private download, work stages/identity evidence/Report final PDF, offline-only rejection, sync idempotency/lost ack/conflict/stale/auth/validation, midnight WITA + post-midnight sync, IndexedDB persistence/quota/missing file, sync engine retry/partial upload/conflict requeue/batch limit; no browser E2E |
| Task 05 — build and migration | `7fa5fd5f7b91dc32bcc7527c8fa9f1945860e082` | `npm run build:check`; `npm run db:migrate:local` | PASS — dry-run build 401.68 KiB (gzip 72.40 KiB), 30 assets; bindings DB + local-only R2 `ATTACHMENTS`; migration `0005_evidence_work_stages_offline_sync.sql` 15 commands applied locally | No deployment; no hosted R2 bucket; no Cron Trigger; `ENVIRONMENT=production` + `ALLOW_DEV_AUTH_ADAPTER=false` in config |
| Task 05 — docs validator | Task 05 docs update | `python3 scripts/validate_pttpb_docs.py` | PASS — 10 required documents and invariant checks (re-run after handover/register update) | Validator checks document invariants, not runtime behavior |
| Task 05 — browser / Playwright E2E, physical device, independent audit, hosted D1/R2/Cron, encryption/device registration/offline lease | — | — | NOT RUN | Out of scope / not implemented; UI not visually tested; see `docs/handover/TASK-05-EVIDENCE-OFFLINE-SYNC-HANDOVER.md` |
| Task 06 — Integration, Backup & Recovery, and Comprehensive Testing | `10d000c3d96a169d39f33f6a4cfbcc0017814055` | `cd app && npx vitest run` | PASS — 28 files, 153/153 tests (Tasks 01–05 regression 144/144 + Task 06 9: backup-integrity 1, integrity 1, logging 3, offline-recovery 1, task06-e2e 2, performance 1) | Local Vitest + local D1/R2 only; API/Worker E2E with real session cookies, not real browser/Playwright; performance is local synthetic baseline only |
| Task 06 — migration fresh/upgrade validation | `10d000c3d96a169d39f33f6a4cfbcc0017814055` | `cd app && npm run task06:validate-migrations` | PASS — fresh 106 statements, 23 tables, 38 indexes, 45 triggers; 0004→0005 upgrade 14 statements preserved all synthetic rows; FK/integrity clean; constraints/triggers active | Node in-memory SQLite local only; no hosted D1 migration; no down migrations claimed |
| Task 06 — isolated backup/restore and failure cases | `10d000c3d96a169d39f33f6a4cfbcc0017814055` | `cd app && npm run task06:backup-restore-local` | PASS — backup 112 rows/6 evidence objects; restore into separate D1+R2; APIs, auth, scopes, history, evidence hash, integrity verified; corrupted/incomplete/non-empty/interrupted rejected; local backup 8–10 ms, restore+API 71–82 ms | Local in-memory synthetic data only; same-bucket archive limitation; timings are not production RPO/RTO proof |
| Task 06 — structural integrity corruption test | `10d000c3d96a169d39f33f6a4cfbcc0017814055` | `cd app && npm run task06:integrity-local` | PASS — 15 findings (12 confirmed_corruption, 1 recoverable_inconsistency, 2 warning_manual_review); required codes detected; row counts unchanged before/after scan | Local in-memory synthetic data; test injects corruption with guards disabled inside isolated DB; no automatic repair |
| Task 06 — build and docs validator | `10d000c3d96a169d39f33f6a4cfbcc0017814055` | `npm run build:check`; `python3 scripts/validate_pttpb_docs.py` | PASS — dry-run build 453.92 KiB (gzip 84.00 KiB), 30 assets; docs validator 10 required documents and all invariant checks | No deployment; no production resource creation/activation; docs validator checks invariants, not runtime behavior |
| Task 06 — browser / Playwright E2E, physical mobile device, hosted D1/R2/Cron, production backup destination, independent audit | — | — | NOT RUN | Real browser E2E not available; no production deployment or resources; Task 07 independent audit not started; see `docs/handover/TASK-06-INTEGRATION-BACKUP-RECOVERY-TESTING-HANDOVER.md` |

## Verified CI runs

| Run | Commit tested | Result | Scope | URL |
|---|---|---|---|---|
| Docs #124 | `7be6be42fc95588fea4f4943e466236a37c3de97` | PASS | Python documentation link/invariant validator; Redocly OpenAPI 3.1 lint | https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51545779771 |
| Docs #121 | `fcc1427b4d377e8682bd88aa416f8e5a3401c37b` | PASS | Python documentation link/invariant validator; Redocly OpenAPI 3.1 lint | https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51545437720 |
| POC #483 | `160d375c087632ebae064a88ff7c738c8caa2d26` | PASS; all workflow test jobs successful | DDL draft validation, local D1 compatibility, Work Packet, IndexedDB/offline outbox and Chromium offline browser smoke | https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51544983085 |
| POC #482 (prior successful run) | `05bfae6651f8e3f833c1de4cfd11033a52144af1` | PASS, 105/105 | DDL/Worker 62/62; Work Packet 6/6; IndexedDB/offline outbox 27/27; Chromium offline browser smoke 10/10 | https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51541906440 |
| Docs #116 | `73a912270bd7cde623c46d0367985f12c982b569` | PASS | Python documentation link/invariant validator; Redocly OpenAPI 3.1 lint | https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51545175272 |
| Docs #70 (prior successful run) | `b8a64b78a27a34fa879b8892e4b867f60608a09b` | PASS | Python documentation link/invariant validator; Redocly minimal OpenAPI lint | https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51542714706 |

POC #483 ran before later documentation-only commits. POC implementation/test files were not changed between the tested commit and the documented main head. The full 105/105 count is explicitly recorded for #482; #483 confirms all workflow jobs and steps succeeded but this register does not infer an identical test count without parsing its artifact. Neither run proves hosted services or production conditions.

## What the passing results establish
- Selected local DDL/Worker compatibility tests passed.
- Selected Work Packet tests passed.
- Selected IndexedDB/offline outbox tests passed.
- Selected Chromium offline browser smoke tests passed.
- Documentation validator and Redocly OpenAPI 3.1 lint passed at the exact docs run commit.

## What they do NOT establish
- Hosted Cloudflare D1 atomicity/concurrency or production workload behavior.
- Whole-system D1 read/write, Workers request/CPU, R2 storage/operations quotas with 30% reserve.
- Sustainable Rp0 long-term photo/PDF storage or five-year retention.
- Hosted R2 integrity, retry, orphan cleanup, lifecycle or recovery.
- Physical Android camera, IndexedDB durability, encryption, secure key storage, device registration/revocation or offline lease.
- Firebase Authentication production configuration, billing safety or real user lifecycle.
- Daily encrypted Google Drive backup upload and isolated restore.
- Production security, penetration testing, full end-to-end API semantics or UAT.
- Real Customer/Device/User migration source quality, mapping or dry-run correctness.

## Excluded / historical test suites
Historical Group-centric POC-01 A-E stress tests were excluded from successful POC #482. They are not the current target model and must not be cited as a passing final test. Historical branch runs, old bug-hunt reports and local experiment reports are evidence only for their exact version/setup.

## Required next validation sequence
1. Confirm company-controlled Rp0 archive capacity, access control, encryption, retention, retrieval and restore.
2. Run provider-backed D1/R2/Workers experiments with synthetic data and 30% quota reserve.
3. Validate R2 integrity/retry/orphan cleanup and realistic photo/PDF distributions.
4. Validate physical Android camera, IndexedDB, encryption/key storage, device registration and revocation.
5. Prove encrypted Google Drive backup and isolated restore; only then consider compaction.
6. Inventory actual migration sources and perform a quarantining dry run.
7. Freeze API schemas and run semantic contract tests, then UAT.
8. Re-audit readiness and obtain explicit owner approval before implementation/deployment.

**Current technical verdict: HOLD.**
