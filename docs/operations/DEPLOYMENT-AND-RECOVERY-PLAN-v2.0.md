# Deployment, Backup and Recovery Plan v2.0 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-OPS-002 |
| Version | 2.0 |
| Status | Operations design draft; real restore proof not yet available |
| Depends on | Architecture v2.0; Security Threat Model; POC v2.0 |
| Build authorization | Not granted |

## 1. Operating constraints

- Mandatory recurring service cost remains Rp0.
- No automatic upgrade, paid overage, paid fallback or billing-linked service without owner approval.
- KKH remains independent.
- No production deployment or migration is authorized by this plan.
- Synthetic data only in preparation tests.
- Backup is not considered valid until isolated restore and integrity verification pass.

## 2. Environment separation

Required environments:
1. Local development and test (synthetic data only).
2. Isolated provider sandbox (synthetic data only; narrow tests after local pass).
3. Staging (separate credentials/resources and masked/approved data only).
4. Production (only after owner approval, security review and recovery proof).

No production secret, database, object store or identity project may be reused by local POC.

## 3. Release sequence after future build authorization

1. Review approved commit and dependency/security scan.
2. Verify no secret or production data in build artifacts.
3. Confirm backup and current restore-verification status.
4. Apply backward-compatible migration in staging.
5. Run migration validation and API/security/concurrency tests.
6. Run offline browser and physical Android tests.
7. Validate quota headroom and feature flags.
8. Obtain Superuser/owner go/no-go.
9. Deploy immutable version.
10. Run bounded smoke tests.
11. Monitor errors, quota, sync backlog, attachment integrity and audit.
12. Record release ID, commit SHA, migration IDs, approver and result.

Production routes and scheduled jobs must default disabled until configuration and tests are explicitly approved.

## 4. Backup design requirements

A backup set must include or reference:
- canonical relational data;
- schema/migration version;
- configuration and feature-flag state;
- audit events;
- command receipt details and permanent idempotency tombstones;
- attachment inventory and object checksums;
- report schedule versions and period generation records;
- manifest and encryption metadata.

Current owner constraints:
- Daily external backup to Google Drive or another approved company-controlled destination.
- Command receipt detail retention: 30 days; permanent idempotency tombstones.
- Data compaction only when a backup is recent (<48h), marked RESTORE_VERIFIED, and newer than the receipt to be compacted.

A database-only backup is incomplete if evidence objects, encryption metadata or indexes are required to restore business records.

## 5. Restore procedure

1. Declare incident; record scope, severity, start time and accountable Superuser.
2. Restrict affected writes if continued operation risks further corruption.
3. Preserve current database, audit logs, object inventory and surviving evidence.
4. Select last known-good backup and calculate expected RPO.
5. Verify manifest, checksums, encryption keys and destination access.
6. Restore into isolated recovery environment.
7. Validate schema, referential integrity, Customer/Location links, device identity, Ticket/claim/execution/Batch states, audit continuity and receipts.
8. Restore or reconnect private evidence objects and verify content hashes.
9. Reconcile post-backup commands using receipts, sync event IDs and preserved local conflicts.
10. Test authentication, scope, Ticket commands, verification, Batch lifecycle, reports and offline sync.
11. Measure actual RPO/RTO and list any data gap.
12. Obtain explicit Superuser go/no-go.
13. Switch traffic only after validation.
14. Preserve pre-restore state for forensic comparison until incident closure.

Never overwrite the only surviving copy of data. Never claim restore success based only on a successful backup upload.

## 6. Recovery and security controls

- Superuser manual recovery after 12 hours inactivity requires reason and audit.
- Two Superuser accounts have equal privileges; Primary/Backup is operating protocol only.
- No shared credentials.
- Superuser force release preserves unsynced evidence as a conflict.
- Credential compromise requires revocation/rotation and incident record.
- Recovery actions include operator, accountable Superuser, data/time scope, commit/migration IDs and outcome.

## 7. Quota and service degradation

When approaching provider limits:
- prioritize canonical Ticket reads/writes, authentication, safe sync acknowledgements and integrity checks;
- defer noncritical report generation and new uploads safely;
- preserve local evidence and accepted server records;
- notify Superusers;
- restrict new work if safe operation cannot be guaranteed;
- never silently enable paid service or delete data to reduce usage.

Internal D1 planning ceiling remains 3.5M rows read/day and 70K rows written/day (30% reserve) pending revalidation and full-system simulation. It is not a provider guarantee.

## 8. Incident response

| Severity | Examples | Minimum response |
|---|---|---|
| Critical | Data loss/corruption, unauthorized exposure, compromised Superuser, duplicate active owner, unexpected billing | Stop affected operation, contain, preserve evidence, notify both Superusers |
| High | Ticketing unavailable, sync backlog threatens evidence, backup/restore failure | Restrict affected workflow safely, investigate and notify Superusers |
| Medium | Limited feature failure with safe workaround | Log, assign owner, monitor |
| Low | Cosmetic issue | Backlog and schedule fix |

Incident record: ID, detection time, scope, severity, affected users/data, accountable Superuser, timeline, containment, recovery, data reconciliation, communications, root cause and corrective actions.

## 9. Operational calendar

| Frequency | Control |
|---|---|
| Daily | Review backup state, sync backlog, failed uploads, quota and lock anomalies |
| Weekly | Review unresolved conflicts, audit anomalies, quota trends and archive backlog |
| Monthly | Verify backup includes database, configuration, audit, evidence inventory and indexes |
| Quarterly | Isolated restore drill; evidence retrieval/checksum test; record measured RPO/RTO |
| Every 6 months | Recheck provider terms, free-tier limits, security settings and Rp0 feasibility |
| Annually or earlier | Archive eligible evidence to company-controlled storage, subject to capacity and verified integrity |
| Every release | Backup, test gates, approval, rollback/recovery readiness |

## 10. Operations acceptance criteria

- Separate environments and credentials.
- No secret in Git, frontend bundle, logs or artifacts.
- Restore demonstrated in isolation.
- Evidence checksums and references reconcile.
- Actual RPO/RTO measured.
- Quota exhaustion does not trigger paid billing or data destruction.
- Offline unsynced evidence survives supported failure cases.
- Incident, escalation, backup, restore and credential-rotation runbooks are executable.
- KKH remains independent.

**End of Deployment, Backup and Recovery Plan v2.0**


## Binding Backup A Addendum (2026-12-24)

Backup A is the accepted owner policy:
1. Retain complete command receipt payload for 30 days.
2. Retain permanent idempotency tombstones indefinitely.
3. Run daily automatic encrypted backup to company-controlled Google Drive.
4. Backup includes D1 data, configuration, audit, receipts/tombstones, attachment inventory and evidence references/objects required for restoration.
5. Verify backup manifest/checksums; perform isolated restore and record RPO/RTO.
6. Keep compaction and destructive retention disabled until the backup is RESTORE_VERIFIED and newer than the data considered for compaction.
A successful upload is not proof of restore. Current implementation/proof remains outstanding.
