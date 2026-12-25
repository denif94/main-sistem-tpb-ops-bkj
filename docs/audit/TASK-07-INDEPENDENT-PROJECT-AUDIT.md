# Task 07 — Independent Project-Wide Audit

**Repository:** `https://github.com/denif94/main-sistem-tpb-ops-bkj`
**Audited branch:** `main`
**Audited commit:** `b15adf7b47710b52ff12ad4e9446008be9f54a3f`
**Audit date:** 2026-12-25
**Auditor:** Freebuff (independent review; no prior Task 01–06 implementation work was changed)
**Audit status:** Independent, evidence-based review complete. No application source, schema, migration, business rule, or test was modified. No deployment or production resource was created.

---

## 1. Executive summary

The PT TPB Operations Management System implements a substantial and largely coherent local application for Customer and Work Location Master Data, Ticketing Core and lifecycle, Mobilization Batch, Authentication/Users/Location Scopes, Evidence and Offline Synchronization, and local integration/backup/recovery. The code uses server-side authorization, optimistic version checks, D1 `batch()` transactions, append-oriented history, idempotent command receipts, private R2 object reads, hash verification, and a test suite of 28 files and 153 passing tests.

The application is **not ready for production deployment**. The independent audit found **no Critical defects**, but found **5 High**, **10 Medium**, **9 Low**, and **3 Informational** findings. Several are unresolved owner-locked or Must requirements that are not implemented in the deployable system:

- The automatic 00:00 WITA day-boundary job exists as code and a Worker `scheduled` export, but **no Cron Trigger is configured**. Deployed as-is, unfinished claimed/started Tickets do not automatically become PENDING.
- The owner-locked backup requirement (daily encrypted Google Drive backup) is **not implemented**. The current backup is a manual, unencrypted, same-R2-bucket full copy. Each backup duplicates every evidence object, and restore is only supported into an empty database using a small synthetic test.
- Offline device registration, device revocation, the 24-hour offline authorization lease, and at-rest encryption of offline evidence are **not implemented**.
- PBKDF2-SHA256 at 100,000 iterations for login/activation is a **High cost/availability risk** under the Cloudflare Workers Free limit of 10 ms CPU per invocation; this was not tested on a hosted Worker.
- Several PRD/Functional Requirement Must items are **not implemented or only partly implemented**: GPS/Dashcam Device Master and derived counts, recurring Report Ticket generation, Supervisor dispatch / Superuser force release, explicit work-hour enforcement, and batch PIC validation against the user directory.

The single required verdict is:

> **A. NOT READY**

---

## 2. Repository and commit verification

Verification performed from the local workspace before creating these audit documents:

| Check | Verified result |
|---|---|
| Repository remote | `origin` = `https://github.com/denif94/main-sistem-tpb-ops-bkj.git` |
| Active source-of-truth branch | `main` (remote `refs/heads/main` = `b15adf7b47710b52ff12ad4e9446008be9f54a3f`) |
| Checked-out working branch | `freebuff/15219b5f053a735ba1598039` |
| Head commit at audit start | `b15adf7b47710b52ff12ad4e9446008be9f54a3f` |
| Local `main` | `b15adf7b47710b52ff12ad4e9446008be9f54a3f` |
| Working tree | Clean before audit documents were created |
| Tags | None present at audit start |
| Task handover documents | Task 01–06 handover files present under `docs/handover/` |
| Task 06 commits | Implementation commit `10d000c` (full SHA recorded in the Task 06 handover as `10d000c3d96a169d39f33f6a4cfbcc0017814055`) and documentation commit `b15adf7` are in `main` history |
| Application files | `app/src/**`, `app/migrations/**`, `app/public/**`, `app/test/**`, `app/scripts/**`, `app/wrangler.jsonc`, `app/package.json` present |
| Test infrastructure | Vitest 4.1.0 with `@cloudflare/vitest-plugin`, `fake-indexeddb`, Wrangler 4.176.0; 28 test files |

The reviewed implementation belongs to the required repository. No other repository, the historical `Arsip` branch, or production resources were used.

### 2.1 Handover claim verification

Handover claims were compared with source, migrations, tests, and actual command execution. They were not accepted as proof.

| Handover | Implemented and verified | Implemented but not sufficiently verified | Partially implemented / documented only |
|---|---|---|---|
| Task 01 — Customer Master & Work Location | Customer Name/Code, immutable Code, PIC1/PIC2 rules, multiple locations, Location Code unique per Customer, no Customer reassignment, no hard deletion, Superuser-only writes, DB constraints and triggers, tests passing | Live browser E2E not run | **GPS/Dashcam counts not implemented** (explicitly documented as out of scope; no Device Master tables) |
| Task 02 — Ticketing Core & Lifecycle | Six ticket types, Operational/Report field rules, automatic numbering, atomic claim, first-claim ownership, lifecycle transitions, controlled pending/revision reasons, verification separation, cancellation, queue filter/paging/scope, WITA date logic, idempotent boundary job logic and tests | Hosted scheduled trigger not configured; automatic boundary process not observed in a deployed Worker | Queue ordering matches canonical PRD (REVISION, oldest, Ticket ID) but no "newest" ordering; **recurring Report generation, dispatch, force release, and verifier reassignment not implemented**; work-hour restriction not implemented |
| Task 03 — Mobilization Batch | Creation, optional membership, suggestions, eligibility, duplicate prevention, membership/claim separation, lifecycle guards, photo-reference requirements, access scope, tests passing | Browser E2E not run | PIC is an arbitrary free-text user ID, not validated against users/roles/active/scope; batch photos remain interim strings, not R2 attachments |
| Task 04 — Authentication, Users & Location Scopes | PBKDF2 credential storage, opaque hashed sessions, absolute/idle expiry, logout/deactivation/password-change revocation, inactive rejection, multiple Superusers, last-Superuser guard, activation codes, role/scope enforcement, IDOR tests, production dev-adapter rejection | Hosted authentication and Workers Free CPU behavior not tested | One-active-device policy and device binding not implemented; no explicit Origin/CSRF middleware; general API rate limiting absent |
| Task 05 — Evidence & Offline Sync | Six stages, media limits, private R2 upload/read-back verification, scoped downloads, append-only stage history, three separate states, stable operation IDs, idempotency, retry/backoff, conflict preservation, IndexedDB tests, sync engine tests | Real browser, physical camera, and IndexedDB durability testing not run; hosted R2 not tested | Offline data unencrypted, no device revocation, no 24-hour offline lease; batch photos not migrated; no hosted lifecycle/retention |
| Task 06 — Integration, Backup & Recovery | Local cross-module tests, fresh/upgrade migration validation, local backup/verify/restore, local integrity scanner, deployment-readiness document, build dry-run, documentation validator | Hosted D1/R2/restore not tested; performance is local synthetic only | Backup is manual, unencrypted, same-bucket, not scheduled, no retention, not Google Drive; restore only into an empty target; no production runbook proof |

---

## 3. Audit methodology

1. Verified repository identity, branch, HEAD, remote `main`, working tree, tags, and Task 01–06 handover presence.
2. Read application source, all five migrations, `wrangler.jsonc`, `package.json`, routes, repositories, auth code, libs, jobs, frontend sync/evidence code, tests, and operational documents.
3. Built a 106-row requirements traceability matrix from the audit request and the canonical FR catalogue, PRD v2.0, Final Decisions v1.0, and handovers.
4. Executed the available local checks without changing source or tests:

| Check | Command | Result observed |
|---|---|---|
| Automated tests | `cd app && npx vitest run` | **PASS** — 28 test files, 153/153 tests passed, 0 failed, 0 skipped |
| Migration validation | `node scripts/validate-migrations-local.mjs` | **PASS** — fresh install 106 statements, 23 tables, 38 indexes, 45 triggers; 0004→0005 upgrade 14 statements with data preserved |
| Local backup/restore | `node scripts/backup-restore-local.mjs` | **PASS** — 112 rows, 6 objects / 372 bytes; backup 7 ms, restore+API 73 ms, lag 0 ms; all failure cases true; integrity 0 findings |
| Local integrity scanner | `node scripts/integrity-check-local.mjs` | **PASS** — 15 synthetic findings: 12 confirmed corruption, 1 recoverable, 2 warning; required codes detected; row counts unchanged; no auto repair |
| Build dry-run | `cd app && npm run build:check` | **PASS** — 30 assets, Worker bundle 453.92 KiB / gzip 84.00 KiB; bindings DB/ATTACHMENTS/ASSETS; `ENVIRONMENT=production`; `ALLOW_DEV_AUTH_ADAPTER=false`; no deploy |
| Documentation validator | `python3 scripts/validate_pttpb_docs.py` | **PASS** before adding audit docs (10 required documents and invariant checks); re-run after adding audit docs is recorded in the final delivery report |

5. Cross-checked Cloudflare published limits for Workers, D1, R2, Cron Triggers, and Observability to assess Rp0 cost risk.
6. No destructive testing, no external system access, no production resource creation, and no data repair were performed.

**Limitations:** no hosted Cloudflare account/D1/R2/Worker was used; no real browser or physical Android device test was run; no load test at realistic five-year volume was possible; no Playwright suite exists in the project.

---

## 4. Requirements traceability matrix

Result categories: **PASS**, **PARTIAL**, **FAIL**, **NOT TESTED**, **NOT IMPLEMENTED**. Severity shows the severity of the listed gap (— when no gap).

Totals: **106 requirements evaluated — PASS 85, PARTIAL 9, FAIL 0, NOT IMPLEMENTED 10, NOT TESTED 2.**

### 4.1 Task 01 — Customer Master & Work Location

| ID | Requirement | Source | Implementation / evidence | Test evidence | Result | Gap / finding | Severity |
|---|---|---|---|---|---|---|---|
| T01-01 | Customer Name required | Audit Task 01; FR-MD-001 | `migrations/0001` `customers.customer_name NOT NULL` + trim check; `lib/validation.js` | `customer.test.js`; schema checks | PASS | — | — |
| T01-02 | Customer Code required and unique | FR-MD-001 | `customer_code TEXT NOT NULL COLLATE NOCASE UNIQUE`; validation; error mapping | `customer.test.js` | PASS | — | — |
| T01-03 | Customer Code immutable after creation | FR-MD-001 | Trigger `trg_customers_immutable_code` blocks any update of `customer_code`; `validateCustomerUpdatePayload` blocks change | `customer.test.js`; `validate-migrations-local.mjs` | PASS | — | — |
| T01-04 | PIC1 Name and Phone required | FR-MD-002 | CHECK constraints and validation for both fields | `customer.test.js` | PASS | — | — |
| T01-05 | PIC2 optional, pair validated when entered | FR-MD-002 | Validation requires both PIC2 name and phone if either is supplied; DB checks | `customer.test.js` | PASS | — | — |
| T01-06 | Multiple Work Locations per Customer | FR-MD-001 | `work_locations.customer_id` FK, one-to-many; UI and API list | `customer.test.js`, `work-location.test.js` | PASS | — | — |
| T01-07 | Work Location Name and Code required | Audit Task 01 | NOT NULL + trim CHECKs in `0001`; validation | `work-location.test.js` | PASS | — | — |
| T01-08 | Work Location belongs to exactly one Customer | Audit Task 01 | `customer_id TEXT NOT NULL REFERENCES customers`; one scalar FK | `work-location.test.js` | PASS | — | — |
| T01-09 | Location Code unique within its Customer | Audit Task 01 | Unique index on `(customer_id, location_code)` | `work-location.test.js` | PASS | — | — |
| T01-10 | Location cannot be reassigned to another Customer | Audit Task 01 | Trigger `trg_work_locations_immutable_customer`; validation rejects change | `work-location.test.js` | PASS | — | — |
| T01-11 | GPS/Dashcam counts derived from validated device records | FR-MD-003 | No device tables; Customer detail shows a note that counts belong to a future Device Master | No device test exists | NOT IMPLEMENTED | **M-01** | MEDIUM |
| T01-12 | Historical records preserved (inactive, not deleted) | FR-MD-001; decisions §5 | `status` field; DB triggers block DELETE | `customer.test.js`, `work-location.test.js` | PASS | — | — |
| T01-13 | No unauthorized hard deletion | Audit Task 01 | DB delete-blocking triggers; API has no DELETE route for customers/locations | `customer.test.js`, `work-location.test.js` | PASS | — | — |
| T01-14 | Backend authorization for management | Audit Task 01 | Customer/Location write routes require `SUPERUSER`; IDs validated server-side | `customer.test.js`, `work-location.test.js`, `scopes.test.js` | PASS | — | — |
| T01-15 | Database constraints enforce core rules | Audit Task 01 | NOT NULL, UNIQUE, CHECK, FKs, triggers in `0001` | `validate-migrations-local.mjs`; tests | PASS | — | — |

### 4.2 Task 02 — Ticketing Core & Lifecycle

| ID | Requirement | Source | Implementation / evidence | Test evidence | Result | Gap / finding | Severity |
|---|---|---|---|---|---|---|---|
| T02-01 | Six ticket types supported | FR-TKT-001 | `lib/ticket-constants.js` `ALL_TICKET_TYPES`; validation and schema checks | `ticket-creation.test.js` | PASS | — | — |
| T02-02 | Operational Ticket requires Customer, Work Location, free-text Vehicle ID | FR-TKT-002 | `lib/ticket-validation.js` requires all three; schema constraints | `ticket-creation.test.js` | PASS | — | — |
| T02-03 | Work Location must belong to selected Customer | Audit Task 02 | Repository checks location-customer relationship; missing/mismatch rejected | `ticket-creation.test.js` | PASS | — | — |
| T02-04 | No Vehicle Master validation | FR-MD-004 | No vehicle master table or API; Vehicle ID stored as text | Schema review; `ticket-creation.test.js` | PASS | — | — |
| T02-05 | Report Ticket requires Customer only; no Vehicle ID/Work Location | FR-TKT-003 | REPORT payload rejects extra fields; work location and vehicle forced null | `ticket-creation.test.js`, `scopes.test.js` | PASS | — | — |
| T02-06 | Automatic ticket numbering, online only | FR-TKT-004 | Server transaction allocates `TPB-TKT-YYYY-NNNNNN` from `reference_sequences` | `ticket-numbering` tests (concurrent 10 unique) | PASS | — | — |
| T02-07 | Atomic ticket claiming; first eligible user owns execution | FR-LIFE-001/002/003 | Conditional claim/start updates with unique active claim/execution indexes; owner checks | `ticket-lifecycle.test.js`, concurrency tests | PASS | — | — |
| T02-08 | Online-only create/claim; offline restrictions | FR-OFF-001/003 | Sync endpoint rejects create/claim/start/release/verify/cancel with `OFFLINE_OPERATION_FORBIDDEN`; UI restricts offline actions | `sync-offline.test.js`, `sync-engine.test.js` | PASS | — | — |
| T02-09 | Ticket lifecycle transitions valid and guarded | FR-LIFE-001..010 | State transition checks, optimistic versions, command receipts, allowed-actions computed server-side | `ticket-lifecycle.test.js`, `ticket-command.test.js` | PASS | — | — |
| T02-10 | Controlled Pending reasons | PRD §7.4 | 13-value `PENDING_REASONS`; system reason excluded from user input | `ticket-lifecycle.test.js` | PASS | — | — |
| T02-11 | Resume from PENDING/REVISION needs new Claim and Start | FR-LIFE-005 | Lifecycle requires new claim/start; tests cover resumption | `ticket-lifecycle.test.js`, `sync-offline.test.js` | PASS | — | — |
| T02-12 | Mandatory independent Supervisor verification | FR-AUTH-006; FR-LIFE-008 | Only selected active Supervisor can approve/return; self-verification and executor verification blocked | `ticket-lifecycle.test.js`, `scopes.test.js` | PASS | — | — |
| T02-13 | Automatic validation before verification | PRD §7.5; Task 05 | Completion requires six completed stages with verified evidence; Report requires final PDF | `evidence.test.js`, `ticket-helpers.js` | PASS | — | — |
| T02-14 | Revision queue and controlled return reasons | PRD §7.5 | Return sets REVISION with one of four controlled reasons; queue includes REVISION first | `ticket-lifecycle.test.js`, `ticket-queue.test.js` | PASS | — | — |
| T02-15 | Cancellation history and closed-ticket handling | FR-TKT-009/010 | Superuser-only cancel with reason; CANCELLED stays in history; CLOSED read-only; events append-only | `ticket-lifecycle.test.js`, `ticket-queue.test.js` | PASS | — | — |
| T02-16 | Queue ordering: revision, oldest, newest | Audit Task 02 | Implemented order is REVISION first, then oldest `created_at`, then Ticket ID; canonical PRD/FR-TKT-007 forbid user-selected sort and do not define "newest" | `ticket-queue.test.js` | PARTIAL | **L-07** — "newest" ordering is not implemented; canonical specification resolves against it | LOW |
| T02-17 | Pagination and filters | FR-TKT-006 | Optional Customer filter only; page size 10; stable keyset cursor; scope enforced | `ticket-queue.test.js`, `scopes.test.js` | PASS | — | — |
| T02-18 | Global and assigned-location access | FR-TKT-008 | Superuser global; other roles limited to active effective scopes; Report Tickets scoped by Customer | `scopes.test.js` | PASS | — | — |
| T02-19 | Lifecycle event integrity | Audit Task 02 | Append-only `ticket_events`, audit rows, receipts in same batch as state change | `ticket-lifecycle.test.js`, schema triggers | PASS | — | — |
| T02-20 | No unauthorized execution, race, duplicate submit, invalid transition | Audit Task 02 | Owner/role/scope checks; expected-version checks; idempotent receipts; conditional updates | `ticket-command.test.js`, `ticket-lifecycle.test.js`, `batch-membership.test.js` | PASS | — | — |
| T02-21 | WITA timezone, 00:00 boundaries, UTC storage consistency | PRD §7.4; FR-LIFE-006 | `lib/wita.js` uses `Asia/Makassar`; tests cover day, month-end, year boundary and post-midnight sync | `ticket-time.test.js`, `sync-offline.test.js` | PASS | — | — |
| T02-22 | Work hours 06:00–18:00; 18:00–00:00 reserved | PRD §7.4 | No work-hour check exists in commands or UI; PRD states the policy but defines no rejection behavior | Source search; no test | NOT IMPLEMENTED | **M-04** | MEDIUM |
| T02-23 | Automatic PENDING at 00:00 WITA, server-side, idempotent, audited | FR-LIFE-006/007 | `src/jobs/wita-boundary.js` + `src/index.js` `scheduled()` exist; tests pass by direct invocation; **no `triggers`/cron in `wrangler.jsonc`** | `ticket-time.test.js` (direct invocation only) | PARTIAL | **H-01** — automatic behavior is not active in the deployable configuration | HIGH |
| T02-24 | Daily/weekly/monthly recurring Report Ticket generation | FR-RPT-001..005 | No recurring schedule, period generator, or report template implementation; Report Ticket can only be created manually | No test exists | NOT IMPLEMENTED | **M-02** | MEDIUM |
| T02-25 | Supervisor dispatch to named Technician; Superuser force release; verifier reassignment | FR-AUTH-005; PRD §7.3; decisions §6 | No dispatch, force-release, or verifier-reassignment endpoint or repository function found | No test exists | NOT IMPLEMENTED | **M-03** | MEDIUM |
| T02-26 | Ticket hard delete forbidden through UI/API | FR-TKT-010 | Delete triggers; no ticket DELETE route | Schema; `ticket-lifecycle.test.js` | PASS | — | — |

### 4.3 Task 03 — Mobilization Batch

| ID | Requirement | Source | Implementation / evidence | Test evidence | Result | Gap / finding | Severity |
|---|---|---|---|---|---|---|---|
| T03-01 | Batch creation | PRD §8; FR-BAT-001 | `createBatch` in `batch-repository.js`; reference `TPB-BAT-YYYY-NNNNNN`; Customer + exact Location required | `batch-creation.test.js` | PASS | — | — |
| T03-02 | Batching optional; Ticket can exist without Batch | FR-BAT-003 | Membership is separate table; ticket creation does not require Batch | `batch-creation.test.js`, `batch-membership.test.js` | PASS | — | — |
| T03-03 | Customer/location-based ticket suggestions | FR-BAT-004 | `getBatchSuggestions` filters same Customer + exact Location + eligible status; read-only, no auto-claim | `batch-membership.test.js` | PASS | — | — |
| T03-04 | Add Tickets to existing OPEN/IN_PROGRESS Batch | FR-BAT-005 | Attach allowed only while OPEN or IN_PROGRESS; blocked after RETURNING | `batch-membership.test.js` | PASS | — | — |
| T03-05 | Multiple Tickets per Batch | Audit Task 03 | `mobilization_ticket_memberships` multiple active rows | `batch-membership.test.js` | PASS | — | — |
| T03-06 | Duplicate membership prevention | Audit Task 03 | Unique/partial index and validation; concurrent attach test | `batch-membership.test.js` | PASS | — | — |
| T03-07 | Ticket eligibility validation | Audit Task 03 | Same Customer/Location, actionable status, no REPORT Ticket, no other active Batch membership | `batch-membership.test.js` | PASS | — | — |
| T03-08 | Batch history | Audit Task 03 | `mobilization_events`, membership history rows with end type/time | `batch-lifecycle.test.js`, `batch-membership.test.js` | PASS | — | — |
| T03-09 | Batch lifecycle rules | FR-BAT-001..008 | OPEN→IN_PROGRESS→RETURNING→CLOSED, cancel by Superuser; photos required; close guard for active execution/claimed-unstarted; close/cancel does not change Ticket status | `batch-lifecycle.test.js` | PASS | — | — |
| T03-10 | Batch access authorization | Audit Task 03 | Role/PIC checks plus exact Location scope on list/detail/suggestions/create/commands | `batch-security.test.js`, `scopes.test.js` | PASS | — | — |
| T03-11 | Claim and Batch membership are separate operations | PRD §8 | Separate tables and commands; suggestion/attach never claims; tests cover attach without claim | `batch-membership.test.js` | PASS | — | — |
| T03-12 | Membership does not change execution ownership or bypass Ticket auth | Audit Task 03 | Ticket claim/start checks actor as claim owner; Batch PIC membership grants no Ticket rights | `batch-membership.test.js`, `batch-security.test.js` | PASS | — | — |
| T03-13 | Multiple technicians can execute different Tickets in one Batch | Audit Task 03 | Batch membership is independent of claim/execution; focused tests confirm independent Ticket execution | `batch-membership.test.js` | PASS | — | — |
| T03-14 | PIC validated as valid active user with eligible role and scope | FR-BAT-002; decisions §6 | `createBatch`/`reassignBatchPic` accept any string PIC user ID; no lookup in `users` or scope/role check | `batch-security.test.js` (does not assert directory validation) | PARTIAL | **M-05** | MEDIUM |
| T03-15 | Batch outbound/return photos stored and validated | FR-BAT-006 | `departure_photo_ref`/`return_photo_ref` are non-empty interim strings; no R2 object, type, size, or content validation | `batch-lifecycle.test.js` (string references only) | PARTIAL | **M-10** | MEDIUM |

### 4.4 Task 04 — Authentication, Users & Location Scopes

| ID | Requirement | Source | Implementation / evidence | Test evidence | Result | Gap / finding | Severity |
|---|---|---|---|---|---|---|---|
| T04-01 | Login and logout | Audit Task 04 | `src/routes/auth.js`, `user-repository.js`; login sets cookie; logout revokes session | `auth.test.js` | PASS | — | — |
| T04-02 | Credential handling | Audit Task 04 | PBKDF2-HMAC-SHA256 100,000 iterations, random salt, constant-time compare; no plaintext storage/logging | `auth.test.js` | PASS | Hosted Free-plan CPU risk is **H-04** | — |
| T04-03 | Session creation and expiration | Audit Task 04 | Opaque 32-byte token, SHA-256 hash stored; 8-hour absolute, 30-minute idle expiry | `auth.test.js` | PASS | — | — |
| T04-04 | Session invalidation | Audit Task 04 | Logout, password change (other sessions), deactivation/suspension revoke sessions | `auth.test.js`, `users.test.js` | PASS | — | — |
| T04-05 | Inactive account rejection | Audit Task 04 | Login rejects non-ACTIVE user with `ACCOUNT_INACTIVE` | `auth.test.js` | PASS | — | — |
| T04-06 | User management | Audit Task 04 | Superuser-only list/create/edit/status/scope/activation-code endpoints | `users.test.js`, `scopes.test.js` | PASS | — | — |
| T04-07 | Multiple Superuser accounts | PRD §12; decisions §6 | No single-Superuser limit; tested multiple accounts; last-active-Superuser guard | `users.test.js` | PASS | — | — |
| T04-08 | Role assignments | FR-AUTH-001/004/005/008 | Exactly four canonical roles; role matrix enforced; self role/status change blocked | `users.test.js`, `scopes.test.js` | PASS | — | — |
| T04-09 | Work Location assignments | FR-AUTH-002; decisions §6 | Effective-dated `user_location_scopes`; grant/revoke history preserved | `users.test.js`, `scopes.test.js` | PASS | — | — |
| T04-10 | Backend authorization on all endpoints | FR-AUTH-002 | Route/repository checks for role, active account, scope, and entity relationship; frontend capabilities are display only | `scopes.test.js`, `batch-security.test.js`, `evidence.test.js` | PASS | — | — |
| T04-11 | Cross-location restrictions | Audit Task 04 | Out-of-scope Customer/Location/Ticket/Batch return 404; scope re-evaluated per request | `scopes.test.js` | PASS | — | — |
| T04-12 | IDOR protection | Audit Task 04 | Direct ID requests re-check ownership/scope; cross-scope IDs hidden | `scopes.test.js`, `evidence.test.js` | PASS | — | — |
| T04-13 | Development auth isolation and production safety | Audit Task 04 | `ALLOW_DEV_AUTH_ADAPTER=false`, `ENVIRONMENT=production`; production rejects dev adapter; dev mode explicit | `auth.test.js`, `scopes.test.js` | PASS | — | — |
| T04-14 | One active registered device per user; online Superuser revocation | FR-AUTH-010; decisions §7 | No device registration, binding, or revocation implementation; sessions are bearer cookies/tokens | No test exists | NOT IMPLEMENTED | **H-05** | HIGH |
| T04-15 | Activation code single-use, 24-hour, user-set password | FR-AUTH-009 | Random code, SHA-256 hash storage, 24h expiry, one-time use, password policy; concurrent race found in **M-06** | `auth.test.js` | PASS | Race defect **M-06**; hosted CPU risk **H-04** | — |
| T04-16 | CSRF protection where applicable | Audit §7 | `SameSite=Strict` cookie and JSON APIs; no explicit Origin check or CSRF token middleware | `auth.test.js` checks cookie attributes | PARTIAL | **L-01** | LOW |

### 4.5 Task 05 — Evidence & Offline Synchronization

| ID | Requirement | Source | Implementation / evidence | Test evidence | Result | Gap / finding | Severity |
|---|---|---|---|---|---|---|---|
| T05-01 | Evidence requirements by Ticket type and stage | FR-EVD-001..004 | Six stage definitions, type guidance, checklist/outcome codes, report final PDF rule, identity old/new evidence | `evidence.test.js` | PASS | — | — |
| T05-02 | Image format/size and PDF validation | FR-EVD-006 | JPEG only for operational stages, ≤1 MB, ≤960×960; PDF ≤5 MB; per-Ticket 20 photos/5 PDFs; structural checks | `evidence.test.js` | PASS | — | — |
| T05-03 | Secure upload | FR-EVD-007 | Scoped upload intent/token (15 min TTL), size+SHA-256+format validation, R2 put + read-back, confirm marks VERIFIED | `evidence.test.js` | PASS | — | — |
| T05-04 | Private storage and evidence access restrictions | Audit Task 05 | R2 binding private; server object keys; no public URLs; scope-checked metadata/content; 405 on delete | `evidence.test.js` | PASS | — | — |
| T05-05 | Local persistence | Audit Task 05 | IndexedDB stores operations/evidence/ticket snapshots in one transaction; owner isolation | `offline-storage.test.js` (fake-indexeddb) | PASS | Browser not tested; see T05-18 | — |
| T05-06 | Synchronization queue | Audit Task 05 | `sync-engine.js` selects due operations, preserves per-Ticket order, max 10 commands per request | `sync-engine.test.js`, `sync-offline.test.js` | PASS | — | — |
| T05-07 | Stable operation identifiers | PRD §10 | UUID `commandId` and `clientAttachmentId` created before queueing and reused on retries | `sync-engine.test.js`, `evidence.test.js` | PASS | — | — |
| T05-08 | Idempotency and lost-ack replay | PRD §10; FR-OFF-004 | Command receipts + payload hash; upload intent replay/idempotency; content hash conflict detection | `sync-offline.test.js`, `sync-engine.test.js` | PASS | — | — |
| T05-09 | Retry logic | Audit Task 05 | Retryable network failures use exponential backoff capped at 5 minutes; permanent errors not auto-retried | `sync-engine.test.js` | PASS | — | — |
| T05-10 | Conflict resolution preserves local evidence | FR-OFF-004 | Stale version/invalid state becomes `CONFLICT`/`REQUIRES_REVIEW` with canonical state; no silent overwrite | `sync-engine.test.js`, `sync-offline.test.js` | PASS | — | — |
| T05-11 | Authorization during synchronization | FR-OFF-001/003 | Session auth, role/scope/owner checks, offline allowlist of three commands | `sync-offline.test.js`, `evidence.test.js` | PASS | — | — |
| T05-12 | Evidence history, append-only and available after closure | FR-EVD-008 | Triggers block update/delete of attachments/stages; post-closure access tested | `evidence.test.js`, migration triggers | PASS | — | — |
| T05-13 | Interrupted upload recovery | Audit Task 05 | Intent/content replay; verified evidence not re-uploaded; confirm idempotent | `sync-engine.test.js` | PASS | — | — |
| T05-14 | Interrupted synchronization recovery | Audit Task 05 | `SYNCING` left after crash is recovered as retryable with same operation ID; queue persists | `sync-engine.test.js`, `offline-storage.test.js` | PASS | — | — |
| T05-15 | Three separate conditions reported correctly | Audit Task 05 | Local only vs uploaded/verified vs command accepted tracked separately; `SYNCED` only on `ACCEPTED` | `sync-engine.test.js`, `offline-storage.test.js` | PASS | — | — |
| T05-16 | Offline evidence protected at rest by device-bound encryption | Decisions §7; FR-OFF-002 context | IndexedDB stores evidence Blobs unencrypted; handover confirms limitation | No test exists | NOT IMPLEMENTED | **H-05** | HIGH |
| T05-17 | 24-hour offline authorization lease | FR-OFF-002; decisions §7 | No lease/expiry enforcement on offline queue operations; synced when connectivity returns | No test exists | NOT IMPLEMENTED | **H-05** | HIGH |
| T05-18 | Real browser/device operation, camera capture, durability | Audit §9; decisions §10 | No Playwright/browser E2E or physical Android test was run; only fake-indexeddb and Vitest DOM tests exist | Test inventory and handover | NOT TESTED | Verification gap (see §11) | — |

### 4.6 Task 06 — Integration, Backup & Recovery

| ID | Requirement | Source | Implementation / evidence | Test evidence | Result | Gap / finding | Severity |
|---|---|---|---|---|---|---|---|
| T06-01 | Cross-module integration | Audit Task 06 | Module routes, shared auth/scope helpers, repositories and event/audit writes integrated | Full Vitest suite (153 tests), Task 06 integration tests | PASS | — | — |
| T06-02 | Fresh database installation reliability | Audit Task 06 | All five migrations apply cleanly to fresh local D1 | `validate-migrations-local.mjs` PASS (106 statements, 23 tables, 38 indexes, 45 triggers) | PASS | — | — |
| T06-03 | Existing database upgrade | Audit Task 06 | 0004→0005 upgrade preserved synthetic Customer and Ticket rows | `validate-migrations-local.mjs` PASS | PASS | Only the latest step is validated; older upgrade paths not separately tested | — |
| T06-04 | Database backup creation | Audit Task 06 | `createBackup` snapshots all tables in one D1 batch transaction, hashes database JSON, writes read-back-verified artifact | `backup-integrity.test.js`, `task06-e2e.test.js`, local script PASS (112 rows) | PASS | Local only; scale risk is **H-03** | — |
| T06-05 | R2 evidence backup | Audit Task 06 | Copies every R2 object under `evidence/` to `backups/<id>/objects/` with read-back hash in same bucket | `task06-e2e.test.js` (6 objects, 372 bytes) | PARTIAL | **H-02** same bucket/no offsite; **H-03** duplicate copies | HIGH |
| T06-06 | Backup integrity validation | Audit Task 06 | Verifies manifest checksum, DB artifact hash/row counts/schema fingerprint, archive object hashes/sizes | `backup-integrity.test.js`, local script PASS | PARTIAL | **M-07** — does not cross-check DB attachment rows against evidence object inventory; ignores extra objects | MEDIUM |
| T06-07 | Backup access control and confidentiality | Audit §6, §7 | Backup API routes Superuser-only; R2 bucket private; archive unencrypted at application layer; same bucket as evidence | `backup-integrity.test.js`; source | PARTIAL | **H-02** — no application encryption; no separate backup account/bucket; owner required encrypted backup | HIGH |
| T06-08 | Automated backup scheduling and retention | FR-BKP-002; Audit Task 06 | No backup scheduler/cron, no retention or rotation policy; backups only created by manual Superuser API/local script | Source/config review | NOT IMPLEMENTED | **H-02** | HIGH |
| T06-09 | Actual restore test in an isolated environment | Audit Task 06 | Local script restores into fresh local D1/R2 emulator; verifies counts, API access, integrity; failure cases asserted | `backup-restore-local.mjs` PASS; `task06-e2e.test.js`, `backup-integrity.test.js` | PASS | Local isolated only; not hosted or production-like scale | — |
| T06-10 | Referential integrity after restoration | Audit Task 06 | Restore drops/recreates triggers in transaction, foreign-key check, row counts; integrity scan 0 findings after local restore | `backup-restore-local.mjs`, `integrity.test.js` | PASS | Local 112-row synthetic dataset only | — |
| T06-11 | Data-integrity checks | Audit Task 06 | Read-only `integrity-repository.js` with four classifications and multiple checks; API Superuser-only; no auto repair | `integrity.test.js`, local script PASS (15 synthetic findings) | PASS | Coverage limits in **L-05** | — |
| T06-12 | Diagnostic logging and error monitoring | Audit §11 | Structured JSON logs without secrets; audit events; observability logs/traces enabled; no alerting/error-monitoring integration | `logging.test.js`; source review | PARTIAL | **L-03/L-04** security logging gaps; no alerting; see I-01 | MEDIUM/LOW |
| T06-13 | Deployment readiness documentation | Audit Task 06 | `docs/operations/DEPLOYMENT-READINESS-TASK-06.md` present with HOLD verdict, checklist, limitations | Document read | PASS | Does not compensate for missing schedulers/config | — |
| T06-14 | Daily encrypted Google Drive backup | FR-BKP-002; decisions §9 | No Google Drive integration, encryption layer, or scheduled trigger exists; Task 06 chose local R2 archive only | Source/config review | NOT IMPLEMENTED | **H-02** | HIGH |
| T06-15 | Hosted/production-like restore drill and measured RPO/RTO | Decisions §9; Audit Task 06 | Only local emulator restore of 112 rows / 6 objects was measured; no hosted D1/R2 restore or scale drill | Local script result only | NOT TESTED | **H-03** / verification gap | — |
| T06-16 | Five-year evidence/audit retention and archive capacity | Decisions §4/§9 | No archive capacity, retention, or lifecycle implementation; handover says retention decision open | Source/config review | NOT IMPLEMENTED | **H-02/H-03** cost/storage risk | HIGH |

---

## 5. Module-by-module results

### 5.1 Task 01 — Customer Master & Work Location

Core requirements are implemented with strong database enforcement: required fields, Customer Code uniqueness and immutability, PIC pair rules, Location Code uniqueness per Customer, and Customer immutability on Work Locations are enforced by schema constraints/triggers and repository validation. Writes are Superuser-only; reads are filtered by effective location scope. No hard-delete route exists. Tests and fresh migration validation pass.

Gap: GPS/Dashcam Device Master does not exist, so derived Active GPS/Dashcam counts are not implemented (**M-01**). The Customer detail screen shows an explanatory note only. This is consistent with the Task 01 handover's scope note, but it leaves the broader FR-MD device requirements and the requested derived-count verification incomplete.

### 5.2 Task 02 — Ticketing Core & Lifecycle

The Ticket module is the strongest part of the implementation. All six types exist; operational and report fields are validated strictly; official references are allocated server-side; claim/start/execute/verify/cancel permissions and state transitions are checked server-side; optimistic version checks and idempotent command receipts prevent duplicate transitions; events and audit history are append-only. Concurrency tests cover reference allocation, single-winner claiming, and batch attach races. WITA date handling and the day-boundary job logic (direct invocation) are tested across day, month-end, and year boundaries.

Gaps:
- No Cron Trigger is configured, so the 00:00 WITA automatic PENDING transition is not active in deployment (**H-01**).
- The job selects only `LIMIT 500` candidates and marks the run complete even if more remain (**M-08**).
- Queue order follows canonical FR-TKT-007 (REVISION, oldest, Ticket ID); the audit prompt's "newest" order is not implemented and is not defined by canonical docs (**L-07**).
- Work-hour restrictions 06:00–18:00 are not enforced (**M-04**).
- Recurring Report generation, dispatch to a named Technician, Superuser force release, and verifier reassignment are not implemented (**M-02**, **M-03**).

### 5.3 Task 03 — Mobilization Batch

Batch creation, optional membership, same-Customer/exact-Location suggestions, eligibility checks, duplicate prevention, membership/claim separation, lifecycle and close guards, cancellation, history, and location-scoped access are implemented and tested. Closing/cancelling a Batch does not change Ticket status. Membership never grants Ticket execution rights. Multiple Tickets and multiple technicians are supported.

Gaps: Batch PIC is not validated against the user directory, role, active status, or location scope (**M-05**). Batch outbound/return photos remain interim free-text reference strings without R2 storage or media validation (**M-10**).

### 5.4 Task 04 — Authentication, Users & Location Scopes

Authentication and authorization are consistently implemented server-side. Password hashes are salted PBKDF2-SHA256; session tokens are opaque, stored as hashes, expire absolutely and by idle time, and are revoked on logout, password change, and deactivation. Activation codes are random, hashed, single-use, and 24-hour limited. Multiple Superusers are supported with self-escalation and last-Superuser guards. All four roles and effective-dated location scopes are enforced on Tickets, Batches, attachments, Customers, and Locations; out-of-scope IDs return 404. Production mode rejects the development adapter.

Gaps: no device registration/session-device binding (**H-05**), no explicit CSRF/Origin middleware (**L-01**), login timing/activation-status enumeration (**L-04**), and a concurrent activation race that can commit a credential update and then return an error (**M-06**).

### 5.5 Task 05 — Evidence & Offline Synchronization

The evidence and sync design broadly meets the three-state model: local save, server-verified upload, and server-accepted command are separate. Upload authorization is scoped; server-controlled keys prevent URL/key tampering; JPEG/PDF structural checks, size/dimension limits, duplicate hash prevention, read-back verification, private reads, and append-only evidence/stage history are implemented. Sync operations carry stable command IDs, expected versions, allowed command types, max 10 per request, idempotent receipts, retry backoff, lost-ack recovery, conflict preservation, and interrupted-sync recovery. Local IndexedDB tests cover owner isolation, persistence, quota rollback, and corrupted/missing local files.

Gaps: offline IndexedDB evidence is unencrypted, and there is no device binding/revocation or 24-hour offline lease (**H-05**). No real browser or physical device test exists (**T05-18**). Completion stage verification checks verified evidence for the stage across the whole Ticket, not the active execution's referenced attachments, and attachments are not linked to an execution (**M-09**). Batch photos are not in the attachment model (**M-10**). Hosted R2 lifecycle/retention is absent.

### 5.6 Task 06 — System Integration, Backup & Recovery

All local scripts and integration tests pass. Migration validation proves fresh install and the 0004→0005 upgrade preserve data. The backup creates a transactional JSON snapshot of all tables, copies evidence objects with hash/size verification, writes the manifest last, and verifies checksums. The local restore test restores into a fresh D1/R2 emulator, verifies API access, row counts, integrity, and failure cases. The integrity scanner is read-only and covers many corruption classes.

Gaps are the main reason for the NOT READY verdict: the owner-mandated daily encrypted Google Drive backup is absent; the current backup is manual, unencrypted, and stored in the same R2 bucket/failure domain as evidence; each backup duplicates all evidence objects; no scheduler or retention exists; restore only accepts an empty target and was tested on 112 rows/6 objects; backup verification does not cross-check database attachment rows against the evidence inventory; post-restore validation failures cannot roll back the restored database; and the WITA scheduler trigger is not configured (**H-02**, **H-03**, **H-01**, **M-07**).

---

## 6. Architecture assessment

**Target alignment:** The application is a single Cloudflare Worker with static assets, D1 binding `DB`, and private R2 binding `ATTACHMENTS`. Cloudflare Pages is not used; static assets are served by the Worker (`assets.directory = ./public`). This is a valid modern Cloudflare pattern and not a defect; it differs from the literal "Cloudflare Pages + Workers" target and should be documented as an architecture decision (**I-02**).

**Strengths:**
- Clear frontend/backend split: vanilla ES-module SPA under `app/public` and JSON API under `app/src/routes`; frontend checks are display-only.
- Consistent access control: central auth/session resolution and shared scope helpers used across routes and repositories.
- Consistent command pattern: flat command envelope with `commandId`, `expectedVersion`, payload hash, receipts, optimistic version, and audit/event writes in the same D1 batch.
- Append-oriented history, no hard deletes for operational entities, DB constraints/triggers protect key identities.
- Input validation is strict, payloads reject unknown fields, dynamic SQL identifiers are limited/escaped, and SQL values are parameterized.
- Error envelope/error codes are consistent; out-of-scope resources use not-found semantics to reduce enumeration.
- Dependencies are minimal (runtime has no third-party framework; dev tooling pinned or narrow).

**Weaknesses and risks:**
- **Missing integration of Task 04 user directory into Task 03 PIC** (**M-05**), and evidence attachments are not tied to execution IDs (**M-09**), showing some cross-module model drift.
- **Scheduled operations:** only an exported `scheduled()` handler exists; `wrangler.jsonc` has no `triggers` block, so the most important time-based business rule is inactive (**H-01**).
- **Backup architecture:** full snapshot copy into the same R2 bucket, in-memory processing, full evidence duplication, no incremental/deduplicated design, no offsite/encrypted destination (**H-02**, **H-03**).
- **Authentication vs free-tier CPU:** PBKDF2 work is performed inside the Worker; on the Free plan this is likely to exceed 10 ms CPU and can cause Error 1102 under sustained login use (**H-04**).
- **Offline architecture:** no device identity, lease, or at-rest key management; multi-tab sync coordination is absent (idempotency reduces server duplication but does not coordinate local operations).
- **Configuration:** `wrangler.jsonc` has placeholder D1 `database_id` all zeros and local bucket/worker names; it is not a production configuration; no production secrets/env vars/alerting are defined.
- **Dead/unfinished scope items:** Device Master, recurring reports, dispatch/force release, offline security, and batch photo attachment migration remain unimplemented.
- Minor duplicates/unbounded patterns: full-table backup queries (expected for backup), list endpoints bounded, queue keyset-based; history search uses `LIKE` patterns and may not use indexes for leading wildcards; attachment/migration code has wide but readable repositories (ticket-repository ~2,000 lines). No circular dependency was found. A complete rewrite is not justified; bounded fixes are appropriate.

---

## 7. Security assessment

### 7.1 Authentication
- **Password storage:** PBKDF2-HMAC-SHA256, 100,000 iterations, per-user 16-byte salt, constant-time comparison; no plaintext.
- **Sessions:** 32-byte random opaque token, only SHA-256 hash stored; 8-hour absolute/30-minute idle expiry; `HttpOnly`, `SameSite=Strict`, `Secure` on HTTPS; logout/deactivation/password-change revocation.
- **Rate limiting:** failed login limits 5 per 15 minutes per username and per `CF-Connecting-IP`; `429` returned when locked. No API-wide rate limiting (**L-03**).
- **Enumeration:** unknown user and wrong password share `INVALID_CREDENTIALS`; an account with no credential returns `ACCOUNT_NOT_ACTIVATED` before failure counting, and timing differs because existing credentials run PBKDF2 while nonexistent users do not (**L-04**). Low severity, but worth fixing.
- **Development bypass:** `ALLOW_DEV_AUTH_ADAPTER=false` in `wrangler.jsonc`, `ENVIRONMENT=production`; production rejects dev adapter (tested). `npm run dev` explicitly overrides to development; no production bypass found.
- **Device binding:** absent (**H-05**). A stolen session cookie remains a bearer credential until expiry/revocation. No MFA/self-service reset (manual Superuser activation-code recovery, documented).

### 7.2 Authorization
- Server-side role, effective scope, entity ownership, selected-verifier, and Batch-PIC checks are consistently enforced. Manager cannot claim/execute/verify or manage Batch; Technician/Supervisor/Manager cannot manage Master Data/users; only Superuser cancels Tickets and manages backups/integrity.
- IDOR tests cover direct IDs, out-of-scope Ticket/Batch/Customer/Location/evidence; out-of-scope returns 404. Batch membership never grants Ticket rights.
- Gap: arbitrary PIC assignment (**M-05**) can store invalid/inactive/out-of-scope user IDs; scope checks still prevent cross-location access by that PIC, so this is data-integrity and governance, not a direct authorization bypass.
- Gap: real browser UI behavior is not verified, but API enforcement does not rely on the UI.

### 7.3 API security
- **Input/SQL injection:** strict payload allowlists, trimmed strings, bounded lengths, parameterized SQL; dynamic order/identifiers limited to whitelisted values; no SQL injection found in reviewed routes/repositories.
- **CSRF:** `SameSite=Strict` cookie plus JSON-only APIs reduces classic CSRF, but no Origin check or CSRF token middleware exists (**L-01**); recommended before production.
- **CORS:** no permissive CORS headers found; API is same-origin.
- **Security headers:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Cache-Control: no-store` on API responses; no CSP, HSTS, or Permissions-Policy (**L-02**). No `_headers` file for static assets.
- **Error disclosure:** out-of-scope resources return not-found; generic auth errors; structured API errors; no stack traces exposed in responses reviewed. Logs avoid secrets.
- **File upload validation:** strong server-side metadata, size, SHA-256, JPEG/PDF structure and dimension checks, read-back verification, content-type and stage/category policy, no public URLs; upload token scoped and short-lived.
- **Brute force/resource abuse:** login has rate limiting; other endpoints rely on auth + payload bounds. Backup creation and restore are expensive Superuser-only operations; no separate throttling (**L-03**).

### 7.4 Storage security
- R2 bucket is private and accessed only via Worker binding; no public URL issued; object keys are server-generated and scoped to Ticket/stage/attachment. Download is auth+scope checked; `DELETE` returns 405; DB triggers block attachment mutation/deletion.
- Object key format `evidence/{ticketId}/{stage}/{attachmentId}` is not secret, but authorization is server-side. Unauthorized object replacement is blocked by server-side key control and immutable verified rows; content re-upload is idempotent only for identical bytes and conflicts otherwise.
- **Backup confidentiality:** backups are stored unencrypted in the same private R2 bucket under `backups/`, containing database PII, password/session hashes, audit data, and full evidence copies. API access is Superuser-only and bucket is private, but this does not meet the owner "encrypted backup" requirement and increases blast radius (**H-02**).
- Offline local data is unencrypted; shared-device owner isolation exists in IndexedDB keys, but physical device compromise exposes Blobs (**H-05**).

### 7.5 Data security
- No secrets/API keys/private keys found in source or configuration; no secrets in frontend bundles.
- Logs: structured event logging reviewed; passwords/tokens/activation codes not logged.
- Unsafe environment config: `ENVIRONMENT=production` and dev adapter disabled are correct, but configuration is still local/placeholder and not deployment-complete (**§14**).
- Dependency risk: minimal dependencies (`wrangler`, `vitest`, `fake-indexeddb`, `@cloudflare/vitest-plugin` as dev dependencies; no app runtime third-party libraries). No `npm audit` was run in this audit; dependency vulnerability scan remains open.
- No destructive penetration tests or external-system tests were performed.

### 7.6 Security findings summary
No Critical authentication/authorization bypass, SQL injection, secret exposure, public evidence URL, or privilege escalation was found. The main security gaps are offline device/lease/encryption requirements, encrypted/offsite backup, PBKDF2 on Workers Free CPU, CSRF/Origin hardening, security headers, and low-level login enumeration/rate-limit points.

---

## 8. Database and data-integrity assessment

- **Migrations:** five migrations (`0001`–`0005`) apply cleanly to fresh local D1: 106 statements, 23 tables, 38 indexes, 45 triggers. Upgrade 0004→0005 (14 statements) preserved test Customer/Ticket rows. No down migrations.
- **Constraints:** primary keys, foreign keys, NOT NULL, CHECK constraints, unique and partial unique indexes (e.g., active claims/executions, active Batch membership, active attachment dedup, location code per Customer) are present. Triggers block deletion of operational/auth/evidence history and protect immutable identities, customer assignment, lifecycle terminal records, and verified evidence fields.
- **Referential integrity:** D1 foreign keys are defined; `PRAGMA foreign_keys` enforcement depends on runtime configuration (D1 enables FK enforcement by default). Restore script runs `PRAGMA foreign_key_check` and local SQLite integrity check; local restore yielded 0 integrity findings.
- **Transaction boundaries:** multi-write commands use `DB.batch()` (atomic transaction) including state, events, audit, receipts/attachments. Backup snapshot tables run in one D1 batch transaction. Post-transaction verification does not roll back committed state:
  - Account activation credential upsert commits even if the concurrent code-consumption check fails (**M-06**).
  - Restore commits database batch before post-restore FK/integrity/row-count checks; failure leaves restored data in the target and returns error (**M-07**).
- **Idempotency:** command receipts with same-ID/same-payload replay and same-ID/different-payload conflict; upload intent/content/confirm idempotency; partial-unique indexes prevent duplicates.
- **Concurrency:** optimistic version updates, single-winner claim/start, unique active claim/execution constraints, batch attach race tests. Residual races: activation (**M-06**), dev-only Superuser bootstrap count-then-insert race (not production path; low risk), multi-tab client sync (server idempotency prevents duplicate server effects).
- **Orphans/invalid relationships:** scanner covers many states (duplicate active claims/executions, invalid statuses, receipt integrity, inactive-user sessions, missing credentials, attachment object checks, etc.). It misses inactive-location status validation for active scopes and does not check attachment customer/location consistency or orphan backup/evidence objects (**L-05**).
- **Historical preservation:** no hard delete APIs for operational records; inactive/archived style preserved; cancellation and revision history retained.
- **Operational data modification:** none performed; tests and scripts used synthetic local data only.

---

## 9. Offline and synchronization assessment

**What is verified (local test level):**
- Three separate states are implemented and tested: `LOCAL_ONLY` (saved locally), `UPLOADED_VERIFIED` (server-verified object, workflow not accepted), and command-accepted (`SYNCED` only on server `ACCEPTED`/idempotent replay).
- Local queue stores operations, evidence Blobs, and Ticket snapshots in IndexedDB with one transaction for operation+evidence. Quota failure rolls back; owner isolation prevents another account on the same browser from reading local data.
- Stable UUID operation IDs and client attachment IDs survive retries; lost-response replay returns the original outcome; same ID with different payload conflicts.
- Evidence is uploaded and verified before the workflow command; stale expected version creates a conflict with canonical server state; local payload/evidence is preserved; fresh-version requeue reuses verified evidence without overwriting the original conflict.
- Sync endpoint allows only `COMPLETE_WORK_STAGE`, `SUBMIT_PENDING`, `SUBMIT_COMPLETION` (1–10 commands); online-only operations are rejected. Midnight boundary tests show post-midnight stale sync conflicts and evidence stays retrievable.
- Interrupted upload, interrupted sync, missing/corrupted local file detection, backoff retry, manual retry, and permanent-failure review are covered by tests.

**Not verified / gaps:**
- No real browser, Android camera, or physical device test was run. IndexedDB tests use `fake-indexeddb`; browser storage quota, Blob durability, background sync, and camera capture remain unverified (**T05-18**).
- Local data is unencrypted; no device registration, revocation, or 24-hour offline lease (**H-05**).
- Completion gate evidence lookup is Ticket-wide per stage, not tied to the current execution's referenced attachments; attachments lack an execution ID (**M-09**).
- Multi-tab sync is not coordinated with a cross-tab lock; same operation ID/idempotent receipts limit duplicate effects, but duplicate upload attempts can occur.
- Hosted R2 behavior (CORS not applicable server-proxied, limits, object size, concurrency, quota) is untested. Offline attachment viewing requires online download for previously verified server evidence.

Overall: the offline synchronization protocol is well designed and well tested at the unit/Worker level, but the security envelope required by the owner decisions (device registration, lease, at-rest encryption) is missing, and real-device behavior is unproven.

---

## 10. Backup and recovery assessment

**What exists and was verified locally:**
- `createBackup` takes a consistent snapshot of every table in one D1 batch transaction, serializes to JSON, computes SHA-256, copies every object under `evidence/`, writes read-back-verified copies, then writes the manifest with checksum last.
- `verifyBackup` validates manifest checksum, database artifact hash/size/table row counts/schema fingerprint, and every archived object hash/size.
- `restoreBackup` requires Superuser + matching `confirmBackupId`; verifies backup; requires target schema fingerprint match and an empty target; restores objects with hash read-back; restores all DB rows/triggers in one batch; runs FK/integrity/row-count checks; records audit on success. Backups/integrity endpoints are Superuser-only.
- Local script `backup-restore-local.mjs` restored 112 rows and 6 objects (372 bytes) into a fresh local D1/R2 emulator; API checks and all designed failure cases passed. This is real evidence of a local isolated restore, **not** of a production/hosted restore.

**Gaps / why backup is not production-ready:**
- **Owner requirement not met:** no daily encrypted Google Drive backup; no encryption before upload; no schedule; no retention (**H-02**).
- **Single failure domain:** backups live in the same R2 bucket (`ATTACHMENTS`) as live evidence; bucket compromise/deletion/replication failure loses both. No separate account/bucket/offsite copy (**H-02**).
- **Storage growth:** each backup duplicates every evidence object, and there is no retention. With a 10 GB free R2 allowance, repeated full backups can exhaust Rp0 capacity quickly; the system has no quota safeguard for backup growth (**H-03**, FR-COST-002).
- **Scale/CPU/memory:** backup reads all tables and all evidence objects, each object whole into memory, in one Worker invocation (128 MB memory, Free 10 ms CPU / Paid CPU limits). Restore builds all row inserts into one D1 batch. No test above 112 rows/6 objects; realistic five-year volume is unproven (**H-03**).
- **Recovery procedure limitation:** API restore only succeeds into an empty database; there is no tested procedure for restoring over a non-empty/live production database, nor a documented fresh-DB re-point runbook with verification. Post-restore verification failure cannot roll back the already-committed restore (**M-07**).
- **Integrity cross-check gap:** backup/verify does not compare `attachments` rows in the database snapshot against archived evidence objects; a backup can be marked `VERIFIED` while an attachment row already lacks its object. Verify also ignores extra/unreferenced archive objects (**M-07**).
- **RPO/RTO:** local numbers (7 ms backup, 73 ms restore, 0 ms lag) are small synthetic measurements only. They must not be presented as production RPO/RTO; no scheduled backups mean RPO is effectively unbounded until manual backup runs (**T06-15**).

---

## 11. Test quality and execution results

| Metric | Result |
|---|---|
| Test files discovered | 28 |
| Tests executed | 153 |
| Passed | 153 |
| Failed | 0 |
| Skipped | 0 |
| Not executable / not run | Hosted Cloudflare D1/R2/Worker/Cron tests; real browser/Playwright E2E (no browser E2E framework or suite in `app`); physical Android camera/IndexedDB/lease tests; production-scale load/restore; dependency vulnerability scan |

**Strengths:**
- Tests are mostly API-level against Worker routes with real local D1 migrations, not just frontend rendering. They cover negative cases (401/403/404/409/400), role matrices, IDOR/cross-scope access, stale versions, payload strictness, concurrent claim/reference/attach races, lifecycle invalid transitions, evidence tampering/format/size checks, and backup failure cases.
- Task 05 sync tests exercise meaningful behavior: stable IDs, idempotent replay, conflict preservation, partial upload recovery, interrupted sync recovery, max-10 limit, online-only rejection, post-midnight conflict; storage tests cover owner isolation, quota rollback, missing/corrupted local files.
- Task 06 tests and scripts validate fresh migrations, an upgrade step, integrity detection on synthetic corruptions, backup/verify/restore round-trip, and API rejection paths.
- Frontend tests check escaping, validation, view states, and static HTML presence. They are supporting evidence, not substitutes for browser/device E2E.

**Weaknesses and missing critical tests:**
- No browser E2E or physical-device tests; no proof that the Evidence panel, sync queue UI, camera, IndexedDB, or offline cached views work in a real browser or on Android.
- No tests for concurrent activation (**M-06**), concurrent WITA boundary vs claim/start beyond covered direct cases, >500 boundary candidates (**M-08**), or multi-tab sync.
- No tests for unvalidated PIC assignment (**M-05**) because the validation does not exist.
- No tests proving automatic scheduling in a deployed Worker (only direct job invocation), no hosted D1/R2 tests, no large-scale performance tests (backup/restore, long history/search, large attachment counts, many locations/users).
- No tests for unimplemented requirements (Device Master/counts, recurring reports, dispatch/force release, work-hour enforcement, encrypted backup, offline lease/encryption).
- Some integration tests rely on helper functions that complete six stages with synthetic evidence; that is valid for lifecycle coverage, but it means few tests exercise full manual evidence review UX paths end-to-end.
- CI does not run the app test suite or build; documentation validation runs for docs changes, so regressions can merge without an automated app gate (**L-09**).

Automated tests were executed unchanged. No source code or test was modified to improve results.

---

## 12. Performance assessment

**Local evidence:** Task 06 tests/scripts include small synthetic performance checks (112-row database, 6 evidence objects, 372 bytes; short histories). Local restore/backup completed in milliseconds. These do not represent realistic operational volume or hosted D1/R2/Worker behavior, and were not re-benchmarked as a load test in this audit.

**Structural observations relevant to the intended operational size:**
- Ticket queue uses keyset pagination and indexed scope/status/age ordering; list endpoints are bounded. Queue queries order by status priority, `created_at`, `ticket_id`; indexes exist on Tickets (`status`, `work_location`, `created_at` etc.) — acceptable for moderate volumes.
- History search/filter uses `LIKE` with leading wildcard in places; this cannot use a normal B-tree index and will scan filtered rows. For a small team/limited history it is acceptable; at large five-year history it can consume D1 rows read.
- Every command writes state + events + audit + receipt (and stage/attachment rows). D1 Free allows 100,000 rows written/day; a busy day of commands could approach this only with very high activity, but no quota forecasting/reserve test exists.
- Evidence upload: JPEG ≤1 MB/PDF ≤5 MB is read into memory for validation/hash/read-back; within Worker 128 MB memory for one object, but duplicate concurrent uploads multiply memory/CPU.
- **Backup/restore are the main performance limits:** full-table reads, all evidence objects copied and read back in one invocation, full database + objects held/copied in Worker; no pagination/chunking/dedup; restore builds a single large batch. This likely fails or exceeds Worker CPU/memory/request limits well before five-year retention volume (**H-03**).
- PBKDF2 work adds ~14–37 ms measured locally per hash in Node; multiple login/activation/password operations inside Workers Free 10 ms CPU are the key per-request performance risk (**H-04**).
- No monitoring metrics for p95 latency, error rate, D1 rows read/written, R2 operations, or quota reserve exist; observability can collect logs/traces but no quotas/alerts are configured.

---

## 13. Infrastructure cost assessment

**Target:** Rp0 mandatory recurring infrastructure cost (FR-COST-001/002; locked owner decision). The architecture uses Cloudflare Workers/D1/R2. Free-tier limits checked against Cloudflare published documentation (December 2026):

| Service | Workers Free allowance | Implication for this system |
|---|---|---|
| Workers requests | 100,000/day | Likely sufficient for a small team; no hosted usage measurement |
| Workers CPU | **10 ms per invocation** | PBKDF2 100k login/hash work is at high risk of exceeding this; Free plan cannot raise it; sustained overruns can produce Error 1102 (**H-04**) |
| Workers memory | 128 MB | Full backup/restore in one invocation constrains scale (**H-03**) |
| Cron Triggers | 5 per account | Sufficient for WITA job, but none is configured (**H-01**) |
| D1 | 5M rows read/day, 100k rows written/day, 5 GB account storage (500 MB per DB), 10 DBs, 1,000 queries/invocation on Free | Likely adequate for small team; audit/event/receipt writes and history scans need monitoring; backup snapshots/object storage is main risk |
| R2 Standard | 10 GB-month storage, 1M Class A ops, 10M Class B ops/month, free egress | 10 GB cap; every full backup duplicates all evidence, and 5-year retention is planned; daily full backups will consume quota quickly and cannot be assumed Rp0-safe (**H-02/H-03**) |
| Observability (Workers Logs/Traces) | 0.5 GB/day ingestion, 7-day retention; no paid overage on Free | `wrangler.jsonc` enables logs and traces; within small-team volume likely free, but this should be confirmed on the actual account/plan; no billing upgrade should be enabled silently (**I-01**) |

**Assessment:** Rp0 operation is **not guaranteed** by the current design. The two concrete cost risks are: (1) PBKDF2 CPU on Workers Free may make authentication fail unless the owner chooses a paid plan or a security-reviewed alternative; (2) full, retained backups in the same 10 GB R2 allowance duplicate all evidence each run and will exhaust free storage without retention/dedup/offsite planning. In addition, `wrangler.jsonc` has no triggers and uses placeholder names/IDs; production config and quota monitoring/reserve are absent. No measured billing/quota data from a hosted account exists.

---

## 14. Deployment readiness assessment

**Verified production-safety settings present:**
- `app/wrangler.jsonc`: `ENVIRONMENT=production`, `ALLOW_DEV_AUTH_ADAPTER=false`.
- Production config fails closed for dev auth adapter (tested); `npm run build:check` dry-run passes with bindings DB/ATTACHMENTS/ASSETS.
- Secrets review: no secrets in source or frontend; no secret bindings required for current local credential auth.
- Backup and integrity API routes require Superuser.
- Session cookies: HttpOnly, SameSite=Strict, Secure on HTTPS; API responses use no-store and basic safety headers.
- `DEPLOYMENT-READINESS-TASK-06.md` exists with a HOLD verdict and operational checklist.

**Not ready:**
- **Deployment configuration is not production-ready:** D1 `database_id` is all zeros, Worker name `pttpb-oms-local`, R2 bucket `pttpb-oms-local-attachments`; no Cron Trigger; no production R2 bucket/account design; no production env vars/secrets documented for deployment; no backup scheduler.
- **Scheduled operations missing:** the 00:00 WITA job is not configured, and there is no backup schedule or recurring report generator (**H-01**, **H-02**, **M-02**).
- **Backup/recovery not operational:** owner backup requirement missing, same-bucket unencrypted backups, empty-target-only restore, no hosted restore proof, no RPO/RTO measurement, no retention (**H-02**, **H-03**, **M-07**, **T06-15**).
- **Security/offline requirements open:** device registration/revocation, offline lease, at-rest encryption, CSRF/Origin middleware, CSP/HSTS headers, general rate limiting, and login enumeration hardening are incomplete (**H-05**, **L-01**–**L-04**).
- **Cost/auth risk unresolved:** Free-plan CPU behavior for PBKDF2 is unverified and likely problematic (**H-04**); Rp0 cannot be claimed.
- **Verification gaps:** no hosted D1/R2/Worker/Cron run, no browser/device tests, no load test at realistic five-year volume, no hosted restore test.
- **Rollback/recovery plan:** no down migrations, no tested rollback procedure; restore intended for fresh DB only; fresh-DB cutover runbook not proven.
- **Monitoring:** observability logs/traces enabled, but no alerting, quota alarms, backup-success monitoring, or error alerting.
- **CI:** app tests/build are not run in CI; only docs/OpenAPI validation workflow exists on main (**L-09**).

**Development-only functionality:** `npm run dev` explicitly sets `ENVIRONMENT=development` and `ALLOW_DEV_AUTH_ADAPTER=true` with `--local`; production config uses `false`. The dev-only `bootstrap-superuser` endpoint is explicitly rejected in production (tested). Residual risk: misconfiguration of vars/secrets at deploy time; the deployment procedure must set `ENVIRONMENT=production` and `ALLOW_DEV_AUTH_ADAPTER=false` and verify `/api/v1/auth-mode` after deployment.

---

## 15. Defect register

Every finding includes: ID, severity, affected module, requirement affected, evidence (file/function/API), reproduction, impact, recommended correction, and production-blocked flag.

### CRITICAL
None found.

### HIGH

#### H-01 — Automatic 00:00 WITA PENDING job is not scheduled in deployable configuration
- **Severity:** HIGH
- **Module:** Ticketing / scheduled WITA boundary; deployment config
- **Requirement:** T02-23; FR-LIFE-006/007; PRD §7.4
- **Evidence:** `app/src/jobs/wita-boundary.js` implements `runWitaBoundaryPending`; `app/src/index.js:564` exports `scheduled()`; `app/wrangler.jsonc` has no `triggers` block. Handover Task 05 §10 and Task 06 docs admit no Cron Trigger is configured/deployed.
- **Reproduction:** Deploy `app/wrangler.jsonc` as-is; create a claimed/started Ticket; advance past 00:00 WITA; observe no scheduled invocation and Ticket remains IN_PROGRESS/QUEUED. Existing tests call the job directly, not via a real trigger.
- **Actual impact:** The mandatory automatic day-boundary transition does not occur in production; unfinished Tickets remain claimed/in progress across days, and no auto-PENDING history/audit is recorded unless someone manually invokes the endpoint/job (no scheduled caller). This violates a core WITA business rule.
- **Recommended correction:** Add a Cloudflare Cron Trigger for `0 16 * * *` UTC (00:00 WITA; no DST) in production configuration, verify `scheduled()` wiring in a hosted staging run, add alignment/time-of-day guard and alerting for job failures/misses. Do not use UTC midnight.
- **Production blocked:** **YES**

#### H-02 — Owner-mandated encrypted daily Google Drive backup is not implemented; current backup is manual, unencrypted, same-bucket
- **Severity:** HIGH
- **Module:** Backup/recovery; R2 storage
- **Requirement:** T06-05/07/08/14/16; FR-BKP-002; decisions §9 (daily automatic encrypted Google Drive backup; backup access control/encryption)
- **Evidence:** `app/src/db/backup-repository.js` `createBackup`/`verifyBackup`/`restoreBackup` copy evidence and DB JSON into the same `env.ATTACHMENTS` R2 bucket (`backups/...`) with no encryption step; `app/src/routes/backups.js` exposes only manual Superuser-triggered create/verify/restore; no Google Drive integration, no scheduler, no encryption library/key management, no retention. `app/wrangler.jsonc` has only local R2 bucket and no triggers. Task 06 deployment doc marks backup as local/manual, HOLD.
- **Reproduction:** Inspect `createBackup`; run it; observe unencrypted JSON/evidence copies under `backups/<id>/` in the same bucket; search repo for Google Drive/encryption/scheduler: none.
- **Actual impact:** Backup does not meet the locked owner requirement. A single R2 bucket compromise/deletion/replication failure destroys live evidence and backups together. Backup contains PII and credential/session hashes in plaintext at the application layer. No automatic daily protection means RPO is unbounded until manual action. Production deployment with this gap leaves recovery unreliable and non-compliant.
- **Recommended correction:** Implement (or obtain explicit owner change to) the approved encrypted offsite backup design: separated encrypted archive destination (Google Drive with company-controlled least-privilege account or approved alternative), application-level encryption with key management, scheduled daily execution, retention, backup-success/failure monitoring, access control, and documented restore. Do not store backup encryption keys in the repo or bundle. Update deployment docs to match.
- **Production blocked:** **YES**

#### H-03 — Backup/restore design and unproven scale threaten recovery and Rp0 storage/CPU limits
- **Severity:** HIGH
- **Module:** Backup/recovery; performance/cost
- **Requirement:** T06-04/05/09/10/15/16; FR-COST-002; decisions §9 (5-year retention, isolated restore, measured RPO/RTO)
- **Evidence:** `createBackup` reads all tables (`SELECT *`) in one D1 batch, serializes the entire DB to JSON in Worker memory, lists and copies every evidence object one by one (get + SHA-256 + put + read-back get) into full duplicate copies per backup; no dedup/incremental/streaming; no retention; `verifyBackup` reads each artifact whole; `restoreBackup` builds all inserts into one `db.batch()` and only accepts empty targets (`allowNonEmpty=false`). Local test data: 112 rows, 6 objects, 372 bytes (`backup-restore-local.mjs`); no hosted restore or larger-scale test.
- **Reproduction:** Inspect `createBackup` and `restoreBackup`; run repeated backups and observe R2 usage multiply by all evidence per run; test with a realistic dataset/evidence volume on a Worker to observe CPU/memory/time limits. No hosted test exists.
- **Actual impact:** Even if scheduled, daily full backups consume R2 storage at approximately evidence-size × backup count; with a 10 GB free R2 allowance and no retention this quickly breaks Rp0 and may cause backup failure. Full-table/object processing in one Worker is likely to exceed memory/CPU/time at real volume, making backups or restore unreliable. Restore cannot recover a non-empty production DB through the API and was never proven at production scale; production RPO/RTO are unmeasured.
- **Recommended correction:** Redesign backup for incremental/deduplicated or lifecycle-managed snapshots with explicit retention; use a separate encrypted archive destination; stream/chunk exports and restores (bounded batches/queues); verify capacity under 5-year projections and free-tier limits; document and rehearse restore into a fresh isolated DB and a controlled cutover runbook; record measured RPO/RTO. Implement quota warnings and safe degradation before exhaustion (never delete evidence to recover quota).
- **Production blocked:** **YES**

#### H-04 — PBKDF2 100,000 iterations conflicts with Workers Free 10 ms CPU limit; authentication availability unverified and at high risk
- **Severity:** HIGH
- **Module:** Authentication/password hashing; cost/availability
- **Requirement:** T04-02/T04-15; FR-AUTH-009; FR-COST-001 (Rp0)
- **Evidence:** `app/src/auth/password.js:6` `PBKDF2_ITERATIONS = 100000`; used in `derivePasswordHash`/`verifyPassword` for login, activation, password change. Workers Free plan allows **10 ms CPU per invocation** per Cloudflare docs; local Node measurement during audit was 14–37 ms per 100k PBKDF2 derivation; public independent Workers measurements report ~19–43 ms CPU and sustained Error 1102 overruns. No hosted Worker test exists; build dry-run only.
- **Reproduction:** Deploy the Worker on a Free-plan account; perform repeated login/activation/password-change requests; inspect Cloudflare CPU time and Error 1102 logs. (Not performed in this audit: no hosted deployment authorized.) Compare threshold to 10 ms.
- **Actual impact:** If CPU accounting includes WebCrypto PBKDF2 on the Worker (evidence strongly indicates it does), login/activation/password-change can intermittently or consistently fail on the Workers Free plan. That blocks authentication, the core workflow, and invalidates the Rp0 assumption. Even if short bursts pass locally, no guarantee exists and sustained use may be throttled/rejected.
- **Recommended correction:** Measure CPU time on a real Workers Free deployment with representative auth traffic before release. If over limit, choose an owner-approved, security-reviewed fix: e.g., Workers Paid plan (breaks Rp0 unless owner accepts), or a different authentication architecture proven within free limits and security policy; do not silently weaken iterations to fit 10 ms without security review. Document the decision and hosted evidence.
- **Production blocked:** **YES**

#### H-05 — Device registration/revocation, 24-hour offline lease, and local encryption are not implemented
- **Severity:** HIGH
- **Module:** Authentication/offline evidence security
- **Requirement:** T04-14, T05-16, T05-17; FR-AUTH-010, FR-OFF-002; decisions §7 (one active device, revocation, 24h lease, device-bound encryption key; offline disabled if browser cannot protect key)
- **Evidence:** No device table/endpoint/registration code found; `app/public/js/offline-store.js` stores evidence Blobs unencrypted in IndexedDB; no lease/expiry enforcement in `offline-store.js`/`sync-engine.js`/server sync; handover Task 04 §11 and Task 05 §12 explicitly state these are not implemented. Sessions are bearer cookies only.
- **Reproduction:** Save offline evidence, inspect IndexedDB `evidence` store: Blob bytes are readable; keep it past 24 hours and sync with valid session: accepted (if state/version valid) with no lease check; no device registration/revocation flow exists.
- **Actual impact:** Lost/stolen device exposes unencrypted operational evidence and cached Ticket data. There is no way to revoke a specific device or enforce the approved 24-hour offline authorization lease. This violates locked security requirements and leaves realistic mobile-device threats unmitigated in a field-work app.
- **Recommended correction:** Implement device registration/session-device binding for supported browsers, Superuser revocation, 24-hour offline lease enforcement (online-issued), and device-bound encryption at rest with key lifecycle; if a browser cannot protect keys, disable offline mode on that device. Alternatively, obtain an explicit owner risk acceptance that records the deviation—do not silently treat the requirement as optional.
- **Production blocked:** **YES**

### MEDIUM

#### M-01 — GPS/Dashcam Device Master and derived counts not implemented
- **Severity:** MEDIUM
- **Module:** Customer Master/device data
- **Requirement:** T01-11; FR-MD-003/006–015; decisions §5
- **Evidence:** Migration `0001` comment says no GPS/Dashcam device tables; no device tables in any migration; `app/public/js/views/customer-detail.js:225` shows a note that counts belong to a future Device Master module. Task 01 handover known issues #5.
- **Reproduction:** Search migrations/API for GPS/Dashcam device tables or endpoints; open Customer detail: no counts derived, only note.
- **Actual impact:** Customer Master cannot display derived Active GPS/Dashcam counts; device validation, device-based Maintenance/Dismantle restrictions, identity uniqueness, and dismantle transaction history required by FR-MD are absent from the application despite being Phase 1 business requirements.
- **Recommended correction:** Either implement the approved Device Master scope (GPS/Dashcam identity, active periods, device constraints, derived counts) in a separately authorized task, or obtain explicit owner descoping of these Must requirements for the controlled release. Update traceability/readiness docs accordingly.
- **Production blocked:** **YES** (unless owner formally descopes Device Master from release scope)

#### M-02 — Recurring daily/weekly/monthly Report Ticket generation not implemented
- **Severity:** MEDIUM
- **Module:** Reports/Ticketing
- **Requirement:** T02-24; FR-RPT-001..005; decisions §8
- **Evidence:** No schedule table/generator/template service exists; `app/src/index.js` `scheduled()` calls only `runWitaBoundaryPending`; no report generation module; Task 02 handover documents recurring reports as not implemented.
- **Reproduction:** Look for report schedule/generation endpoints/jobs; none exist beyond manual Report Ticket creation.
- **Actual impact:** Automatic daily/weekly/monthly Report Tickets are not generated; owner-locked reporting automation is missing. Manual Report Tickets do not satisfy recurring schedule/idempotency/no-backfill requirements.
- **Recommended correction:** Obtain scope confirmation; implement an idempotent WITA 00:00 boundary orchestrator that runs pending transitions first and then generates due Report Tickets for the previous period, with append-only schedule versions, no backfill, templates, and tests across period boundaries. Or formally descope with owner approval.
- **Production blocked:** **YES** (unless formally descoped)

#### M-03 — Dispatch to named Technician, Superuser force release, and verifier reassignment not implemented
- **Severity:** MEDIUM
- **Module:** Ticket lifecycle/authorization
- **Requirement:** T02-25; FR-AUTH-005; PRD §7.3; decisions §6
- **Evidence:** Source search found no dispatch, force-release, or verifier-reassignment endpoints/repository functions. Task 04 handover role matrix says "No routine override implemented (Task 02 boundary preserved)".
- **Reproduction:** Attempt to dispatch a Ticket to a named Technician, force release another user's active claim/execution as Superuser, or reassign the selected Supervisor verifier: no API/UI exists.
- **Actual impact:** Operational recovery and supervisor dispatch workflow are incomplete; a stuck active execution can only be cleared by waiting for midnight auto-pending (when scheduled) or direct DB intervention, and a supervisor who needs replacement cannot be reassigned through audited workflow.
- **Recommended correction:** Implement audited online-only commands for supervisor dispatch (claim-by-other rules), Superuser force release with mandatory reason + local-conflict preservation, and verifier reassignment to another eligible independent Supervisor. Add negative/concurrency tests. Or obtain explicit owner descoping/acceptance.
- **Production blocked:** **YES** (unless formally descoped)

#### M-04 — Work-hour rule 06:00–18:00 WITA is not enforced
- **Severity:** MEDIUM
- **Module:** Ticket lifecycle/WITA policy
- **Requirement:** T02-22; PRD §7.4 ("Work hours are 06:00–18:00 WITA. 18:00–00:00 is reserved for completion, offline synchronization, and pending processing.")
- **Evidence:** No work-hour code in `app/src` or `app/public`; only WITA date helpers and midnight boundary. Source search for 06:00/18:00/work hours found no enforcement.
- **Reproduction:** Claim/start/submit a Ticket at any WITA hour: server accepts if other checks pass.
- **Actual impact:** If the work-hour statement is a binding operational rule, the system permits claiming/executing during reserved hours and does not enforce expected behavior. PRD wording does not define exact rejection/allowance semantics (e.g., whether completion/sync must remain allowed outside hours).
- **Recommended correction:** Clarify with the owner which commands must be blocked or warned during 18:00–06:00 WITA. If enforcement is required, implement server-side WITA checks with an explicit allowlist for completion, offline sync, and pending processing, plus boundary tests. If it is guidance only, record that interpretation in product docs.
- **Production blocked:** No (policy clarification and bounded implementation; should be resolved before release)

#### M-05 — Batch PIC is not validated against users, role, active status, or location scope
- **Severity:** MEDIUM
- **Module:** Mobilization Batch / authorization
- **Requirement:** T03-14; FR-BAT-002; decisions §6
- **Evidence:** `app/src/db/batch-repository.js` `createBatch` (~lines 470–558) and `reassignBatchPic` (~line 1346+) store `payload.picUserId` directly without querying `users`/`user_location_scopes`; Task 03 handover limitation #1 says PIC is a free-text user ID not checked against a user directory. Task 04 added a user directory but did not add this validation.
- **Reproduction:** As Supervisor/Superuser, create or reassign a Batch with `picUserId` = nonexistent ID, an inactive user, a Manager, or an out-of-scope user; request succeeds and stores that value with audit.
- **Actual impact:** Inconsistent Batch records and invalid PIC assignment; governance/audit reports can name users who cannot legally be PIC. Location-scope checks on commands still prevent cross-scope operation, so this is not a direct authorization bypass, but it creates invalid operational assignments and confusion.
- **Recommended correction:** Validate `picUserId` (and default PIC) against active D1 users with eligible role (Technician/Supervisor/Superuser per policy), and require the PIC to have effective scope for the Batch's exact Work Location (or define policy for Superuser global assignment). Keep creator default behavior and audit. Add tests for invalid/inactive/out-of-scope PIC.
- **Production blocked:** No (fix before production; integrity/governance defect)

#### M-06 — Concurrent account activation can overwrite a credential and still return an activation error
- **Severity:** MEDIUM
- **Module:** Authentication/account activation
- **Requirement:** T04-15; FR-AUTH-009; data integrity
- **Evidence:** `app/src/db/user-repository.js` `activateAccount` selects an unused code, then runs `db.batch([credential upsert, UPDATE code SET used_at ... WHERE used_at IS NULL, audit insert])`; after commit it checks `results[1].meta.changes !== 1` and throws `ACTIVATION_CODE_INVALID`. If two requests use the same valid code concurrently, both can read `used_at IS NULL`; the first consumes it; the second still upserts its password hash and audit row, code update affects 0 rows, then the function throws after the batch committed.
- **Reproduction:** Send two concurrent `POST /api/v1/auth/activate` requests with the same username, unused code, and different passwords; observe both may commit credential updates (second overwriting first) with one returning an error. Tests do not cover this race.
- **Actual impact:** A concurrent/replayed activation can leave the account with a password the caller was told failed, or overwrite an existing credential on a race. Inconsistent audit state (audit row appended even when code update failed).
- **Recommended correction:** Make credential update conditional on the code update success in the same transaction (e.g., verify `used_at IS NULL` with a guarded statement and avoid upsert unless consumed; use unique conditional insert/update pattern and treat 0 changes as rollback-worthy) or use a single SQL statement/transaction that fails before committing credentials if the code cannot be consumed. Add a concurrency test with two simultaneous activations.
- **Production blocked:** **YES** (credential integrity/security race; small fix)

#### M-07 — Backup verification/recovery gaps: no evidence inventory cross-check, extra objects ignored, post-restore failure cannot roll back, empty-target only
- **Severity:** MEDIUM
- **Module:** Backup/recovery
- **Requirement:** T06-06/09/10; Audit Task 06
- **Evidence:** `app/src/db/backup-repository.js` `verifyBackup` validates manifest-listed artifacts and manifest row counts but never queries the snapshot's `attachments` rows against `manifest.objects` or checks live evidence inventory; extra objects under `backups/<id>/` are ignored. `restoreBackup` commits `db.batch` before `PRAGMA foreign_key_check`/`integrity_check`/row-count verification; failures throw after commit. Restore rejects non-empty targets (`allowNonEmpty=false`).
- **Reproduction:** Delete one R2 evidence object, then create and verify a backup: it verifies `VERIFIED` if the manifest lists only existing objects while DB snapshot still contains the attachment row (or delete an object after backup copy but before verify and note database inverse not checked). Add an extra object under a backup prefix and verify: still valid. Trigger a post-restore check failure (synthetic) and observe restored rows remain despite error.
- **Actual impact:** A "VERIFIED" backup is not proof that all database evidence references have stored bytes; recovery can complete with missing evidence. Extra/corrupt stray objects are unnoticed. A failed post-restore validation leaves a restored database in place with no automatic rollback, and the restore API cannot recover an existing production DB without a manual fresh-DB procedure.
- **Recommended correction:** Cross-check attachments rows (and other object-referencing tables) against manifest/archive objects during backup and verify; fail or flag orphan/missing evidence. Compare archive prefix object set to manifest and report unexpected objects. Perform post-restore validation inside a transaction that can roll back, or mark the target quarantined and require explicit cleanup/retry; document fresh-DB cutover runbook. Add tests for missing-evidence detection and failed verification cleanup.
- **Production blocked:** **YES** (backup verification/recovery reliability)

#### M-08 — WITA boundary job truncates at 500 candidates yet marks run complete
- **Severity:** MEDIUM
- **Module:** WITA scheduled job
- **Requirement:** T02-23; FR-LIFE-006/007; data integrity
- **Evidence:** `app/src/jobs/wita-boundary.js` candidate query ends `ORDER BY t.created_at ASC, t.ticket_id ASC LIMIT 500`; after loop it unconditionally sets `scheduler_runs.completed_at` and returns summary. No pagination/remainder handling or "partial" marker. `scheduler_runs` per-date completion causes later invocation on same date to skip (`alreadyCompleted: true`).
- **Reproduction:** Create >500 claimed/started Tickets in synthetic dataset; invoke job once; observe only 500 transitioned, remainder still active, run marked completed and a second invocation skips.
- **Actual impact:** At scale, unfinished Tickets beyond 500 silently miss the mandatory midnight auto-PENDING transition on that date, violating the business rule and leaving claims/executions active.
- **Recommended correction:** Process all candidates in bounded chunks across invocations or loop with stable pagination, and only set `completed_at` after confirming no candidates remain; record partial/remaining count; add a test with >500 synthetic candidates (or configurable lower limit in test).
- **Production blocked:** No for expected small team, but must be fixed before scale; becomes blocker if >500 concurrent unfinished Tickets is realistic

#### M-09 — Completion evidence gate is ticket-wide, not execution-scoped
- **Severity:** MEDIUM
- **Module:** Evidence/work stages
- **Requirement:** T05-01/12; FR-EVD-002/007/008; data integrity
- **Evidence:** `app/src/db/evidence-repository.js` `getCompletionStageState(db, ticketId, executionId)` selects stages for `execution_id` but queries attachments only `WHERE ticket_id = ? AND upload_state = 'VERIFIED'` with no execution/stage-reference linkage; `attachments` table has no `execution_id`. Completion (`ticket-repository.js:1060`) uses this check. Stage records store `evidence_ids_json`.
- **Reproduction:** Complete an earlier execution/stage with verified evidence, start a new execution, create the stage record using any verified same-stage attachment; completion gate can use ticket-wide evidence counts rather than the active execution's referenced attachments. Synthetic test inspection needed to demonstrate exact bypass of reference integrity.
- **Actual impact:** The completion gate does not strictly prove that the active execution's stage records reference currently verified attachments; evidence/execution attribution is weaker than intended, weakening audit traceability and allowing cross-execution evidence reuse.
- **Recommended correction:** Verify each completed stage's `evidence_ids_json` references existing `VERIFIED` attachments for the same Ticket/stage/category (and consider linking attachments to execution or snapshotting evidence metadata at stage completion); make completion evidence checks authoritative from stage references. Add tests for deleted/missing/cross-execution evidence references.
- **Production blocked:** No (evidence integrity weakness; fix before production for auditing rigor)

#### M-10 — Batch outbound/return photos remain interim references, not validated attachments
- **Severity:** MEDIUM
- **Module:** Mobilization Batch/evidence
- **Requirement:** T03-15; FR-BAT-006
- **Evidence:** `app/migrations/0003` stores `departure_photo_ref`/`return_photo_ref`; `app/src/lib/batch-validation.js` only checks non-empty string ≤500 chars; no R2/attachment entity for Batch; Task 05 handover limitation confirms batch photos not migrated.
- **Reproduction:** Start/return a Batch with any non-empty string as photo reference; accepted without evidence file, format/size check, or review. Attachments table entity supports TICKET only.
- **Actual impact:** Mandatory mobilization photo evidence is not actually stored or reviewed; weak audit evidence and inconsistent evidence model between Ticket and Batch.
- **Recommended correction:** Migrate Batch departure/return photos to the existing private attachment model with server validation, stage/entity linkage, scope checks, and review access; migrate/replace interim refs under a separate authorized task. Add tests for missing/invalid photo files.
- **Production blocked:** No (but should be fixed before relying on Batch photos as evidence)

### LOW

#### L-01 — No explicit Origin/CSRF middleware; SameSite=Strict is the only CSRF control
- **Severity:** LOW
- **Module:** API security
- **Requirement:** T04-16
- **Evidence:** Auth cookie uses `SameSite=Strict`; JSON-only APIs; no Origin header validation or CSRF token code in routes. Task 04 handover limitation #8 documents this.
- **Reproduction:** Review middleware/route handling; cross-site form POST does not carry JSON content-type and SameSite=Strict blocks cookie on cross-site requests, but no defense-in-depth Origin check exists.
- **Impact:** Residual CSRF risk if a browser/same-site issue or misconfiguration weakens cookie policy; no token-based protection.
- **Correction:** Add Origin/Referer validation on state-changing API requests and consider CSRF token pattern if browser compatibility requires; keep SameSite=Strict.
- **Production blocked:** No.

#### L-02 — Security headers incomplete (no CSP, HSTS, Permissions-Policy)
- **Severity:** LOW
- **Module:** HTTP response/static assets security
- **Requirement:** Audit §7 security headers
- **Evidence:** `app/src/lib/response.js` sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Cache-Control: no-store`; no CSP/HSTS/Permissions-Policy; no `_headers` file under `app/public`. Worker-served static HTML lacks these headers.
- **Reproduction:** Inspect responses/static assets or config; headers absent.
- **Impact:** Reduced defense-in-depth against XSS/content injection and downgrade attacks; frontend escapes dynamic values, so no known XSS exploit was found.
- **Correction:** Add strict CSP and other headers for static assets and API (avoid unsafe-inline where possible), enable HSTS at the zone/Pages/Worker layer, and test in hosted staging.
- **Production blocked:** No.

#### L-03 — Rate limiting exists only for login; no API-wide throttling
- **Severity:** LOW
- **Module:** API security/abuse
- **Requirement:** Audit §7 rate limiting
- **Evidence:** `login_rate_limits` used in `routes/auth.js`; no generic limiter on sync/backup/upload or read endpoints. Superuser-only backup/restore and evidence uploads are expensive.
- **Reproduction:** Send repeated authenticated requests to expensive endpoints; no application-level cap beyond platform limits.
- **Impact:** Compromised or misbehaving authenticated client can consume D1 rows/R2 operations/CPU; only platform quotas cap it. Small-team risk is modest.
- **Correction:** Add bounded per-user/IP throttles or quota guards for expensive operations (backup, restore, upload, sync) and alerts before free-tier exhaustion.
- **Production blocked:** No.

#### L-04 — Login user-enumeration/timing and activation-status path
- **Severity:** LOW
- **Module:** Authentication
- **Requirement:** T04-01/05; audit §7 error handling
- **Evidence:** `routes/auth.js` returns `ACCOUNT_NOT_ACTIVATED` when a user has no credential, without incrementing failure counter; nonexistent users skip PBKDF2 while existing users run it, creating timing difference; inactive accounts verify password before rejecting.
- **Reproduction:** Compare response codes/timing for nonexistent username, inactive account, unactivated account, and wrong password.
- **Impact:** Allows low-cost enumeration of valid/unactivated usernames; unactivated-account path is not rate-limited like failed passwords.
- **Correction:** Use uniform generic responses/timing for login failures where practical, rate-limit all failed login outcomes, and avoid exposing activation status before valid authentication.
- **Production blocked:** No.

#### L-05 — Integrity scanner coverage gaps
- **Severity:** LOW
- **Module:** Data integrity diagnostics
- **Requirement:** T06-11; Audit §8
- **Evidence:** `app/src/db/integrity-repository.js` scope check at ~line 507 joins `work_locations` but does not test `wl.status = 'ACTIVE'` although finding text says "inactive ... location"; scanner also lacks cross-checks for attachment customer/location consistency and orphan backup/evidence objects.
- **Reproduction:** Create a scope referencing an inactive location; run scanner; not reported under `USER_LOCATION_SCOPE_INVALID` (depending on other checks). Review query for attachment referential checks: absent.
- **Impact:** Some inconsistent records may remain undetected until runtime; the scanner still detected 15 synthetic findings and is read-only, so this is a coverage gap rather than a current data-loss event.
- **Correction:** Add inactive-location condition, attachment entity relationship checks, object/store reconciliation, and tests for each new check. Update handover claims to match exact coverage.
- **Production blocked:** No.

#### L-06 — WITA boundary job has no time-of-day guard and releases extra state claims
- **Severity:** LOW
- **Module:** WITA scheduled job
- **Requirement:** T02-23; FR-LIFE-006
- **Evidence:** `runWitaBoundaryPending` accepts any `now`/`businessDate` and does not verify the boundary time; candidates also include `PENDING`/`REVISION` Tickets with an active claim and release those claims (`SYSTEM_AUTO_RELEASE_CLAIM`), beyond the PRD's IN_PROGRESS and claimed-unstarted QUEUED cases.
- **Reproduction:** Invoke the job at midday WITA with `now` set to daytime: it transitions all active Tickets to PENDING for that business date. Create a PENDING ticket with a stray active claim: boundary releases it.
- **Impact:** Misconfiguration/manual invocation could prematurely force all active Tickets to PENDING for a whole business date (and the date is then marked complete). The extra claim cleanup is conservative but not the stated business rule; no current authorization bypass found.
- **Correction:** Enforce time/boundary check for scheduled runs, separate cleanup logic from the mandatory transition, and guard manual maintenance invocation. Add tests for daytime invocation rejection.
- **Production blocked:** No.

#### L-07 — "Newest" queue order is not implemented; audit prompt conflicts with canonical specification
- **Severity:** LOW
- **Module:** Ticket queue
- **Requirement:** T02-16; PRD §7.2 / FR-TKT-007 vs Task 07 prompt wording "revision, oldest, newest"
- **Evidence:** `ticket-repository.js` queue query orders `CASE status WHEN 'REVISION' ... END, created_at ASC, ticket_id ASC`; canonical PRD/FR/decisions explicitly define REVISION first, oldest created time, stable Ticket ID, and no user-selectable sort. Closed/history views are ordered newest first.
- **Reproduction:** Open queue; no "newest" sort option exists. This matches canonical docs but not the literal audit prompt phrase.
- **Impact:** No functional defect against canonical requirements; requirement ambiguity should be resolved in documentation so future audits do not flag it as a missing feature.
- **Correction:** Record the canonical interpretation in the audit response/traceability (done) and update the audit prompt or product docs if "newest" is actually desired.
- **Production blocked:** No.

#### L-08 — Stale UI/document task labels
- **Severity:** LOW
- **Module:** Frontend/documentation
- **Requirement:** Audit maintainability/documentation
- **Evidence:** `app/public/index.html` footer states work covers Tasks 01–05 (after Task 06 was added); README/handovers retain older task labels in places.
- **Reproduction:** Open app footer/read README; stale task range visible.
- **Impact:** Minor confusion for operators/auditors; no runtime impact.
- **Correction:** Update footer/README labels to current scope and keep audit/roadmap links consistent.
- **Production blocked:** No.

#### L-09 — CI does not run the application test suite or build
- **Severity:** LOW
- **Module:** Engineering process/CI
- **Requirement:** Decisions §10 technical gate 10 (CI pass on exact final commit); test quality audit
- **Evidence:** `.github/workflows/pttpb-docs-validation.yml` runs docs validator + Redocly OpenAPI lint on docs/main changes; no workflow runs `cd app && npx vitest run`, `npm run build:check`, or migration/backup/integrity scripts. Other workflows target POC/DDL/architecture branches.
- **Reproduction:** Inspect workflows; app changes are not gated by automated tests in CI.
- **Impact:** Regressions can merge to `main` without CI evidence; the test suite exists and was run manually for audit, but not enforced.
- **Correction:** Add a CI workflow on `main` (and PRs) that installs from lockfile, runs migrations validation, Vitest, build dry-run, backup/restore and integrity scripts on synthetic data, and docs validator with pinned Node; publish results as required checks.
- **Production blocked:** No.

### INFORMATIONAL

#### I-01 — Observability logs/traces are enabled; confirm plan and free allowance
- **Severity:** INFORMATIONAL
- **Module:** Monitoring/cost
- **Requirement:** Audit §10/§11 cost and logging
- **Evidence:** `app/wrangler.jsonc` has `observability.enabled=true` and `traces.enabled=true`. Cloudflare Observability Free includes 0.5 GB/day ingestion across Workers Logs/Traces and 7-day retention; paid plans bill/allow overage differently. No billing/quota state is visible in the repo.
- **Reproduction:** Check Cloudflare dashboard usage/plan after deployment (not performed; no hosted account).
- **Impact:** Small-team log volume likely free, but if the account is on a paid plan or logs/traces become high-volume, charges may occur; free tier stops ingestion at cap.
- **Correction:** Confirm account plan and usage; set alerts for ingestion and D1/R2/Workers usage; document retention and avoid logging sensitive payloads. `/api/v1/health` or diagnostics should be monitored.
- **Production blocked:** No.

#### I-02 — Worker Static Assets is used instead of a separate Cloudflare Pages project
- **Severity:** INFORMATIONAL
- **Module:** Architecture/deployment
- **Requirement:** Target infrastructure Cloudflare Pages + Workers + D1 + R2
- **Evidence:** `app/wrangler.jsonc` serves `./public` through `assets` on the Worker with `run_worker_first: ["/api/*"]`; no Pages project config exists.
- **Reproduction:** Inspect `wrangler.jsonc` and build dry-run output.
- **Impact:** None functionally; static SPA and API share one Worker deployment domain, which simplifies auth/cookies/CORS but differs from the literal multi-product target. Must ensure custom domain, caching, and security headers are configured appropriately for assets.
- **Correction:** Document this architecture decision in deployment docs; keep or migrate to Pages only if the owner requires it.
- **Production blocked:** No.

#### I-03 — Backup and integrity endpoints have good Superuser-only control; add scheduled monitoring and recovery runbook
- **Severity:** INFORMATIONAL
- **Module:** Backup/recovery operations
- **Requirement:** Audit §6/§11
- **Evidence:** `app/src/routes/backups.js` `requireSuperuser` protects all backup/verify/restore/integrity routes; audit logging and structured logs exist. No scheduled backup status monitoring or alerting exists.
- **Reproduction:** Source review; run local backup script successfully.
- **Impact:** Strong access control reduces abuse risk, but absence of operational monitoring means backup failures/quota exhaustion may go unnoticed.
- **Correction:** Add scheduled backup with success/failure alerts, quota/lag dashboards, periodic restore drills, and a written fresh-DB restore/cutover runbook. Keep backup routes Superuser-only and consider additional confirmation/dual-control for production restore.
- **Production blocked:** No.

---

## 16. Recommended remediation order

Detailed actions are in `docs/audit/TASK-07-REMEDIATION-ROADMAP.md`. Order by severity, operational impact, security exposure, data-loss risk, and dependencies:

1. **H-01 + M-08 + L-06 (WITA boundary activation):** Add the verified Cloudflare Cron Trigger, time guard, chunked processing, failure alerts, and hosted scheduled proof.
2. **H-04 (authentication CPU on Rp0):** Measure hosted login CPU; decide and implement an owner-approved authentication fix before any release. This gates real sign-in.
3. **H-02 + H-03 + M-07 (backup/recovery):** Replace manual same-bucket unencrypted backup with the approved encrypted offsite scheduled design, incremental/retention/capacity controls, evidence inventory cross-check, empty/fresh restore runbook, and hosted restore drill; measure RPO/RTO.
4. **H-05 (offline security):** Implement or formally owner-accept device registration/revocation, 24-hour lease, and at-rest encryption.
5. **Resolve missing Must scope (M-01, M-02, M-03):** Obtain owner decisions and implement Device Master/derived counts, recurring reports, and dispatch/force-release/reassign-verifier; update scope if formally descoped.
6. **M-06 activation race:** Fix the conditional activation transaction and add a concurrent test.
7. **Remaining production hardening:** M-04 work-hour clarification, M-05 PIC validation, M-08/M-09/M-10 integrity fixes, production `wrangler.jsonc` values (D1 ID, R2 bucket, triggers, vars), monitoring/alerts, CSP/CSRF/rate-limit/header/login-enumeration fixes, CI app gate, stale labels, and hosted/browser/device verification (§14 checklist).
8. **Acceptance:** Re-audit against the same matrix and evidence before asking for a controlled deployment decision. Only the project owner may authorize deployment.

---

## 17. Final production-readiness verdict

**Verdict: A. NOT READY**

**Exact reasons:**
1. The mandatory automatic 00:00 WITA PENDING transition is not active because no Cron Trigger is configured (**H-01**); even when invoked, the job truncates at 500 candidates and marks completion (**M-08**).
2. The owner-locked daily encrypted Google Drive backup is not implemented; current backup is manual, unencrypted, same-R2-bucket, duplicates all evidence per run, has no retention, and will threaten Rp0 storage/recovery at scale (**H-02**, **H-03**, **M-07**).
3. Offline device registration/revocation, 24-hour offline authorization lease, and at-rest encryption are not implemented (**H-05**).
4. Authentication uses PBKDF2 100k inside Workers, which is at high risk of exceeding the Workers Free 10 ms CPU limit; hosted login behavior is unmeasured and could fail on the target Rp0 plan (**H-04**).
5. Several binding Must requirements are not implemented: GPS/Dashcam Device Master and derived counts (**M-01**), recurring Report Ticket generation (**M-02**), Supervisor dispatch / Superuser force release / verifier reassignment (**M-03**), and work-hour enforcement clarification (**M-04**).
6. Production configuration and operational proof are incomplete: placeholder D1 ID/local R2/Worker names, no backup or report scheduler, no hosted D1/R2/Worker/Cron test, no browser/device E2E, no production-scale restore, no CI app gate, and no alerting (**§14**, **L-09**).

**What is not the reason:** No Critical defect was found; core authorization, scope enforcement, SQL parameterization, schema constraints, lifecycle concurrency, evidence upload validation, and offline idempotency/conflict handling are credible and locally tested. This is a fixable engineering/configuration gap set, not a need for a full rewrite.

**Mandatory remediation before deployment:** Resolve every High finding (**H-01**–**H-05**) and every Must requirement gap or obtain explicit owner-approved descoping/risk acceptance; complete production configuration and hosted validation; verify backup/restore, scheduled operations, and authentication on the target plan.

**This verdict does not authorize deployment. Only the PT TPB project owner may authorize production deployment.**
