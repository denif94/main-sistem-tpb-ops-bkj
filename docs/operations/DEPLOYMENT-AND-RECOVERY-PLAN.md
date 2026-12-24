> **OWNER POLICY OVERRIDE — 2026-12-24.** All operational times use WITA (`Asia/Makassar`). Daily scheduler runs at 00:00 WITA. Automatic PENDING applies only to claimed QUEUED and IN_PROGRESS Tickets; AWAITING_VERIFICATION remains unchanged. Receipt response detail is retained 30 days; encrypted full database backup to Google Drive runs daily; compaction must remain disabled until backup integrity and restore are verified. No production deployment/migration is approved by this document update. Google Drive credentials/folder, backup encryption-key custody, actual D1 export/upload, integrity verification, restore automation, and backup failure alerts remain technical setup gates. A fail-closed compaction service exists but is not scheduled or enabled.

> **HISTORICAL / SUPERSEDED DOCUMENT — RECONCILIATION REQUIRED.** This document predates the current Ticket-centric redesign and may contain Ticket Group, Group Claim, Processor Lock, or Group-level workflow assumptions. It is retained for traceability and may be reused only after each section is reconciled with the [Consolidated Engineering Baseline v1.0](../architecture/PT-TPB-CONSOLIDATED-BASELINE-v1.0.md). It is not current implementation authority or production approval.

# Deployment and Recovery Plan — PT TPB Operational Management System

| Metadata | Value |
|---|---|
| Document ID | PTTPB-OPS-001 |
| Version | 1.0 |
| Status | Operational deployment baseline |
| Depends on | PRD.md v1.1; Architecture v0.2; API Specification v1.0; Test Strategy v1.0; Free-Tier Cost Constraints v1.0 |
| Preferred platform | Cloudflare Pages, Workers, D1, R2 |
| Mandatory recurring cost | Rp0 |
| Timezone | Asia/Makassar (WITA) |

## 1. Purpose

Define controlled deployment, operational monitoring, backup, recovery, rollback, quota response, photo archive, and incident handling for Phase 1.

This is an implementation baseline, not authorization to deploy. Production deployment is permitted only after acceptance tests, concurrency proof, security review, and recovery tests pass.

## 2. Deployment Principles

- Rp0 recurring service cost is mandatory. No paid tier, paid overage, auto-upgrade, or paid fallback.
- Cloudflare Pages, Workers, D1 and R2 are the preferred integrated stack, subject to proof-of-concept and release gates.
- Production secrets must never be committed to GitHub or embedded in frontend code.
- Use separate development, staging/test, and production environments with separate credentials and storage.
- Database migrations are versioned, reviewed, reversible where possible, and backed up before production execution.
- Deploy immutable build artifacts from reviewed commits.
- KKH remains independent and operational; Phase 1 deployment must not interrupt or replace it.
- Server-side authorization, audit and data integrity rules are release blockers, not post-launch enhancements.

## 3. Environment Model

| Environment | Purpose | Data | Access |
|---|---|---|---|
| Development | Local/feature work | Synthetic data | Developers under approved access |
| Test/Staging | Integration, UAT, performance, recovery tests | Synthetic or sanitized data | Authorized testers |
| Production | Actual PT TPB operations | Approved company data | Authorized users only |

Requirements:
- Separate Cloudflare projects/resources and secrets per environment.
- No production credentials in local development or CI logs.
- Staging must not point to production D1 or R2.
- Production database and object storage must be private.
- Production release must be tied to a Git commit SHA and release record.

## 4. Deployment Architecture and Release Flow

Preferred deployment:
- Pages serves static PWA assets.
- Workers serves authenticated API/business logic.
- D1 stores transactional relational records.
- R2 stores private primary photo objects.
- Encrypted local client storage supports authorized offline work.
- Company-controlled local storage holds long-term photo archive and independent backups.

Release flow:
1. Merge only reviewed and tested changes to protected production branch.
2. CI runs static checks, unit/integration/API tests and dependency/security scans.
3. Build immutable frontend/backend artifacts.
4. Apply database migration to staging and run migration verification.
5. Run staging end-to-end, concurrency, offline and recovery smoke tests.
6. Obtain release approval from authorized Superuser/owner representative.
7. Apply production database migration with verified pre-migration backup.
8. Deploy API/backend and frontend using compatible version sequencing.
9. Run production smoke tests using non-destructive test account/data.
10. Monitor error rate, latency, quota, sync backlog, locks and audit events.
11. Record release commit, artifact version, migration version, operator, approver, timestamp and outcome.

Never deploy an untested database schema change directly to production.

## 5. Database Migration and Compatibility

- Every schema change has a unique migration ID, description, author, review and rollback/forward-repair plan.
- Prefer additive changes first: add nullable columns/tables/indexes, deploy compatible code, backfill, validate, then enforce constraints.
- Destructive column/table removal requires a separate reviewed release after confirming no active code or data depends on it.
- Back up and verify before every production schema migration.
- Do not rely on application-level checks alone for unique active device identities, active Processor Locks, or referential integrity; use database constraints/transactions where supported.
- D1 transaction/concurrency behavior is a production release gate. If correctness tests fail, stop deployment and return to architecture review without weakening business rules or introducing paid service.
- Rollback must account for data written by the new version. Prefer forward repair when reverting schema would lose valid user transactions.

## 6. Release Gates

Production deployment is blocked until:
- All Critical and High defects are closed.
- Role, data-scope, API and security tests pass.
- Ticket/Group reference uniqueness, device identity uniqueness, Batch Claim and Processor Lock concurrency tests pass.
- Offline lock acknowledgement, sync idempotency and conflict handling tests pass.
- All eight Stage Dictionary stages are enforced.
- Completion validation, PIC verification, cancellation and Soft Delete tests pass.
- Backup restore and local archive retrieval have passed.
- Free-tier quota and hard-limit behavior has passed.
- Rp0 cost configuration is verified; no billing-enabled paid fallback is active.
- UAT sign-off and rollback/recovery readiness are recorded.

## 7. Monitoring and Alerting

Monitor at minimum:
- Workers requests/day, CPU duration, errors and execution limits.
- D1 rows read/written, database size, query latency and failed transactions.
- R2 storage, Class A/B operations, upload failures and object access errors.
- Pages build status and deployment failures.
- API latency/error rate and authentication failures.
- Active Processor Lock age and unexpected lock conflicts.
- Offline sync backlog, failed events and unresolved conflicts.
- Photo storage usage, archive backlog, archive verification failures.
- Backup completion, age, integrity and restore-test result.
- Audit write failures and notification processing failures.

Alert policy:
- Baseline warning at 80% of applicable quota; lower threshold if forecast migration lead time requires.
- Notify both Superusers for quota warning, backup failure, archive failure, suspected data integrity issue, and recovery event.
- Critical security or data-integrity incident requires immediate operational response.
- Alerts must include affected service, current use/quota, trend if available, user impact, safe action and timestamp.
- Do not create retry loops that worsen quota exhaustion.

## 8. Free-Tier Quota and Degradation Response

When quota approaches limit:
1. Notify both Superusers.
2. Check trend and estimate time to exhaustion.
3. Prioritize eligible photo archive migration and query optimization.
4. Reduce noncritical exports/report jobs and unnecessary reads.
5. Preserve existing records, evidence, audit and local offline data.

At hard limit:
- Block/defer only affected new writes/uploads/exports as required by provider limits.
- Preserve read access and integrity operations where provider capacity allows.
- Do not silently mark failed upload as successful.
- Keep offline evidence in encrypted local storage with explicit Pending Sync/Capacity status.
- Do not automatically move traffic to a paid provider or enable paid overage.
- Show clear retry/operational instructions and record incident.

If database writes are unavailable, do not allow clients to believe an unacknowledged operation is committed. If object storage upload fails, retain local evidence and mark it unsynced.

## 9. Backup Policy

Approved baseline:
- Daily full backup.
- Incremental backup every six hours.
- Monthly offline backup.
- Two separate storage locations plus periodic offline copy.
- Backup includes database, system configuration, audit logs, evidence metadata, all retained photos and archive manifests/indexes.
- RPO target: 12 hours.
- RTO target: 24 hours.
- Targets are not considered achieved until demonstrated by restore testing.

Controls:
- Encrypt backups and archive media.
- Store encryption keys separately with restricted access.
- Record backup start/end, scope, size, checksum, status, operator and errors.
- Notify both Superusers on failure.
- A successful job status alone is insufficient; verify integrity and perform restore tests.
- Keep backup retention schedule documented and separate from Ticket/photo retention.
- Do not rely on a single local disk or the same failure domain as the primary data.

## 10. Restore and Disaster Recovery Procedure

### 10.1 Trigger

A recovery may be considered for:
- database corruption or accidental destructive change;
- loss/unavailability of primary storage;
- compromised deployment or credentials;
- major service outage;
- failed migration requiring recovery;
- photo archive or evidence integrity failure.

### 10.2 Authorization

- Superuser requests and approves recovery.
- Primary Superuser is the normal accountable operator.
- Backup Superuser may act if Primary is genuinely unavailable/unreachable or is assisting Primary.
- Both have identical permissions.
- Technical person may assist only under direct in-person Superuser supervision. Record assisting-person details and accountable Superuser.
- Never share credentials.

### 10.3 Recovery Steps

1. Declare incident and record start time, scope, severity and accountable Superuser.
2. Stop or restrict affected writes to prevent further corruption.
3. Preserve logs, audit records, current database snapshot and object inventory.
4. Identify last known-good backup and determine recovery point.
5. Verify backup checksums and encryption/key availability.
6. Restore into an isolated recovery environment first.
7. Validate database integrity, referential integrity, identity uniqueness, Ticket/Group lifecycle, audit continuity and evidence references.
8. Reconcile transactions/events created after the selected backup using durable logs and sync event IDs.
9. Restore or reconnect private object storage and verify file checksums.
10. Test authentication, permissions, Ticket reads/writes, locks, stage progression, reports and offline sync.
11. Obtain Superuser go/no-go approval.
12. Switch production traffic only after validation.
13. Notify users of service state and any data requiring redocumentation.
14. Record actual RPO/RTO, data gaps, actions, approver and follow-up.

Never overwrite the only surviving copy of data during recovery. Preserve pre-restore state for forensic comparison until incident closure.

### 10.4 RPO/RTO Measurement

- Actual RPO = time between last recoverable committed data and incident start.
- Actual RTO = elapsed time from incident declaration to validated restoration of service.
- Record measured values after every restore exercise/incident.
- If RPO exceeds 12h or RTO exceeds 24h, open corrective action; do not claim target compliance.

## 11. Photo Archive and Retrieval Operations

- R2 remains primary online photo store.
- Migrate all eligible photos to company-controlled local archive at least once every 12 months, sooner when quota is nearing full.
- Baseline quota alert: 80%.
- Archive includes immutable file IDs, checksums, Ticket/Group/device relations, capture/upload timestamps, retention metadata and searchable index/manifest.
- Verify file count, total bytes, each cryptographic checksum, index/searchability, encryption and independent backup before deleting any online primary copy.
- Failed archive/verification means retain online primary and alert Superusers.
- Retrieval is Superuser-controlled and logged with requester, operator, purpose, file IDs, time and result.
- Restore only selected evidence to protected temporary storage or approved workstation.
- Test archive restore and retrieval every three months.
- Migration is not retention expiry. Apply existing photo retention rules separately.

## 12. Rollback and Emergency Change

- Prefer deployment rollback to last known-good immutable build if application code is faulty and schema remains compatible.
- If schema is backward-incompatible, use forward repair or a tested recovery procedure; do not blindly roll back database state.
- Emergency changes require reason, accountable Superuser, scope, risk, test performed, start/end time and post-change review.
- No emergency change may bypass audit, access control, data integrity or Rp0 cost policy.
- If deployment exposes sensitive data or compromises credentials, revoke affected credentials/sessions and rotate secrets; preserve incident evidence.

## 13. Incident Classification and Response

| Severity | Example | Initial response |
|---|---|---|
| Critical | Data loss/corruption, unauthorized data exposure, duplicate ownership, compromised Superuser, paid billing activated | Stop affected operation, contain, preserve evidence, notify both Superusers |
| High | Core Ticketing unavailable, sync backlog threatens evidence, backup/restore failure | Restrict affected workflow safely, investigate, notify Superusers |
| Medium | Limited feature failure with safe workaround | Log, assign owner, monitor |
| Low | Cosmetic or minor usability issue | Add to maintenance backlog |

Every incident record includes incident ID, detection time, affected services/data/users, severity, accountable Superuser, timeline, containment, recovery, data reconciliation, communications, root cause and corrective actions.

## 14. Routine Operational Calendar

| Frequency | Activity |
|---|---|
| Daily | Review backup status, service errors, sync backlog, failed uploads and active lock anomalies |
| Weekly | Review quota trends, unresolved conflicts, audit anomalies and archive backlog |
| Monthly | Verify offline backup includes database, configuration, audit, photos and archive indexes |
| Every 3 months | Restore test; photo archive retrieval test; document actual RPO/RTO |
| Every 6 months | Revalidate provider terms, free-tier limits, security configuration and Rp0 feasibility |
| At least annually | Complete migration of all eligible photos to local archive |
| Before each release | Backup, test gates, deployment approval and rollback readiness |

## 15. Recovery and Deployment Acceptance Criteria

- Staging and production are isolated.
- No secret is present in frontend bundle or Git history.
- Production release is traceable to reviewed commit and migration IDs.
- Critical transaction tests pass on selected database.
- Backup restore is demonstrated, not assumed.
- Photo archive retrieval and integrity verification pass.
- RPO/RTO are measured and reported.
- Quota exhaustion does not trigger paid services or data destruction.
- Offline unsynced evidence remains protected through logout, release, transfer and account deactivation scenarios.
- KKH remains operational and independent.
- Operational runbook, escalation path and Superuser accountability are documented.

**End of Deployment and Recovery Plan**
