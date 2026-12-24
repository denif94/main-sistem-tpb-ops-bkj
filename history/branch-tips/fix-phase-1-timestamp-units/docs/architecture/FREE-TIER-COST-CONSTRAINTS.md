> **OWNER BACKUP POLICY OVERRIDE — 2026-12-24.** MVP backup target is encrypted daily full database backup to Google Drive. Full command-receipt response detail is retained 30 days, with permanent idempotency tombstones. Do not compact until a recent backup is integrity-verified and restore-tested. Older incremental-every-six-hours/monthly-offline-copy suggestions below are not approved MVP requirements; no deletion/archival is allowed under this addendum without verified backup.

# Free-Tier Cost Constraints — PT TPB Operational Management System

| Metadata | Value |
|---|---|
| Document ID | PTTPB-ARCH-COST-001 |
| Version | 1.0 |
| Status | Owner-approved mandatory constraint |
| Depends on | PRD.md; ARCHITECTURE-SPECIFICATION.md |

## 1. Non-Negotiable Cost Policy

- Total recurring service cost must be Rp0.
- This includes frontend hosting, backend/API, database, photo/object storage, and required platform services.
- No automatic paid upgrade, paid overage, or paid fallback.
- Do not attach a billing-enabled plan as a way to avoid free-tier limits.
- Free-tier request, read, write, CPU, and storage limits are accepted.
- When a quota is reached, restrict or defer affected operations safely; do not delete or corrupt existing data.
- Any future proposal that introduces a mandatory payment requires a separate explicit owner decision.

## 2. Preferred Stack and Evaluation

Preferred stack:
- Cloudflare Pages: static PWA hosting.
- Cloudflare Workers: API and business logic.
- Cloudflare D1: relational database.
- Cloudflare R2: private online photo/object storage.

Cloudflare remains preferred because these services are integrated, have published free allowances, support static hosting/serverless APIs/relational data/object storage, and avoid a mandatory always-on server. Alternatives such as hosted PostgreSQL/backend platforms may offer useful free plans, but commonly have lower storage, idle suspension, separate quotas, or a more fragmented combination. No alternative identified in this evaluation is materially better across all PT TPB requirements while preserving Rp0 and integrated operations. Re-evaluate before deployment if provider terms or free limits materially change.

## 3. Published Free-Tier Planning Baseline

The following limits were checked against official Cloudflare pages on 22 Dec 2026. They are planning values only and must be rechecked before deployment and periodically thereafter.

| Service | Published Free Allowance | Design Implication |
|---|---|---|
| Workers | 100,000 requests/day; 10 ms CPU per invocation | Keep handlers efficient; minimize unnecessary API calls; monitor daily use |
| D1 | 5 million rows read/day; 100,000 rows written/day; 5 GB total storage | Index query paths; paginate; avoid repeated full scans; batch writes safely |
| R2 | 10 GB-month storage; 1 million Class A operations/month; 10 million Class B operations/month | Compress photos; migrate archives to local storage before quota exhaustion |
| Pages | Static asset requests free/unlimited under published plan; build and file-count limits apply | Keep frontend static where possible; monitor build/file limits |

Official references:
- Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/
- Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- D1 pricing: https://developers.cloudflare.com/d1/platform/pricing/
- Pages pricing: https://developers.cloudflare.com/pages/functions/pricing/
- Pages limits: https://developers.cloudflare.com/pages/platform/limits/
- R2 pricing: https://developers.cloudflare.com/r2/pricing/

## 4. Quota Monitoring and Failure Behavior

- Monitor Workers request count and CPU, D1 rows read/written and storage, R2 storage and operation counts, and Pages build/file limits.
- Notify both Superusers at 80% of the relevant quota as a baseline; configurable lower alert thresholds are allowed where migration lead time requires.
- Show current usage, quota, trend, affected feature, and recommended action.
- Do not automatically switch to a paid tier or another service that requires payment.
- At hard quota exhaustion, block/defer only affected new requests, writes, or uploads. Preserve existing records, completed work, audit history, and local offline data.
- Provide clear user-facing status and retry guidance after capacity/quota reset or remediation.
- Avoid repeated retry loops that consume more quota.

## 5. Photo Storage and Local Archive Policy

- R2 is the primary online object store.
- Company-controlled local storage is the long-term archive.
- A complete migration of all eligible photos must occur at least once every 12 months.
- Migrate sooner when the storage alert indicates quota is nearing full; the 80% threshold is the baseline, not a reason to delay if forecast growth requires earlier action.
- The archive package must contain photo files, immutable file IDs, checksums, Ticket/Group/device relationships, capture/upload timestamps, retention dates, and searchable metadata/index/manifest.
- Archive data and its backup must be encrypted. Access is limited to authorized custodians under Superuser-controlled procedure.
- After copying, verify file count, byte count, and cryptographic checksum. Confirm an independent backup exists and is readable.
- Do not delete the online primary copy until integrity verification and independent backup confirmation succeed.
- After successful archive, retain metadata/index in the application so users can search and see that the file is archived.
- Archived file retrieval is a controlled Superuser process. Restore selected evidence to a protected temporary location or approved workstation; log requester, operator, purpose, file IDs, time, and outcome.
- Archive migration does not change the existing evidence-retention period. Retention expiry and deletion are separate controlled processes.

## 6. Local Archive Operational Safeguards

- Do not rely on one local disk as the only copy. Maintain encrypted daily Google Drive backup and verify restore. Additional independent/offline copies may be added later, but are not MVP release requirements unless separately approved.
- Encrypt archive media and protect encryption keys separately from the archive.
- Maintain a searchable index and verify it after every migration.
- Record archive job start/end, source period, files selected/copied/skipped, checksums, verification result, operator, and error details.
- If migration or verification fails, keep the online source and alert Superusers.
- Test restore and retrieval at least every three months in accordance with the backup/recovery policy.

## 7. Cost Boundary and Assumptions

- Use Cloudflare-provided subdomains; purchasing a custom domain is not required.
- Use existing company-controlled local storage capacity. The Rp0 target does not authorize purchase of additional hardware or paid software.
- Connectivity, electricity, and existing company hardware are treated as existing company operating resources, not new app service subscriptions. If existing local capacity is insufficient, archive migration cannot be considered complete until an existing no-cost capacity source is identified.
- Provider free limits and terms can change. Revalidation is mandatory before production deployment and at least every six months.

**End of Free-Tier Cost Constraints**
