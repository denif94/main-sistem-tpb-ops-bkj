# Cloudflare Plan Limits, Resource Usage and Rp0 Cost Alerts (I-01)

**Status:** Operational guidance. No paid plan, subscription, or paid dependency is authorized. This document does not claim hosted plan verification was performed in Task 10.

## Rp0 guardrails

- Recurring mandatory cost remains **Rp0**. Do not enable paid Workers plans, paid D1, paid R2 storage operations, Logpush, external identity providers, email/SMS automation, or paid monitoring from this documentation.
- Cloudflare free-tier limits can change. Verify current limits in the Cloudflare dashboard before production activation; do not assume a limit from memory.
- Never delete evidence or audit records to recover quota. Stop writes, degrade safely, and escalate to the owner.

## Resource usage to monitor

| Resource | Application use | Practical Rp0 monitoring |
|---|---|---|
| Workers requests | API, static assets, cron invocations | Dashboard Workers metrics; watch daily request spikes and 4xx/5xx bursts |
| Workers CPU | Authentication PBKDF2, JSON handling, integrity scan | Watch CPU time and Error 1102; measure in an authorized staging account before production |
| D1 rows read/written | Ticket/batch/evidence metadata, backups snapshot reads | Track query volume; integrity/backup scans are the largest read operations; keep list endpoints bounded |
| D1 storage | Metadata, audit events, rate-limit ledger, scheduler runs | Track database size growth; retention/archival requires owner approval |
| R2 Class A/B operations | Evidence uploads/downloads, backups, archive verification | Backup creation copies evidence objects and reads them back; schedule outside peak use and keep bounded |
| R2 storage | Evidence plus backup archive copies | Each backup duplicates evidence objects; deduplication/offsite Google Drive design is still required by P0-3 |
| Cron triggers | One daily `0 16 * * *` UTC trigger | Watch failed/missed runs; cron is free but failure has operational impact |
| Logs/Observability | Structured application logs | Confirm free allowance; do not add paid Logpush or paid analytics |

## Recommended alerts (configure only after owner authorizes Cloudflare account work)

1. Worker error rate above a small threshold for 5 minutes.
2. Authentication 5xx or Error 1102 occurrences.
3. D1/R2 usage approaching 70% and 85% of the current free allowance; alert before exhaustion.
4. Daily scheduled-job absence or failure (verify a `WITA_DAY_BOUNDARY_PENDING` row and completion log each WITA date).
5. Backup failure, incomplete backup manifest, or verification failure; see `BACKUP-MONITORING-AND-RESTORE-RUNBOOK.md`.
6. Integrity scan non-zero confirmed corruption or recoverable finding count.

## Quota exhaustion behavior

- **R2 quota warning:** pause non-essential backup creation, preserve existing backups/evidence, alert owner; do not delete evidence. Offsite backup and capacity planning remain unresolved until P0-3 owner authorization.
- **D1 quota warning:** reduce polling/integrity scans, preserve writes required by active operations, escalate. No automatic paid upgrade.
- **Workers CPU/request limit:** inspect `wita_boundary_run_failed` and auth errors; do not quietly reduce PBKDF2 iterations without approved security review.

## Unresolved owner decisions

- Plan tier confirmation and account-level alert contacts.
- Backup capacity forecast for five-year retention and whether free storage is sufficient.
- Authorized hosted staging account for CPU/quota measurement (WP-1 remains blocked).
