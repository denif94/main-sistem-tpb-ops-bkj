# Backup Monitoring and Restore Runbook (I-03)

**Scope:** Current private backup implementation (Task 06 plus Task 10 M-07 verification improvements). The owner-approved encrypted Google Drive offsite backup (WP-2 / P0-3) is **not implemented** because Google Drive authorization and a key-management decision are not available. Same-bucket R2 remains a local/private snapshot mechanism only and must not be described as the required offsite backup.

## 1. Current backup behavior

- `POST /api/v1/admin/backups` (Superuser only) writes `backups/<backupId>/database.json`, evidence object copies under `backups/<backupId>/objects/evidence/...`, and `manifest.json` into the private `ATTACHMENTS` R2 binding.
- The manifest records database schema fingerprint, migration files, row counts, object keys, archive keys, byte sizes, and SHA-256 hashes, plus a manifest checksum.
- `GET /api/v1/admin/backups/:backupId` verifies the manifest checksum, database snapshot hash/size, row counts, schema fingerprint, every archived object hash/size, active attachment metadata against manifest objects, and unmanifested objects in the backup prefix.
- `POST /api/v1/admin/backups/:backupId/restore` requires `confirmBackupId`, verifies first, requires a fresh/empty target database with matching schema, restores evidence objects with read-back hash checks, restores database rows in dependency order, then checks FK/integrity (where supported) and row counts.

## 2. Monitoring

- Alert on any non-`VERIFIED` backup status (`INCOMPLETE`, `INVALID`) and any backup creation 5xx.
- Record `backup_created` logs (`backupId`, rows, object count/bytes) and `audit_events` `BACKUP_CREATED`.
- After each backup run, call the verify endpoint and require `valid: true`. Treat `BACKUP_INCOMPLETE`, `BACKUP_INVALID`, hash mismatch, missing attachment object, or unmanifested archive object as an incident.
- Run `GET /api/v1/admin/integrity` periodically and alert on `confirmed_corruption` or `recoverable_inconsistency` findings, including `ATTACHMENT_OBJECT_MISSING`, `BACKUP_OBJECT_ARTIFACT_MISSING`, `BACKUP_MANIFEST_MISSING`, and `ATTACHMENT_EXECUTION_INVALID`.
- No paid monitoring service is authorized. Use Cloudflare observability/logs and Superuser scripts/checks compatible with Rp0.

## 3. Restore drill (isolated fresh database)

1. Obtain owner/incident authorization and freeze writes to the target environment.
2. Create a **fresh isolated** D1 database and empty private R2 bucket/binding; never restore over a non-empty database unless an explicit owner-approved exception exists.
3. Apply all migrations in order so the schema fingerprint matches the backup. Check `database.schema.migrationFiles` includes `0006_task10_remediation.sql`.
4. Configure a temporary runtime pointing at the fresh database/bucket; keep production credentials out of files/logs.
5. Call restore with `confirmBackupId` equal to the backup ID.
6. Verify the restore response `restored: true`, `postRestoreIntegrity: "ok"`, and matching row counts.
7. Run the integrity scan against the restored environment; require zero confirmed corruption/recoverable findings. Run smoke checks: auth-mode, Superuser login, customer/ticket list, attachment content access for synthetic authorized user, backup verify.
8. Record backup ID, schema fingerprint, row/object counts, duration (RTO), backup age at restore (RPO), findings, and operator. Remove synthetic/temporary resources only with owner authorization.

## 4. Failure handling

- **Incomplete backup / missing manifest:** do not restore. Create a new backup after fixing storage. Keep incomplete archive for diagnosis; do not delete evidence.
- **Corrupt archive / hash mismatch:** do not restore. Quarantine the backup prefix (owner-authorized), select the last `VERIFIED` backup, and escalate.
- **Restore target not empty or schema mismatch:** stop. Create a fresh target or apply migrations; do not use `allowNonEmpty` without written owner approval.
- **Post-restore FK/integrity/row-count failure:** do not cut over. The restore API returns `RESTORE_VERIFICATION_FAILED`; keep the failed target isolated, preserve logs, and retry in another fresh database.
- **Quota warning:** stop new backup jobs, preserve existing backups, alert owner; never delete evidence or audit history.

## 5. Cutover and rollback / forward-fix

- Back up first. Prefer forward-fix for application defects because no down migrations exist.
- Rollback database by cutting over to a verified restored fresh database using an authorized configuration change; preserve the failed environment for investigation.
- Because this repository has no deployed production resources, no production restore drill, RPO/RTO measurement, or offsite Google Drive backup has been verified. These remain required before production reliance.
