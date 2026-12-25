# Task 07 — Remediation Roadmap

**Repository:** `https://github.com/denif94/main-sistem-tpb-ops-bkj`
**Baseline audited:** `main` at `b15adf7b47710b52ff12ad4e9446008be9f54a3f`
**Companion report:** `docs/audit/TASK-07-INDEPENDENT-PROJECT-AUDIT.md`
**Status:** Proposed only. No remediation is authorized by this roadmap. Each fix requires a separate, explicitly authorized task. No production deployment is authorized.

---

## 1. Purpose and ordering rules

This roadmap prioritizes fixes by:

1. Severity (High before Medium before Low/Informational).
2. Operational impact (can the business run the mandatory workflow?).
3. Security exposure (credential integrity, offline evidence, backup confidentiality).
4. Data-loss risk (backup/recovery, concurrency corruption, truncated scheduled job).
5. Dependencies between fixes (authentication and scheduler decisions gate hosted verification; backup destination decision gates implementation and restore drills).

**Mandatory blockers:** Every finding marked "Production blocked: YES" plus every unresolved Must requirement in the audit. They must be fixed, or formally descoped/risk-accepted in writing by the project owner, before a controlled production deployment can be considered.
**Required hygiene:** Medium/Low fixes that do not independently block a small controlled pilot but are needed for a stable, secure, auditable release.
**Optional improvements:** Enhancements that improve maintainability or operational maturity without blocking deployment.

---

## 2. Mandatory blockers (Phase 0 — must be resolved before deployment)

### P0-1 — Activate and harden the WITA midnight job (H-01, M-08, L-06)
**Dependencies:** Cloudflare account access for production configuration; owner approval to create the production Worker/Cron Trigger. No code dependency on other fixes.
**Actions:**
1. Add a production Cron Trigger for `0 16 * * *` UTC (00:00 Asia/Makassar; WITA has no daylight saving) to the production Worker configuration, or an equivalent documented mechanism approved by the owner. Keep triggers out of local-only config if a separate production config is used.
2. Confirm the Worker `scheduled()` handler invokes `runWitaBoundaryPending` with the scheduled time; add a job time/date guard so manual or misconfigured invocation cannot force PENDING during working hours.
3. Replace `LIMIT 500` truncation with bounded pagination/chunk processing or repeated safe batches; mark `scheduler_runs.completed_at` only after zero candidates remain; record processed/skipped/remaining counts.
4. Separate the mandated IN_PROGRESS/claimed-unstarted QUEUED → PENDING transition from extra PENDING/REVISION stale-claim cleanup, or document owner approval for the extra cleanup.
5. Add alerting/monitoring for missed/failed runs; add automated tests for trigger wiring, daytime invocation rejection, chunking over 500 candidates, idempotency, and year/month/day boundaries.
6. Run a hosted staging test with synthetic Tickets and verify the scheduled invocation, events, audits, and receipts at 00:00 WITA.
**Acceptance evidence:** hosted scheduled-run log/screenshot, scheduler row, event/audit rows, tests passing at the exact commit.
**Block:** H-01 blocks deployment; M-08/L-06 must be closed in the same change.

### P0-2 — Resolve authentication CPU on Rp0 (H-04)
**Dependencies:** Owner decision on plan/Rp0 and authentication design; hosted Free-plan test account; P0-1 not required.
**Actions:**
1. Deploy a disposable hosted Worker to a Workers Free account and measure actual CPU for login, activation, and password change with PBKDF2 100k; capture Cloudflare CPU time and Error 1102 behavior under repeated requests.
2. If the 10 ms CPU limit is exceeded or unstable, present options to the owner:
   - implement a security-reviewed authentication approach that fits the free plan, or
   - approve a paid plan (this breaks the current Rp0 requirement and needs explicit owner acceptance), or
   - use an approved identity provider with a verified Rp0 allowance.
   Do not silently reduce PBKDF2 iterations to fit 10 ms without a documented security review.
3. Record the measured result and decision in deployment/readiness documentation.
**Acceptance evidence:** hosted CPU measurements and sustained login test; owner decision; updated tests/config at exact commit.
**Block:** YES — authentication availability is required for every operational workflow.

### P0-3 — Replace backup with the approved encrypted offsite design (H-02, H-03, M-07, L-09 runbook)
**Dependencies:** Owner confirmation of backup destination and key-management approach (owner locked Google Drive + encryption before upload); separate production account/bucket; cloud provider setup; scheduling from P0-1 (Cron or approved scheduler); possibly paid storage if free limits cannot hold 5-year retention (requires owner decision). No code dependency on P0-2.
**Actions:**
1. Confirm the backup requirement: daily automatic encrypted backup to company-controlled Google Drive (or obtain explicit written owner change to another destination). Do not assume same-bucket R2 is acceptable.
2. Implement backup export in bounded, resumable chunks (database tables and evidence objects separately), with manifest/hashes, application-layer encryption before upload, key management outside source/bundle, least-privilege destination access, and backup confidentiality.
3. Implement retention/rotation and capacity planning. Stop full evidence duplication each run (deduplicate/unlink/copy strategy or retention-managed snapshots). Add quota/storage monitoring and safe failure alerts before free-tier exhaustion; never delete evidence to recover quota.
4. Separate backup storage from live evidence failure domain. If R2 remains one component, use a separate bucket/account/lifecycle and keep an offsite encrypted copy as required.
5. Complete `verifyBackup`: reconcile snapshot `attachments` rows with archived objects; detect missing/extra evidence; verify checksums and row counts; report structured status. Make verification results auditable.
6. Make restore robust: restore into a fresh isolated DB, validate FK/integrity/row counts inside or before commit, and handle post-restore failure without leaving a misleading "quarantined" state. Document a fresh-DB cutover runbook and, if owner requires in-place recovery, a separately tested procedure with rollback protection.
7. Add scheduling for daily backup, success/failure alerts, and retention jobs. Add a production-like restore drill with synthetic data at realistic scale; record measured RPO/RTO and capacity headroom. Test failure paths (missing object, corrupt archive, partial upload, quota warning).
**Acceptance evidence:** hosted scheduled backup artifacts (metadata only in git; no secrets), verification report, isolated restore drill record, measured RPO/RTO, storage/quota projection for 5 years, tests at exact commit.
**Block:** YES — owner backup requirement and recovery reliability are mandatory.

### P0-4 — Offline security requirements (H-05)
**Dependencies:** Owner/product decision on supported browsers/devices and key-protection approach; may share auth/session work with P0-2; requires device test devices/browser matrix.
**Actions:**
1. Implement device registration and one-active-device-per-user policy, Superuser online revocation, and session/device binding as approved by the canonical policy. If the implementation will differ, obtain explicit owner risk acceptance first.
2. Implement the 24-hour offline authorization lease issued online and enforced in local queue/sync and (where practical) server validation; prevent lease extension without connectivity.
3. Implement device-bound encryption at rest for local IndexedDB data/evidence with key lifecycle and account-switch isolation. If a supported browser cannot protect the key adequately, disable offline mode on that device as the decision document requires.
4. Define and test revocation/lease-expiry behavior for queued unsynced evidence (quarantine/controlled recovery, no silent deletion). Add real-browser/device tests for lost-device, lease expiry, account switch, interrupted sync, camera capture, and storage quota.
5. Update Task 05 handover/readiness docs after implementation.
**Acceptance evidence:** device registration/revocation tests, lease-expiry tests, browser/device test records, threat-model review.
**Block:** YES unless the owner explicitly accepts the risk in writing; locked requirement.

### P0-5 — Resolve missing Must requirements or formally descope (M-01, M-02, M-03)
**Dependencies:** Owner scope decision and business sign-off; separate tasks per module as authorized. May depend on P0-1 scheduler for recurring reports; Device Master depends on owner priority.
**Actions:**
1. **Device Master/derived counts (M-01):** decide whether Phase 1 release must include GPS/Dashcam Device Master and derived Active counts. If yes, implement device schema/API/UI constraints from FR-MD-003/006–015 and tests. If no, obtain written owner descoping of these requirements and update traceability/release scope.
2. **Recurring reports (M-02):** decide whether daily/weekly/monthly automatic Report Tickets are required for initial release. If yes, implement one idempotent 00:00 WITA boundary orchestrator that runs PENDING transitions first, then generates due Report Tickets for the previous period with templates, append-only schedule versions, no backfill, and tests across day/week/month/year boundaries. If no, obtain explicit descoping.
3. **Dispatch / force release / verifier reassignment (M-03):** implement audited online-only commands for supervisor dispatch to a named Technician, Superuser force release with reason and unsynced-data conflict preservation, and verifier reassignment to another eligible independent Supervisor. Add negative/concurrency tests. Or obtain explicit descoping/acceptance of the workaround gap.
**Acceptance evidence:** owner decision record (in docs), tests and source for implemented items, or documented descope with risk acceptance.
**Block:** YES unless formally descoped/accepted by owner.

### P0-6 — Fix concurrent account activation race (M-06)
**Dependencies:** None; small bounded change in auth repository.
**Actions:**
1. Make credential upsert conditional on successful consumption of the same activation code so a losing concurrent request cannot commit a password or audit row. Use a transaction/SQL shape that aborts or rolls back on zero code changes.
2. Add a concurrency test with two simultaneous `activate` requests using the same valid code and different passwords; assert exactly one succeeds, the other fails, and the stored credential matches the winner.
**Acceptance evidence:** targeted test passes; full regression suite passes.
**Block:** YES (credential integrity/security race; small fix).

### P0-7 — Production configuration, deployment checklist, and operational proof
**Dependencies:** P0-1..P0-6 decisions; production Cloudflare resources must be created only by explicit owner authorization (not part of this audit or automatic remediation).
**Actions:**
1. Create a production configuration (not the local placeholder): real D1 database ID/name, production R2 bucket (private), Worker name, `ENVIRONMENT=production`, `ALLOW_DEV_AUTH_ADAPTER=false`, Cron triggers, observability, and any required secrets/vars. Ensure no secrets in git.
2. Document and verify production deployment steps, role bootstrap, migration procedure, smoke checks, `/api/v1/auth-mode` verification, and rollback/forward-fix plan (no down migrations exist; add a documented backup-first rollback plan).
3. Add monitoring/alerts for Worker errors, auth failures/lockouts, scheduler missed runs, backup success/failure, D1/R2/Workers quota thresholds, and integrity findings. Confirm Observability free allowance/plan and avoid unexpected paid overage.
4. Run hosted staging tests for D1/R2/Cron, migration, auth, scope, backup/restore, and representative workflow; run real browser/device tests; record results at the exact commit.
5. Do not deploy production until the owner explicitly authorizes it and all blockers above are closed.
**Acceptance evidence:** deployment runbook, hosted test evidence, monitoring configuration, owner authorization record.
**Block:** YES.

---

## 3. Required before production — Medium findings (Phase 1)

| Order | Finding | Module | Required action | Dependency / acceptance |
|---:|---|---|---|---|
| 1 | M-05 Batch PIC validation | Batch/auth | Validate PIC against active users with eligible role and Batch location scope (or documented Superuser global policy). Add tests for nonexistent, inactive, Manager, out-of-scope PIC. | Can run parallel after owner confirms PIC eligibility policy. |
| 2 | M-08 WITA chunking | WITA job | Include with P0-1: paginate all candidates, only mark complete when no remainder, test >500 candidates. | Covered by P0-1 acceptance. |
| 3 | M-09 Execution-scoped evidence gate | Evidence/work stages | Verify stage `evidence_ids_json` references verified same-Ticket/stage/category attachments; consider adding `execution_id` or evidence snapshot linkage; add cross-execution/deleted-evidence tests. | Depends on data-model decision; no schema migration until authorized separately. |
| 4 | M-10 Batch photos as validated attachments | Batch/evidence | Migrate Batch departure/return photos to private attachment model with validation, entity linkage, scope checks, and review access; migrate/replace interim references. | Requires a separately authorized migration task; coordinate with R2 retention. |
| 5 | M-04 Work-hour rule clarification/enforcement | Ticket lifecycle | Obtain owner interpretation of PRD §7.4 (block vs guidance; allowed commands during 18:00–06:00). Implement server-side WITA guard if required, with completion/sync/pending allowlist and boundary tests. | Depends on owner clarification. |
| 6 | M-07 backup verification/recovery hardening | Backup | Include in P0-3: attachment inventory cross-check, extra-object detection, transactional/quarantined post-restore validation, tests for missing-evidence detection. | Covered by P0-3; do not deploy backup before fixed. |

---

## 4. Security hardening and quality — Low/Informational (Phase 2)

| Finding | Action | Priority |
|---|---|---|
| L-01 CSRF/Origin | Add Origin/Referer validation on state-changing APIs; consider CSRF tokens where compatible; keep SameSite=Strict. | Before production hardening |
| L-02 Security headers | Add CSP, HSTS, Permissions-Policy; configure static-asset response headers in Worker/Cloudflare; test in staging. | Before production hardening |
| L-03 API rate limiting | Add bounded per-user/IP throttles for backup, restore, upload, sync, and auth-adjacent endpoints; add quota alerts. | After backups/auth stable |
| L-04 Login enumeration/timing | Uniform generic login error/timing where practical; count all failed login outcomes from the same rate-limit path; test. | With auth hardening |
| L-05 Integrity scanner | Add inactive-location check, attachment relationship checks, backup/evidence object reconciliation; update tests and handover claims. | After M-07/M-09 decisions |
| L-06 WITA job guard | Covered in P0-1 (time guard; separate claim cleanup). | With P0-1 |
| L-07 Queue "newest" ambiguity | Record canonical PRD interpretation (already in audit); update audit prompt/product docs only if owner actually wants newest sort. Requires owner decision before any behavior change. | Documentation/policy |
| L-08 Stale UI/doc labels | Update `app/public/index.html` footer and README/task labels. | Low priority |
| L-09 CI app gate | Add GitHub Actions workflow on `main`/PRs: lockfile install, migration validator, Vitest, build dry-run, backup/restore local script, integrity local script, docs validator; pin Node version. | High engineering priority; do before release |
| I-01 Observability/cost | Confirm Cloudflare plan and log/trace usage; configure alerts for free-tier thresholds; document no silent plan upgrade. | Operational readiness |
| I-02 Worker Static Assets vs Pages | Document architecture decision; ensure domain/caching/security-headers configuration fits assets model. | Documentation |
| I-03 Backup monitoring/runbook | Add backup success/failure alerts, periodic restore drills, fresh-DB cutover runbook; consider dual control for restore. | Operational readiness |

---

## 5. Suggested sequencing

1. **Week 1 (decisions + bounded fixes):** Owner decisions on Rp0/auth plan, backup destination/key management, Device Master/reports/dispatch scope, and PIC policy. Implement P0-6 activation race, L-09 CI gate, and M-05 PIC validation while decisions are made.
2. **WITA fix:** Complete P0-1/M-08/L-06, deploy/test on staging (not production) as authorized, record hosted scheduled evidence.
3. **Auth verification:** Complete P0-2 hosted CPU measurement and owner-approved fix. This gates user acceptance.
4. **Backup redesign:** Complete P0-3/M-07 with encrypted offsite storage, retention, inventory checks, and an isolated restore drill at realistic synthetic scale; record measured RPO/RTO and storage forecast.
5. **Offline security:** Implement/accept P0-4 and run real browser/device tests; implement M-09/M-10 evidence integrity fixes with authorized migration.
6. **Missing Must items:** Implement or formally descope M-01, M-02, M-03; close M-04 per owner interpretation.
7. **Hardening and proof:** Complete P0-7 production configuration/monitoring/runbook, L-01–L-08, and hosted/browser/load verification.
8. **Re-audit:** Re-run the 106-row traceability matrix and defect register against the new exact commit; only a clean re-audit with zero unresolved High and closed Must gaps supports a future verdict of **B. CONDITIONALLY READY** or **C. READY FOR CONTROLLED DEPLOYMENT**. The owner alone authorizes deployment.

---

## 6. Scope and change control

- These actions are recommendations only. This roadmap does not authorize code changes, schema changes, migrations, new dependencies, resource creation, or deployment.
- Each remediation task must preserve existing Task 01–06 invariants, use synthetic test data, add regression tests, verify migrations against local/staging data, and report actual results rather than claims.
- Any change to owner-locked decisions (Google Drive backup, Rp0, Device Master, recurring reports, dispatch, offline security, one-active-device policy) must be explicit, written, and attributed to the project owner.
- Do not commit application code under Task 07. Only audit documents are committed.
