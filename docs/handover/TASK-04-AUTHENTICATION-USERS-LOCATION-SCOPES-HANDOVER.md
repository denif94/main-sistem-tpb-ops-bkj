# Handover Report — TASK 04: Authentication, Users & Location Scopes

> **Important Status Notice:** This is a local development implementation only. It is **not** approved for production. Hosted deployment, device registration, R2 attachments, offline synchronization, production identity-provider migration, Task 05 and the final independent project-wide audit are out of scope. No independent audit has been completed. Normal engineering self-testing is reported below and is not an independent audit.

## 1. Project Identity and Authentication Architecture

| Field | Value |
|---|---|
| Company | PT Trisatria Persada Borneo (PT TPB) |
| Repository | `https://github.com/denif94/main-sistem-tpb-ops-bkj` |
| Active branch | `main` (`Arsip` is historical only and was not touched) |
| Baseline commit SHA before Task 04 | `32e0c2d740108e79686c8fcbd0d076111eedfac0` |
| Task 04 implementation commit SHA | `f045da1459108a18a1fcd2eb1455ab5d847fc7b4` |
| Environment | Local development only; Rp0; no hosted or production resources created |
| Data | Synthetic data only in tests and local smoke |

### Provider decision (owner-approved before implementation)

The repository had no approved production identity provider. Firebase Authentication Spark was an unapproved candidate only. The owner approved the following local-credential design before implementation; it is implemented behind the existing auth-adapter seam so a later provider can replace it.

- **No external identity provider and no paid service.** Credentials, sessions, and authorization live in D1 under the Worker. Recurring cost: Rp0.
- **Username + password.** Passwords are hashed with PBKDF2-HMAC-SHA256 using Web Crypto, 100,000 iterations, a random 16-byte salt per user. Only the hash, salt, and iteration count are stored in `user_credentials`. No plaintext password, token, or activation code is stored or logged.
- **First-use activation.** Superuser creates an account and issues a random single-use activation code. The code expires after 24 hours, is stored only as a SHA-256 hash, is shown once in the API/UI response, and is never written to logs. The user sets their own password at activation. A previously unused code is consumed when a new code is issued.
- **Sessions.** Login creates a 256-bit random opaque token. Only its SHA-256 hash is stored in `user_sessions`. The token is delivered as an `HttpOnly; SameSite=Strict; Path=/` cookie (with `Secure` on HTTPS) and may also be sent as `Authorization: Bearer <token>` for API clients/tests. Absolute expiry is 8 hours; idle expiry is 30 minutes; activity updates are throttled to at most one write per 60 seconds.
- **Fail-closed production mode.** `ENVIRONMENT="production"` and `ALLOW_DEV_AUTH_ADAPTER="false"` are the defaults in `wrangler.jsonc`. Client-supplied `X-Dev-*` headers, user IDs, or roles are ignored in production. Enabling the dev adapter outside `ENVIRONMENT="development"` returns `500 AUTH_CONFIG_INVALID`.
- **Development adapter.** The old `X-Dev-*` header adapter remains available only when `ENVIRONMENT=development` and `ALLOW_DEV_AUTH_ADAPTER=true` (the existing `npm run dev` script). It is clearly reported as `authSource: "DEV_ADAPTER_NON_PRODUCTION"`. Legacy dev-only header identities that have no D1 user row keep temporary global scope so Task 01–03 test personas keep working; this path is impossible in production. Real D1 users and sessions are always scope-enforced, including in development mode.
- **Local bootstrap.** `POST /api/v1/auth/bootstrap-superuser` creates the first Superuser only when `users` is empty and only in explicit development mode. It is rejected in production. Production first-Superuser provisioning must be an out-of-band controlled database operation.

## 2. User Data Model

Migration `app/migrations/0004_auth_users_location_scopes.sql` adds:

| Table | Purpose / key fields and invariants |
|---|---|
| `users` | `user_id` PK, unique case-insensitive `username`, unique immutable `auth_subject` (`local:<userId>`), optional unique `employee_number`, `display_name`, `role` (`TECHNICIAN`/`SUPERVISOR`/`MANAGER`/`SUPERUSER`), `status` (`ACTIVE`/`INACTIVE`/`SUSPENDED`), `profile_photo_ref`, `position_title`, `join_date` (`YYYY-MM-DD`), optimistic `version`, timestamps. No hard delete; identity fields immune to update. Multiple Superuser rows are ordinary data — no hardcoded identity. |
| `user_credentials` | One credential row per user: PBKDF2 `password_hash`, `password_salt`, `password_iterations`, `password_changed_at`. No delete trigger (history preserved). |
| `user_activation_codes` | `code_hash` (SHA-256), `expires_at`, `used_at`, `created_by`. Identity/expiry immutable; no delete; single-use enforced in the activation transaction. |
| `user_sessions` | `token_hash` unique, `created_at`, `last_seen_at`, `expires_at`, `idle_expires_at`, `revoked_at`, `revoke_reason`. Identity/expiry immutable; no delete; lookup index by user and token. |
| `user_location_scopes` | Effective-dated authorization: `user_id`, `work_location_id`, `valid_from`, nullable `valid_until`, `status` (`ACTIVE`/`INACTIVE`), `granted_by`, `reason_code`, `version`, timestamps. Partial unique active index per `(user_id, work_location_id)`; identity immutable; inactive rows immutable; no delete. Multiple active locations per user are supported. |
| `login_rate_limits` | Per-key failure counter/window/lock for login brute-force protection. |

Profile fields required by the Task 04 prompt (profile photo reference, employee number, title/position, assigned Work Location(s), join date, account status) are all present. Profile photo is an interim reference string; no upload/storage module exists yet.

## 3. Role and Permission Matrix

Canonical role names are preserved. Role names are not extended.

| Capability | Technician | Supervisor | Manager | Superuser |
|---|---|---|---|---|
| Sign in / logout / own profile / change own password | Yes | Yes | Yes | Yes |
| Manage users, roles, status, account activation codes, location scopes | No | No | No | Yes |
| Create/edit official Customer and Work Location Master | No | No | No | Yes |
| View Customer/Location data | Assigned active locations only | Assigned active locations only | Assigned active locations only | Global |
| Create Ticket (online) | Yes, within assigned scope | Yes, within assigned scope | Yes, within assigned scope | Yes |
| View Ticket queue / mine / history / detail / events | Within assigned scope | Within assigned scope | Within assigned scope | Global |
| Claim / release own / start / submit Pending / submit Completion | Yes, within scope | Yes, within scope | No (`403`) | Yes |
| Release another user's unstarted claim | No | Yes with reason, within scope | No | Yes |
| Verify / return Ticket | No | Selected independent Supervisor only, within scope | No | No routine override implemented (Task 02 boundary preserved) |
| Execute final Ticket cancellation | No | No | No | Yes, reason + audit |
| Request Ticket cancellation | Yes | Yes | Yes | Yes (via cancel endpoint) |
| View Batch list / detail / suggestions | Within assigned scope | Within assigned scope | Within assigned scope | Global |
| Create Batch | Yes, within scope (PIC defaults to creator) | Yes, within scope | No | Yes |
| Add/detach Ticket, Start/Return/Close Batch | Only as Batch PIC, within scope | Yes, within scope | No | Yes; non-PIC close needs override reason |
| Reassign Batch PIC | No | Yes, within scope | No | Yes |
| Cancel Batch | No | No | No | Yes, mandatory reason |

Backend enforcement is authoritative. `GET /api/v1/me` and `GET /api/v1/auth/session` return capability summaries for UI visibility only. Every route and repository re-evaluates role, active account state, effective location scope, and entity relationship (claim/execution owner, selected verifier, Batch PIC) server-side.

**Superuser notes:** multiple Superuser accounts work and are tested. A Superuser cannot change their own role or account status (prevents self-escalation and accidental self-lockout). A guard also refuses to remove the last `ACTIVE` Superuser when another Superuser attempts it. Superuser has global scope (`scopeAll: true`). Superuser permissions are ordinary backend checks; there is no hidden bypass.

## 4. Location Scope Rules

- Permitted locations come from trusted server-side `user_location_scopes` rows where `status = 'ACTIVE'`, `valid_from <= now`, and (`valid_until IS NULL OR valid_until > now`). Effective scope is re-evaluated on each authenticated request; an expired or revoked scope grants nothing.
- A frontend-supplied location ID or Customer ID is never accepted as proof of authorization.
- **Superuser** has global access. **Technician, Supervisor, and Manager** are limited to assigned active locations. Role alone never grants global access. Manager/Supervisor global access is therefore not automatic and remains unimplemented without explicit approval.
- **Customer visibility:** a non-Superuser can see a Customer only when at least one accessible Work Location belongs to that Customer. Customer detail/location lists are filtered to accessible locations; search, total counts, and pagination use the same filter.
- **Location detail:** accessible location IDs only; other IDs return `404 LOCATION_NOT_FOUND`.
- **Tickets:** queue, My Work, Closed/History (including search and pagination/counts), detail, events, and all commands require the Ticket's exact Work Location to be in scope. Report Tickets have no Work Location, so they are scoped by Customer scope (accessible when the actor has an effective scope for any Work Location under that Ticket's Customer). Out-of-scope Ticket IDs return `404 TICKET_NOT_FOUND` to avoid information leakage; write commands check scope before version/state checks.
- **Ticket creation:** Operational requires an accessible Work Location (and Customer); Report requires Customer scope. Out-of-scope create returns `404` on the referenced Customer/Location.
- **Batches:** list, detail, suggestions, create, and all commands are restricted by the Batch's exact Work Location. Out-of-scope Batch IDs return `404 BATCH_NOT_FOUND`; out-of-scope suggestion source IDs return `404`. Adding Tickets to a Batch still re-validates exact Customer + Work Location eligibility, so a Batch cannot be used to cross scope boundaries.
- **Batch membership vs execution:** membership never grants Ticket claim/start/execute rights; Ticket-level ownership and auth checks remain unchanged.
- **Error hygiene:** out-of-scope resources are reported as not found with the same message as missing records; SQL/internal details are not returned.

## 5. Session and Credential Security

- PBKDF2-HMAC-SHA256 (Web Crypto), per-user random salt, 100,000 iterations; verification compares derived hashes in a length-checked constant-time loop. `user_credentials` never stores plaintext.
- Opaque session token: 32 random bytes from `crypto.getRandomValues`, hashed with SHA-256 before storage (`token_hash`). Password change revokes all other sessions for the user; logout revokes the current session; deactivation/suspension via admin API revokes all active sessions in the same transaction.
- Session lifetime: 8-hour absolute expiry, 30-minute idle expiry; `expires_at` and `idle_expires_at` are immutable after insert (revocation fields remain mutable). Invalid, revoked, expired, idle-expired, and unknown tokens are rejected with `401 UNAUTHENTICATED`.
- Login brute-force protection: failed attempts are counted in `login_rate_limits` per username (15-minute window, lock for 15 minutes after 5 failures) and additionally per `CF-Connecting-IP` when present. Locked accounts return `429 TOO_MANY_ATTEMPTS`. Successful login clears the counters.
- Generic errors for unknown username and wrong password (`401 INVALID_CREDENTIALS`). Inactive/suspended accounts reject with `403 ACCOUNT_INACTIVE`. Accounts without a credential reject with `403 ACCOUNT_NOT_ACTIVATED`.
- Activation codes: random 80-bit hex code formatted `XXXX-XXXX-XXXX-XXXX-XXXX`, 24-hour expiry, single-use, stored only as SHA-256 hash, never logged. Password activation validates a minimum policy (8–128 chars, at least one letter and one number, not equal to username).
- No password, session token, or activation code is written to logs or error messages. The activation code is returned once to the Superuser in the issue response; the UI displays it once with a warning.
- Cookie attributes: `HttpOnly`, `SameSite=Strict`, `Path=/`, and `Secure` on HTTPS. `Cache-Control: no-store` and existing security headers remain on API responses.

## 6. API Endpoints and Authorization Behavior

Authentication endpoints return the standard `{ data }` / `{ error: { code, message, fieldErrors? } }` envelope; Ticket/Batch command endpoints keep their existing canonical flat error contract.

| Method & path | Purpose / authorization |
|---|---|
| `POST /api/v1/auth/login` | Validate username/password with rate limiting; create session; set cookie; returns own profile and capabilities. |
| `POST /api/v1/auth/logout` | Revoke current session token (if any), clear cookie, audit logout. |
| `GET /api/v1/auth/session` | Authenticated own profile + capability summary. |
| `POST /api/v1/auth/activate` | Username + single-use activation code + new password; sets credential and consumes code. |
| `POST /api/v1/auth/change-password` | Authenticated session; verifies current password, updates hash, revokes other sessions. |
| `POST /api/v1/auth/bootstrap-superuser` | Development-only first Superuser creation when `users` is empty; rejected in production. |
| `GET /api/v1/me` | Extended with username, profile fields, assigned locations, `canManageUsers`, `authSource`; now resolves D1 sessions in every mode. |
| `GET /api/v1/admin/users` | Superuser only. Filters `q`, `status`, `role`, `limit`, `offset`; returns safe user summaries and active scope counts. |
| `POST /api/v1/admin/users` | Superuser only. Creates user profile; optional `workLocationIds` creates scopes atomically with audit. No password accepted here. |
| `GET /api/v1/admin/users/{userId}` | Superuser only. Profile, credential status (no hash), active scopes and scope history. |
| `PATCH /api/v1/admin/users/{userId}` | Superuser only. Edits profile/role/status with `expectedVersion`; blocks own role/status change and last-Superuser removal; deactivation revokes sessions. |
| `PUT /api/v1/admin/users/{userId}/location-scopes` | Superuser only. Replaces active scope set: adds missing scopes, marks removed scopes `INACTIVE` with `valid_until`; preserves history; audits each change. |
| `POST /api/v1/admin/users/{userId}/activation-code` | Superuser only. Issues random single-use 24-hour code; returns plaintext once; invalidates earlier unused codes; audit excludes the code. |
| `DELETE /api/v1/admin/users/{userId}` | `405 USER_HARD_DELETE_FORBIDDEN`. |
| All Task 01 Customer/Location endpoints | Existing Superuser-only writes preserved; reads are now location-scoped for non-Superusers. |
| All Task 02 Ticket endpoints | Existing lifecycle rules and error contracts preserved; reads, queue/history/search/pagination, detail/events, create, and all commands are location-scoped. `/api/v1/supervisors` merges active D1 Supervisors and, only in development mode, the static synthetic list. |
| All Task 03 Batch endpoints | Existing lifecycle/PIC/close rules preserved; list, detail, suggestions, create, and commands are location-scoped. |

## 7. Frontend Changes

Integrated into the existing vanilla ES-module SPA with existing styling conventions and English text; no unrelated redesign:

- **Sign In / Activate** (`#/login`): username/password login, activation form with username, activation code, and new password, inline errors/messages.
- **Session banner**: shows signed-in display name, role, and scope summary; Logout button; dev role switcher remains only in explicit development mode. Navigation shows `Users` only for Superusers, `Profile` when signed in, and `Login` otherwise.
- **My Profile** (`#/profile`): own profile photo reference, employee number, title, join date, status, role, assigned locations; change-password form. No self-edit of role/scope/status.
- **Users** (`#/admin/users`): Superuser-only list with search/role/status filter, desktop table/mobile cards; explicit Access Denied state for other roles.
- **Create/Edit User** (`#/admin/users/new`, `#/admin/users/:id/edit`): profile fields, role/status selects, Work Location assignment checkboxes on create, reason field; edit keeps username read-only and cannot change scopes.
- **User Detail** (`#/admin/users/:id`): profile and credential status, Work Location access checkboxes with reason and audit history table, Issue Activation Code (shown once), Deactivate/Reactivate, Edit link.
- **Access-denied states** for Superuser-only pages; frontend visibility is not a security boundary.
- `api.js` adds auth, profile/password, and admin user/scope client methods; `user-validation.js` adds role labels and client-side user form validation; `styles.css` adds small auth/checkbox/form-error classes. All dynamic values are HTML-escaped.

## 8. Database Changes and Migrations

- New migration: `app/migrations/0004_auth_users_location_scopes.sql` (23 SQL statements/commands applied locally after `0001`, `0002`, `0003`). No Task 01–03 table or column was altered.
- Tables: `users`, `user_credentials`, `user_activation_codes`, `user_sessions`, `user_location_scopes`, `login_rate_limits` with foreign keys, CHECK constraints, unique constraints, partial unique active-scope index, and lookup indexes.
- Triggers: user hard-delete block, user identity immutability; credential delete block; activation-code immutability/delete block; session immutability/delete block; location-scope delete block, identity immutability, and inactive-row immutability.
- All SQL is parameterized. Multi-row changes (user create + scopes, user update + session revocation, activation, password change, scope replacement) use `DB.batch()` transactions. Login/session paths avoid unnecessary writes; session activity updates are throttled.
- `app/test/setup.js` now loads migrations `0001`–`0004`.

## 9. Integration with Tasks 01–03

- **Task 01:** Customer/Location writes remain Superuser-only; data, PIC history, audit, and archive behavior are unchanged. Reads now filter Customers and Work Locations by effective location scope, and direct out-of-scope IDs return not-found.
- **Task 02:** Ticket lifecycle, numbering, claim/execution separation, WITA boundary job, verification separation, cancellation rules, and command/idempotency contracts are unchanged. Development identity assumptions were replaced in production by D1 sessions; every Ticket read and command now checks scope. Verifier eligibility accepts active D1 Supervisors in addition to the development-only static list.
- **Task 03:** Batch lifecycle, PIC/default PIC, eligibility, close guards, suggestions, and "membership never grants execution rights" are unchanged. Batch reads, suggestions, create, and commands now check exact Work Location scope.
- Regression proof: all Task 01 (36), Task 02 (32), and Task 03 (31) tests still pass, plus the new Task 04 tests.

## 10. Tests Executed and Actual Results

All commands were executed locally in this workspace after the final code edits.

| Command | Actual result | Notes |
|---|---|---|
| `cd app && npx vitest run` | **PASS** | 18 test files passed, **119/119 tests passed**. Task 01 regression 36/36; Task 02 regression 32/32; Task 03 regression 31/31; new Task 04 20/20 (`auth.test.js` 8, `users.test.js` 4, `scopes.test.js` 2, `auth-frontend.test.js` 6). |
| `cd app && npm run build:check` | **PASS** | `wrangler deploy --dry-run --outdir=.wrangler/dry-run`; 26 asset files; Worker bundle 314.04 KiB / gzip 55.68 KiB; D1 + ASSETS bindings; `ENVIRONMENT="production"`, `ALLOW_DEV_AUTH_ADAPTER="false"`. No deployment occurred. |
| `cd app && npm run db:migrate:local` | **PASS** | Applied `0004_auth_users_location_scopes.sql` to local D1 (`23 commands executed successfully`). |
| `python3 scripts/validate_pttpb_docs.py` | **PASS** | `PT TPB documentation validation PASS: 10 required documents and all invariant checks.` |
| Local dev smoke (`npm run dev -- --port 8798`, then stopped) | **PASS** | `/api/v1/health` 200; `/api/v1/auth-mode` reported dev adapter; `bootstrap-superuser` 201; synthetic superuser login 200 with cookie; `/api/v1/me` 200 with `authSource: "SESSION"`; logout 200; `/api/v1/me` after logout 401; `/` contains `nav-users`. Process stopped and port closed. |
| Real browser click-through / Playwright E2E | **NOT RUN** | Frontend rendering, escaping, validation, API client, and served HTML/CSS are covered by Vitest; no live browser interaction was executed. |
| Independent audit | **NOT RUN** | The independent project-wide audit is planned after the planned modules are complete. This report is engineering self-testing. |
| Cloudflare hosted D1/R2/Cron, production auth security | **NOT RUN / NOT DEPLOYED** | No hosted resource or production deployment was created. |

Task 04 coverage: valid/invalid login, inactive account rejection, session absolute/idle expiry, logout revocation, production dev-bypass rejection, unsafe config rejection, rate limiting, activation code single-use/expiry/hash/hash-only storage, password change and other-session revocation, authorized user create/edit/role/deactivate, non-Superuser rejection, self role/status escalation block, scope grant/revoke history, multiple Superusers, historical user references, hard-delete block, assigned vs unassigned location access, direct ID manipulation, search/pagination scope hiding, ticket/batch/suggestion scope, out-of-scope write rejection before version, expired scope denial, cross-location role matrix, Manager read-only within scope, Batch membership not claiming Ticket, Report Ticket customer scoping, frontend access-denied/rendering/escaping, and full Task 01–03 regression.

## 11. Known Limitations and Unresolved Decisions

Known limitations:

1. **No device registration/session-device binding:** canonical one-active-device-per-user policy, device revocation, and physical Android decisions are deferred. Current sessions are cookie/token based; stealable bearer tokens remain a bearer-token risk. Device registration is a dependency for Task 05+ and security hardening.
2. **No email/SMS automation:** Superuser must deliver activation codes manually through an approved private channel. No self-service password reset; recovery is a Superuser-issued new activation code. No MFA/TOTP.
3. **Profile photo is a reference string only:** no upload/storage/R2 attachment integration.
4. **Development adapter legacy identities:** in explicit development mode only, `X-Dev-*` users with no D1 row keep global dev scope for backward-compatible Task 01–03 testing. Production never enables this adapter; tests also cover real D1 users with enforced scopes under production configuration.
5. **No user hard delete:** intentional; deactivate/suspend instead. Username, user ID, and auth subject are immutable.
6. **Admin UI is functional but minimal:** user list uses bounded pages without a load-more control (default 50, max 100), and profile/password flows are simple forms.
7. **Rate-limit rows are not auto-cleaned:** old `login_rate_limits` rows remain until the next attempt/success clears or overwrites them. Low volume but quota cleanup can be added later.
8. **CSRF defense is SameSite=Strict cookie + JSON-only APIs:** no explicit Origin/CSRF token middleware yet; recommended before production use.
9. **Session policy values (8 h absolute, 30 min idle, 5 failures/15 min lock) are implementation defaults** and are not frozen owner decisions.
10. **No hosted proof, browser E2E, or independent audit.** HOLD verdict remains.

Unresolved business/design decisions (documented, not invented):

- Authority for cross-location (global) access for Supervisor or Manager beyond assigned scopes (currently only Superuser is global).
- Report Ticket scoping rule: implemented as "Customer accessible when the actor has any effective scope for a Work Location under that Customer". Confirm whether a dedicated Customer-level scope is required instead.
- Whether one user may hold multiple roles (currently one role per user, per existing canonical assumption) and whether username must be an email address.
- Password policy strength, MFA requirement, and formal session expiry/rate-limit values.
- Whether profile photo should be a stored upload and its retention policy.
- Whether Superuser user-list access should be extended to read-only Supervisor/Manager directories (currently only Superuser; authenticated actors can still read the active Supervisor list for verifier selection).
- Device registration/session revocation policy and offline lease binding (later task).
- Required reason text vs optional reason for all admin user/role/scope changes (currently optional audit reason).

## 12. Files Changed

Created:

- `app/migrations/0004_auth_users_location_scopes.sql`
- `app/src/auth/password.js`
- `app/src/auth/session.js`
- `app/src/db/user-repository.js`
- `app/src/lib/user-validation.js`
- `app/src/routes/auth.js`
- `app/src/routes/users.js`
- `app/public/js/user-validation.js`
- `app/public/js/views/login.js`
- `app/public/js/views/profile.js`
- `app/public/js/views/user-list.js`
- `app/public/js/views/user-form.js`
- `app/public/js/views/user-detail.js`
- `app/public/js/views/user-locations.js`
- `app/test/auth-helpers.js`
- `app/test/auth.test.js`
- `app/test/users.test.js`
- `app/test/scopes.test.js`
- `app/test/auth-frontend.test.js`
- `docs/handover/TASK-04-AUTHENTICATION-USERS-LOCATION-SCOPES-HANDOVER.md`

Modified:

- `app/src/auth/authorization.js` (local credential/session mode, session resolution, scope helpers, capability summaries)
- `app/src/lib/errors.js` (Task 04 error codes and database error mappings)
- `app/src/index.js` (auth and admin user routes; `/me` profile/capability extension; `/api/v1/auth-mode` metadata)
- `app/src/db/customer-repository.js`, `app/src/db/location-repository.js` (scope filtering)
- `app/src/db/ticket-repository.js`, `app/src/routes/tickets.js` (scope enforcement, DB Supervisor eligibility, scoped lists/detail/events)
- `app/src/db/batch-repository.js`, `app/src/routes/batches.js` (scope enforcement on list/detail/suggestions/create/commands)
- `app/src/routes/customers.js`, `app/src/routes/locations.js` (scope checks on reads)
- `app/public/index.html` (Users/Profile/Login navigation, footer)
- `app/public/js/app.js` (session flow, login/logout, profile/users routes, nav visibility, access-denied handling)
- `app/public/js/api.js` (auth and admin user client methods)
- `app/public/styles.css` (small auth/user-form styles)
- `app/test/setup.js` (loads migration 0004)
- `app/README.md`, `app/package.json` (Tasks 01–04 documentation)
- `docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md` (Task 04 local evidence rows; HOLD verdict retained)

Not modified: canonical specification documents other than the handover and evidence register above; `poc/poc-01/`; KKH; Git history.

## 13. Commit SHA

- Baseline before Task 04: `32e0c2d740108e79686c8fcbd0d076111eedfac0`.
- Task 04 implementation commit: `f045da1459108a18a1fcd2eb1455ab5d847fc7b4` (`feat(auth-users-scopes): implement authentication, user management and location scopes`).
- This handover SHA update is the follow-up documentation-only commit; the final remote `main` tip is verified with `git ls-remote origin refs/heads/main`.
- No force push, no history rewrite, no new branch, no `Arsip` usage.

## 14. Instructions and Dependencies for the Next Task

1. Verify `git branch`, `git rev-parse HEAD`, `git status`, and `git log -n 5` against remote `main`.
2. Read this handover, `docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md`, `docs/security/PERMISSION-MATRIX-v2.0.md`, and `AI-START-HERE.md` before starting Task 05.
3. Run `cd app && npx vitest run`, `npm run build:check`, and `npm run db:migrate:local` independently before changing code.
4. For a new local database: apply migrations `0001`–`0004`; create the first Superuser through `POST /api/v1/auth/bootstrap-superuser` in explicit development mode or through controlled out-of-band provisioning; then sign in and create other accounts with activation codes.
5. Future modules that read Customer/Location/Ticket/Batch data must use the shared scope helpers (`scopeFilter`, `canAccessLocation`, `canAccessCustomer`, `isTicketRowInScope`, `buildTicketScopeSql`, `buildBatchScopeSql`) or equivalent backend guards; never trust client-supplied location/role/user IDs.
6. Device registration/revocation and session-device binding are the natural next security dependency if requested by a later task; offline sync and R2 attachments remain separate modules.
7. Do not deploy production resources, enable paid services, modify KKH, or run an independent audit unless separately authorized. No Task 05 work was started.
