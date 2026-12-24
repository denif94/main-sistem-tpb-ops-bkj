# Rp0 Provider and Evidence Capacity Baseline — 2026-12-24

| Field | Value |
|---|---|
| Document ID | PTTPB-CAPACITY-001 |
| Version | 1.0 |
| Status | Public-limit review; workload proof not passed |
| Review date | 2026-12-24 |
| Rule | Rp0 only; no paid plan/overage/fallback |

## 1. Public free-tier baseline reviewed on 2026-12-24

| Service | Free allowance / limit | Source |
|---|---|---|
| Cloudflare Workers | 100,000 requests/day; 10 ms CPU per HTTP request; 128 MB memory | https://developers.cloudflare.com/workers/platform/limits/ |
| Cloudflare D1 | 5 million rows read/day; 100,000 rows written/day; 500 MB max per database; 5 GB total account storage; 10 databases; 7-day Time Travel | https://developers.cloudflare.com/d1/platform/pricing/ and https://developers.cloudflare.com/d1/platform/limits/ |
| Cloudflare R2 Standard | 10 GB-month storage; 1 million Class A operations/month; 10 million Class B operations/month; free egress | https://developers.cloudflare.com/r2/pricing/ |
| Cloudflare Pages | 500 builds/month; one concurrent build; 20,000 files/site; 25 MiB per asset | https://developers.cloudflare.com/pages/platform/limits/ |
| Firebase Authentication Spark | 3,000 DAUs for most sign-in providers; SAML/OIDC 2 DAUs | https://firebase.google.com/docs/auth/ |
| Personal Google Account storage | Up to 15 GB shared across Gmail, Drive and Google Photos | https://support.google.com/drive/answer/9312312 |

Limits and provider terms can change. Recheck immediately before any resource creation or deployment. Never enable billing to avoid a limit without explicit owner approval.

## 2. Important quota semantics

- D1 free daily row-read/write limits reset at 00:00 UTC, not WITA. 00:00 UTC corresponds to 08:00 WITA.
- Workers Free daily request limit resets at midnight UTC.
- R2 10 GB-month is a storage allowance measured over the month; it is not an unlimited monthly upload allowance.
- D1 5 GB is total account storage, while each Free database is capped at 500 MB.
- Firebase Spark is a candidate identity provider, not yet configured or approved. No billing instrument or Blaze upgrade is allowed.
- Google Account 15 GB is shared with Gmail and Photos, not dedicated to this application's backup.

## 3. Evidence storage calculation

The current work-stage baseline requires one photo for each of six Operational Ticket stages. At the maximum 1 MB/photo:

| Operational Tickets/day | Photos/day | New evidence/day | Approx. 30-day evidence |
|---:|---:|---:|---:|
| 50 | 300 | 300 MB | 9 GB |
| 100 | 600 | 600 MB | 18 GB |

Even if average compressed photo size is 300 KB:

| Operational Tickets/day | New evidence/day | Approx. 30-day evidence |
|---:|---:|---:|
| 50 | 90 MB | 2.7 GB |
| 100 | 180 MB | 5.4 GB |

These are conservative arithmetic scenarios based on the six-stage requirement, not observed measurements. They exclude PDF reports, thumbnails, object versions, metadata, backup duplication and other attachments.

**Conclusion:** R2 Free's 10 GB-month allowance cannot be assumed to support long-term evidence retention at the documented ticket volume. The free Google Account 15 GB shared storage is not enough to be treated as a five-year archive without actual company storage capacity evidence. The Rp0 storage architecture is therefore **NOT PROVEN** and is a critical readiness gate.

## 4. Required architecture behavior

1. R2 remains the owner-accepted candidate hot object store, but no production bucket is created until capacity and quota behavior are measured.
2. Google Drive remains the accepted daily encrypted backup destination under Backup A; actual available company storage must be measured.
3. A company-controlled archive with existing free capacity may be used only after ownership, access control, encryption, capacity, retention, retrieval and restore are verified. Do not assume a NAS/server/Workspace plan exists.
4. Implement quota admission control and alert Superusers before storage exhaustion.
5. When storage is near limit, preserve local evidence and existing server records; defer noncritical upload/report generation and restrict new work safely. Never silently delete evidence or trigger billing.
6. Compaction remains disabled until a daily encrypted backup less than 48 hours old is isolated-restored, marked RESTORE_VERIFIED, and the snapshot is newer than the receipt being compacted.
7. The five-year evidence/audit retention is an analyst planning target, not a proven free-tier capability. It cannot be promised until archive capacity is verified.

## 5. Workload proof required

Simulate:
- initial volume: 80–150 total Tickets/day, including 50–100 Operational and 30–50 Report Tickets;
- future volume: 8–15x Ticket volume;
- six required photos per Operational Ticket at actual compressed size distribution;
- PDF report outputs and attachment retries;
- D1 rows read/written from all queries, indexes, receipts, audit, scope, sync and scheduler jobs;
- Workers requests/CPU and Cron execution;
- R2 storage, Class A/B operations and object lifecycle;
- Google Drive backup size growth and restore duration.

Required outcome: remain within 70% of each applicable free allowance (30% reserve) and demonstrate a sustainable archive/retention strategy without paid usage. If the target cannot be met, keep HOLD and report the conflict rather than weakening evidence or cost requirements.

## 6. Pricing-change warning

Cloudflare announced R2 Standard storage price increases effective 2027-01-01 for new pay-as-you-go subscriptions and 2027-03-15 for existing subscriptions. The project must remain on a no-billing configuration; the change is relevant only as a warning against enabling paid usage. Source: https://developers.cloudflare.com/changelog/post/2026-12-08-r2-pricing-update/

**End of Rp0 Provider and Evidence Capacity Baseline**
