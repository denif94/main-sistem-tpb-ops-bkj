# Task 06 — Deployment Readiness Requirements (Local Preparation Only)

**Status:** Prepared for a future controlled production deployment. No production deployment, no production Cloudflare resource creation/activation, and no production migration occurred. Independent audit is NOT complete. **Technical verdict remains HOLD.**

## 1. Required environment variables

| Variable / binding | Local value | Production requirement |
|---|---|---|
| `ENVIRONMENT` | `production` in `app/wrangler.jsonc`; `development` only through explicit `npm run dev` override | Must be `production` in deployed configuration. |
| `ALLOW_DEV_AUTH_ADAPTER` | `false` in `app/wrangler.jsonc` | Must be `false`. Development headers must never authenticate production requests. |
| `DB` (D1 binding) | Local D1 `pttpb-oms-local` | Create/confirm the production D1 database and set `database_id` only in a later approved deployment step. |
| `ATTACHMENTS` (R2 binding) | Local R2 `pttpb-oms-local-attachments` | Private R2 bucket binding. Do not enable public access, public custom domain, or `r2.dev` public URL. |
| `ASSETS` (Assets binding) | `./public` | Static frontend assets. Secrets and backup files must never be placed under `public/`. |

Production secrets such as Cloudflare API tokens, deploy keys, email keys, and backup credentials must be stored in the deployment secret store, never in the repository, `wrangler.jsonc`, or logs. Task 06 did not create or read any production secret.

## 2. Cloudflare configuration

- Runtime target: Cloudflare Worker with static Assets binding (`app/wrangler.jsonc`). Cloudflare Pages is an alternative target in the programme architecture but is not configured by this repository; choosing Pages requires a separately tested build/deploy configuration.
- `compatibility_date` and `wrangler` version must stay pinned to the reviewed release (`wrangler 4.176.0` in `app/package.json`).
- No Cloudflare Cron Trigger is configured in `app/wrangler.jsonc`; scheduled jobs listed below require explicit configuration and approval.
- Do not use production preview/deploy commands in local Task 06 work. `npm run build:check` is a dry run only.

## 3. D1 database configuration

- Apply migrations in order with the migration tracker: `0001` → `0002` → `0003` → `0004` → `0005`.
- Foreign keys are enabled by D1. Historical tables use immutability triggers; do not disable triggers in production.
- Local validation passed: fresh install 106 statements, 23 tables, 38 indexes, 45 triggers; upgrade from `0001`–`0004` with synthetic rows applied `0005` in 14 statements and preserved all seeded rows.
- Migration application is **not freely reversible**; no down-migrations were implemented or tested. Recovery from a bad migration uses a verified backup restored to an isolated environment, not in-place reversal.
- Production migration procedure (future, approved change window only):
  1. Take and verify a pre-migration backup outside the change window.
  2. Record current schema fingerprint/migration state; confirm no unexpected uncommitted changes.
  3. Apply pending migrations with the approved Cloudflare migration mechanism.
  4. Run post-migration read-only checks: schema tables/indexes/triggers, foreign keys, critical record counts, and an integrity scan.
  5. Run controlled smoke checks with synthetic/test accounts; monitor logs for `backup_failure`, `restore_failure`, `data_integrity_violation`.
  6. Observe the application before resuming normal traffic.
- D1 limits to verify before deployment: free-tier daily row reads/writes and storage quota. Large restore/backup operations may exceed Worker request limits; use an approved operational export/import path for large production data.

## 4. R2 storage configuration

- Evidence and backup archives share the `ATTACHMENTS` binding in the current implementation. Backup archives live under `backups/<backupId>/` and are only accessible through Superuser-authenticated APIs or an authorized operator with bucket credentials. They are never served by the public asset handler.
- Production hardening recommendation: use a separate private R2 bucket or account-level copy for backup archives so loss/corruption of the primary evidence bucket does not destroy both copies. This is a production-only dependency and is not implemented or verified locally.
- Do not configure public bucket access, public custom domains, or public `r2.dev` links for evidence or backups.
- Verify R2 free-tier limits (storage GB-month, Class A/Class B operations) before production use. Do not rely on unlimited free storage.

## 5. Authentication configuration

- Production authentication uses D1-backed opaque sessions with hashed tokens and PBKDF2 password hashes. Development authentication (`X-Dev-*`) is rejected when `ENVIRONMENT=production` and `ALLOW_DEV_AUTH_ADAPTER=false`.
- Local Superuser bootstrap (`POST /api/v1/auth/bootstrap-superuser`) is available only in explicit development mode. Production account provisioning must use a separate approved workflow; no production bootstrap credential exists in this repository.
- Multiple Superuser accounts are supported. Roles remain: Technician, Supervisor, Manager, Superuser. Do not invent roles or permissions.
- Session cookie security relies on HTTPS in production. Configure the approved domain/cookie settings during deployment. Session expiry/idle expiry and deactivation behavior must be verified in the deployed environment.
- Location scopes govern non-Superuser access. Superuser has global access by design. Verify scope enforcement after restore with a non-Superuser account.

## 6. Migration procedure

See section 3. Use `app/scripts/validate-migrations-local.mjs` locally before any future production migration. The script is local-only and does not connect to Cloudflare.

## 7. Scheduled-job configuration

- The Task 02 WITA midnight pending job exists as code (`src/jobs/wita-boundary.js`) but no Cloudflare Cron Trigger is configured. Configure and test the trigger only in a later approved deployment.
- No automatic backup cron is implemented in this repository. The backup execution path is `POST /api/v1/admin/backups` (Superuser session) and the local test script `app/scripts/backup-restore-local.mjs`. Scheduling production backups requires an approved operator/cron mechanism outside the current Worker routes; isolate and test any future scheduler separately.

## 8. Backup schedule and retention (proposed, not activated)

| Item | Proposal | Status |
|---|---|---|
| Database + evidence backup | Daily at 02:00 WITA (or after material data changes) | Proposed; manual execution tested locally |
| Evidence/object scope | All `evidence/` objects with metadata checksums copied into `backups/<backupId>/` plus manifest and DB snapshot | Implemented and locally tested |
| Backup verification | Every created backup plus weekly re-verification | API verification tested locally |
| Daily retention | 14 days | Proposed; automatic pruning NOT implemented |
| Monthly retention | 6 months (first successful backup of each month) | Proposed; automatic pruning NOT implemented |
| Pre-change backup | Before every migration/configuration change | Proposed operational rule |
| RPO target (proposed) | ≤ 24 hours (daily backup); shorter if manual backups are run | Not proven in production |
| RTO target (proposed) | ≤ 2 hours from incident decision to restored service | Not proven in production |
| Measured local restore | Synthetic 112 rows + 6 evidence objects: backup 8–10 ms; restore + API verification 71–82 ms; last-write-to-backup-start lag 0 ms | Local in-memory measurement only; not production RPO/RTO proof |

Storage estimate: the backup archive stores a copy of evidence objects plus a JSON database snapshot. Worst-case operational photo size is bounded by the application policy (1 MB × up to 20 photos per ticket; Report PDFs up to 5 MB × 5). A rough planning example (not a production measurement): 100 tickets at 10 MB average evidence = about 1 GB primary evidence + about 1 GB backup copy, before DB snapshots. Confirm actual PT TPB volumes and free-tier limits before deployment.

Free-tier overflow behavior: Cloudflare may reject writes or throttle operations when quotas are exceeded; do not assume automatic billing or unlimited storage. No paid overage or auto-upgrade is authorized. If near limits, reduce retention manually, export a verified copy to approved company storage, or suspend non-essential operations and notify the owner. Never delete the only copy of evidence or backups to make room.

Manual recovery procedure: see `docs/operations/TASK-06-RESTORE-RUNBOOK.md` or the recovery summary in the Task 06 handover.

## 9. Recovery procedure

1. Declare an incident and stop writes/background jobs that could change data.
2. Identify the latest verified backup (`GET /api/v1/admin/backups`, then verify with `GET /api/v1/admin/backups/:backupId`). An existing backup file is NOT valid until verification succeeds.
3. Prepare an isolated fresh D1 schema by applying all migrations in order; prepare a private R2 target. Restore must target an empty database; the restore path rejects non-empty targets unless explicitly overridden by an operator script.
4. Copy the backup archive prefix (`backups/<backupId>/`) into the restore environment or make it available through the private bucket binding.
5. Run restore with explicit confirmation `confirmBackupId` equal to the backup ID. The implementation verifies manifest/object/database hashes, schema fingerprint, restores evidence objects first (with read-back hash checks), then commits database rows in one D1 batch transaction with triggers recreated before commit. On failure, stop and do not route traffic to the target.
6. Verify restored database opens, schema/migration state matches, `PRAGMA integrity_check`/`foreign_key_check` where supported, row counts match manifest, evidence hashes match restored objects, login works, location scopes are enforced, lifecycle history is present, and evidence is not publicly accessible.
7. Route traffic to the restored environment only after owner approval and verification. Preserve the old environment for forensic review; do not overwrite production data with test restores.

Local isolated restore evidence is recorded in `docs/handover/TASK-06-INTEGRATION-BACKUP-RECOVERY-TESTING-HANDOVER.md`.

## 10. Security configuration

- Backend authorization is mandatory for all protected APIs. Backup, verify, restore and integrity endpoints are Superuser-only (`/api/v1/admin/backups*`, `/api/v1/admin/integrity`). Tested locally: 401 unauthenticated, 403 for Technician/Supervisor/Manager.
- Evidence access is private and scoped; backup archive paths are not served by static assets. No public URLs are generated.
- Do not log passwords, session tokens, cookies, secrets, or unnecessary personal data. The structured logger redacts sensitive keys; logs carry timestamp, correlation ID, route group, status, and error code only.
- Verify rate limits/login lockout, session logout/expiry, account deactivation, development-auth rejection, and role boundaries in the deployed environment.
- Review CSP/security headers and cookie attributes for the final domain during deployment; local tests do not prove browser cookie behavior.
- Retain audit events indefinitely unless a formally approved retention policy says otherwise. Integrity checks never auto-delete or rewrite records.

## 11. Logging configuration

- Application logs are single-line JSON through `console.log/warn/error`: `timestamp`, `level`, `event`, `correlationId`, `method`, `route` (grouped path), `status`, `errorCode`, and safe counts. Event names include `auth_failure`, `unauthorized_access`, `ticket_transition_failure`, `evidence_upload_failure`, `sync_error`, `backup_created`, `backup_failed`, `backup_failure`, `restore_completed`, `restore_failed`, `restore_failure`, and `data_integrity_violation`.
- Use Cloudflare Workers logs/observability available on the current plan; no paid monitoring service or external log sink is added. Set an approved log retention/window during deployment.
- Correlate using the response `correlationId` and request logs. Do not enable verbose request-body logging in production.
- Print/collect operational audit history via `audit_events`; backup create/restore also write `audit_events` rows when the database is available.

## 12. Rollback and recovery considerations

- Code rollback: deploy the last approved code revision only after checking schema compatibility with the current database. No automatic code rollback mechanism is configured here.
- Schema rollback: migrations are forward-only and not tested as reversible. Restore a verified pre-change backup into an isolated environment or apply a separately reviewed corrective migration. Never assume a reverse migration exists.
- Data recovery: use verified backup restore procedure above. Do not restore test data over production.
- If a backup or restore fails, keep the failure evidence and logs, do not delete partial archive artifacts (they remain marked incomplete/invalid), and retry only after resolving the cause.

## 13. Deployment verification checklist (future approved deployment only)

- [ ] Owner approval and change window recorded; no HOLD/blocking audit findings remain.
- [ ] Production `ENVIRONMENT=production`, `ALLOW_DEV_AUTH_ADAPTER=false`; secrets are in the secret store, not repository files.
- [ ] D1 production database created/confirmed; migration order and applied version verified.
- [ ] R2 private bucket configured with no public access; backup storage option approved.
- [ ] Authentication smoke test: production login/logout/session expiry/deactivation; development headers rejected.
- [ ] Location-scope and IDOR smoke tests with synthetic accounts and records.
- [ ] Evidence upload/download test with private access; confirm no public URL.
- [ ] Backup creation, verification, and isolated restore test on production configuration using synthetic data only.
- [ ] Scheduled job/backup mechanism configured only if approved; observe first run.
- [ ] Logs show correlation IDs and no secrets; monitor for integrity violations.
- [ ] Rollback/recovery owner and contacts confirmed; restore runbook rehearsed.
- [ ] Free-tier usage and cost controls confirmed at Rp0; no paid resource activated.
- [ ] Independent project-wide audit (Task 07) completed before production reliance.
