# Task 10 — Operational and Deployment Readiness (P0-7 / WP-7)

**Status:** Prepared documentation only. No production deployment occurred. No Cloudflare Worker, D1 database, R2 bucket, Cron Trigger, Pages project, or Google Drive integration was created or modified.

## 1. Production configuration requirements and placeholders

Use a separate production configuration derived from `app/wrangler.jsonc`; do not reuse local placeholder IDs or dev flags.

| Item | Production requirement |
|---|---|
| Worker name/route | Owner-approved production name and custom domain; currently placeholder |
| D1 binding `DB` | Production D1 database ID and name; placeholder in repo must be replaced only in authorized deployment config |
| R2 binding `ATTACHMENTS` | Private production bucket; no public bucket/URL; placeholder must be replaced |
| `ENVIRONMENT` | `production` |
| `ALLOW_DEV_AUTH_ADAPTER` | `false` |
| Cron trigger | `0 16 * * *` UTC = 00:00 WITA daily; already in `wrangler.jsonc`, activation only on authorized deploy |
| Static assets | Worker Static Assets serving `public/`; `_headers` applied |
| Observability | Worker logs enabled; confirm Rp0 allowance |
| Secrets/variables | No secrets committed; backup/Google Drive credentials and key-management values must be delivered by owner-approved secret mechanism outside Git |

No environment variable or secret value is invented by this task.

## 2. Migration and deployment procedure

1. Confirm clean `main` at the reviewed commit and required owner authorization.
2. Back up first: create and verify a backup of the current production database/evidence before any schema change.
3. Review migrations in order `0001` through `0006_task10_remediation.sql`; `0006` adds `attachments.execution_id` and `api_rate_limits`. No down migrations exist.
4. Preview migrations locally/authorized staging with `wrangler d1 migrations list DB --remote` and apply with the approved Wrangler command after owner approval.
5. Build and test: in `app/`, run migration validation, full Vitest, `wrangler deploy --dry-run`, local backup/restore and integrity scripts.
6. Deploy Worker with explicit owner authorization; verify Cron trigger and assets.
7. Run smoke checks below. If any check fails, stop and use backup-first rollback/forward-fix.

## 3. Superuser bootstrap procedure

- Development/local only: `POST /api/v1/auth/bootstrap-superuser` works when no users exist and only with `ENVIRONMENT=development` and `ALLOW_DEV_AUTH_ADAPTER=true`.
- Production: this endpoint is disabled. Bootstrap must follow the owner-approved administrative procedure using a controlled one-time account creation/activation path; do not enable the dev adapter in production and do not hardcode credentials. The exact production bootstrap mechanism requires owner decision and is an unresolved operational item.
- After first Superuser access: issue single-use 24-hour activation codes for other users, create Work Location scopes, verify no default/synthetic accounts remain.

## 4. Smoke-test checklist (authorized staging/production after deploy)

1. `GET /api/v1/health` returns 200 and `GET /api/v1/auth-mode` reports `LOCAL_CREDENTIAL_SESSION`, `devAdapterEnabled: false`.
2. Security headers present on API and static assets: CSP, HSTS, Permissions-Policy, X-Content-Type-Options, X-Frame-Options, Referrer-Policy.
3. Unauthenticated protected request returns 401; development headers are ignored.
4. Superuser login succeeds; wrong password returns generic invalid credentials; cross-origin POST is rejected `CSRF_ORIGIN_REJECTED`.
5. Customer/Location create/list/detail work within scope; non-Superuser cannot manage master data.
6. Ticket create → claim/dispatch → start → evidence upload → six work stages → completion → verification works on synthetic data.
7. Batch create validates PIC (active, eligible, in-scope or Superuser global policy); dispatch/force-release/reassign-verifier commands enforce roles/reasons/independence.
8. Backup create + verify returns `VERIFIED`; isolated restore drill passes; integrity scan has no confirmed corruption.
9. Scheduler: verify Cron trigger exists and, at 00:00 WITA, `scheduler_runs` completes with zero remaining and expected events/audits/receipts. Hosted Cron delivery remains unverified until authorization exists.
10. Rate-limit 429 behavior and no sensitive data in logs.

## 5. Authentication-mode verification

- Production must be `LOCAL_CREDENTIAL_SESSION` with `productionSecurityApproved` still false until Task 11/owner sign-off.
- `ALLOW_DEV_AUTH_ADAPTER=true` with non-development environment must return `500 AUTH_CONFIG_INVALID`.
- PBKDF2 remains 100,000 iterations; hosted Free CPU measurement (WP-1) is not authorized/performed, so do not reduce iterations or claim auth CPU compliance.

## 6. Monitoring and alerting requirements

See `CLOUDFLARE-PLAN-LIMITS-AND-COST-ALERTS.md` and `BACKUP-MONITORING-AND-RESTORE-RUNBOOK.md`. Minimum: Worker errors, auth failures/CPU, scheduler missed/failed runs, backup verify failures, integrity findings, D1/R2 quota thresholds, Rp0 no-silent-upgrade.

## 7. Backup-first recovery and rollback / forward-fix

- Always create and verify a backup before deployment/migration.
- Prefer forward-fix; no down migrations exist.
- Rollback: restore the verified backup into a fresh isolated database and private bucket per the runbook, validate integrity/FK/row counts, then authorized cutover. Preserve the failed environment for diagnosis.
- Never delete unsynchronized/offline evidence or audit history to recover a deployment.

## 8. Staging verification requirements

Before production, owner-authorized staging must verify: hosted D1 migrations fresh/upgrade (including 0006), R2 private evidence behavior, Worker Static Assets headers, Cron delivery/time guard at 00:00 WITA, auth CPU on Free plan, backup/restore (and later Google Drive offsite backup when authorized), real-browser/device offline tests, and monitoring alerts. Staging access was not available in Task 10.

## 9. Owner authorizations still required

1. Hosted Cloudflare test/staging account access for WP-1 CPU measurement and scheduler deployment verification.
2. Google Drive destination authorization, application-layer encryption key-management decision, and offsite backup credentials (WP-2 / P0-3). Full encrypted offsite backup and retention/5-year capacity are not complete.
3. Offline device/browser support and key-protection policy; real-browser/device test environment (WP-3 / P0-4).
4. M-04 work-hour enforcement interpretation (block vs guidance; allowed commands during 18:00–06:00 WITA).
5. Scope confirmation/implementation authorization for Device Master (M-01), recurring Report Tickets (M-02), and Batch photo attachment migration (M-10); these remain unresolved in Task 10.
6. Production bootstrap procedure, production resource creation, production deployment, and acceptance of any residual risks.
