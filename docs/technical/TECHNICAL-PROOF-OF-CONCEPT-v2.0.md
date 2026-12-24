# Technical Proof of Concept Plan v2.0 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-POC-002 |
| Version | 2.0 |
| Status | Experiment plan; not evidence of completion |
| Depends on | PRD v2.0; Architecture v2.0; Data Dictionary v2.0; Test Strategy v2.0 |
| Build authorization | Not granted |

## 1. Purpose

Prove that the owner-accepted Cloudflare target platform can satisfy the approved business, security, offline, Rp0 and recovery requirements before frontend or core application development. Experiments use synthetic data only and must be isolated from production and KKH.

A POC is a bounded experiment. It must not become a parallel unfinished product or be treated as production code.

## 2. Owner-accepted target platform under test

- Cloudflare Pages for the responsive PWA.
- Cloudflare Workers for authenticated commands and bounded reads.
- Cloudflare D1 for canonical relational state and atomic business commands.
- Private Cloudflare R2 for evidence bytes.
- IndexedDB for bounded offline work packets and durable outbox.
- Candidate identity provider (Firebase Authentication Spark or alternative free option) for identity only.
- Company-controlled archive/backup independent from primary storage.

Every provider's current free-tier terms, quotas, account eligibility, and shutdown/billing risks must be checked at the time of decision. Do not enable billing as a fallback.

## 3. POC controls

- Separate test resources; never use production D1/R2/identity projects.
- Synthetic Customers, Work Locations, users, GPS/Dashcam, Tickets, Batches and evidence only.
- No real NIK, phone, IMEI, GSM, customer names, or KKH exports.
- Feature flags disabled by default.
- Record exact tool/runtime versions, test parameters, commit SHA, raw result, limitations and conclusion.
- Stop if an experiment requires paid service or risks touching production.
- Do not conduct broad hosted load tests before local host-like simulations pass and a narrow hosted test is explicitly approved.

## 4. POC-01 — D1 atomicity and ownership concurrency

Prove:
- two simultaneous claims for one Ticket result in exactly one active claim;
- Start requires the active claim owner;
- simultaneous Start attempts cannot create duplicate active executions;
- Submit Pending and Submit Completion racing produce one valid transition;
- active claim and execution release are atomic with status change;
- stale expected version is rejected;
- idempotent retry returns original result;
- same command ID with different payload is rejected;
- Ticket/Batch reference allocation is globally unique under concurrency;
- active GPS/Dashcam identity uniqueness is same-field-type;
- one active Batch membership per Ticket;
- Batch close racing with AttachTicket has one consistent outcome;
- WITA midnight Pending job is idempotent and handles claimed-unstarted and IN_PROGRESS Tickets;
- Batch membership is unchanged by daily Pending.

Evidence: concurrent request harness, final D1 rows, event/receipt counts, reproducible test output.

## 5. POC-02 — D1 schema, constraints and query budget

Prove:
- Report Ticket can be inserted with Customer only and null Work Location/Vehicle ID;
- Operational Ticket rejects missing Customer, Work Location or Vehicle ID;
- Work Location belongs to selected Customer;
- Batch and member Ticket have same Customer + exact Work Location;
- Report Ticket cannot join Batch;
- status/enum and active-history constraints behave as designed;
- keyset pagination returns stable pages without duplicates;
- queue scope filters are index-supported;
- no unbounded COUNT/full-table scans in common views;
- whole-system daily row-read/write budget stays within the internal reserve.

Workload scenarios must include initial 80–150 Tickets/day, 8–10 concurrent users and future 8–15× volume. Future concurrency must be modelled separately rather than assumed to multiply by the same factor.

Internal planning ceiling from the current baseline: 3.5M D1 rows read/day and 70K rows written/day, preserving 30% reserve against cited free-tier limits. This is not a guaranteed provider capacity and must be rechecked.

## 6. POC-03 — Workers request/CPU and safe degradation

Measure:
- authenticated API request count and CPU;
- queue/detail reads;
- claim/start/submit/verify commands;
- daily Pending scheduler;
- sync commands and cursor reads;
- attachment metadata operations;
- report schedule generation;
- error/retry behavior under quota pressure.

Prove safe degradation:
- defer noncritical reports/uploads;
- preserve local evidence;
- prioritize canonical state integrity and acknowledgement;
- show actionable Superuser alert;
- no automatic paid fallback, auto-upgrade or data deletion.

## 7. POC-04 — Private object storage and attachment integrity

Prove:
- private object access; anonymous and cross-user reads denied;
- server-generated opaque object keys;
- short-lived scoped upload authorization;
- file type/size validation;
- SHA-256 verification;
- upload retry after response loss is idempotent;
- D1 metadata and R2 object reconciliation;
- orphan detection and safe cleanup;
- local Blob retained until server confirms integrity and metadata.

Do not finalize attachment limits until OPEN-006 and OPEN-007 are resolved.

## 8. POC-05 — Offline persistence and encryption

Prove on real supported Android/browser devices:
- bounded authorized work packet only;
- local account partitioning on shared device;
- encrypted evidence and sensitive metadata;
- offline lease valid for 24 hours and expired behavior;
- logout warning with unsynced data;
- browser/process crash and restart;
- storage quota exhaustion;
- account switch without cross-account visibility;
- device revocation while offline and next reconnect behavior;
- key unlock and controlled recovery.

Prototype AES-GCM alone is not proof of production-grade offline security. Key derivation, device key storage, unlock, recovery, revocation and metadata minimization must be independently reviewed.

## 9. POC-06 — Offline sync, idempotency and conflict

Prove:
- immutable command ID + canonical payload hash;
- same ID/same payload returns original receipt;
- same ID/different payload rejected;
- expected version prevents stale overwrite;
- per-Ticket outcomes independent;
- command batch maximum 10;
- local payload retained until explicit server acknowledgement;
- READY_TO_SYNC is never displayed as server accepted;
- revoked account/device cannot submit new commands;
- conflict preserves evidence for Superuser review;
- WITA server time controls canonical ordering.

## 10. POC-07 — Backup, archive and restore

Prove:
- daily external backup can be produced without paid service;
- backup includes canonical D1 data, required configuration, audit, receipts/tombstones and evidence inventory;
- checksum/manifest can detect corruption;
- independent copy exists outside primary storage;
- restore into isolated environment succeeds;
- referential integrity and evidence hashes match;
- selected evidence can be searched/retrieved;
- measured RPO/RTO are recorded;
- no canonical compaction occurs unless backup is recent (<48h), RESTORE_VERIFIED, and newer than the receipt being compacted.

Capacity of the actual company-controlled archive must be measured before approval.

## 11. POC-08 — WITA scheduler and reference boundaries

Prove:
- WITA calendar-date boundary exactly once;
- UTC storage and WITA derivation are consistent;
- year boundary reference sequence;
- official Ticket/Batch references allocated online only;
- no duplicate reference under concurrent allocation;
- daily Pending job idempotency;
- no effect on unrelated statuses or Batch lifecycle;
- recurring report schedule uses only current period and no backfill.

## 12. POC-09 — End-to-end Rp0 feasibility

Build a cost ledger:
- service/product and plan;
- current quota and restrictions;
- expected request/storage/operation volume;
- safety reserve;
- account eligibility/limitations;
- billing requirements;
- failure/degradation behavior;
- verification date and official source.

Any unavoidable paid recurring dependency fails the Rp0 gate until owner approves a policy change.

## 13. POC evidence report template

Each POC report records:
- POC ID and objective;
- hypothesis and pass/fail thresholds;
- synthetic data shape;
- isolated environment and versions;
- exact steps and commands;
- commit SHA and CI run;
- raw metrics/results;
- observed failure modes;
- known limitations;
- cost impact;
- conclusion: PASS / FAIL / INCONCLUSIVE;
- reviewer and date.

## 14. Exit criteria

The selected stack is technically eligible for application build only when:
- POC-01 atomicity/ownership tests pass;
- POC-02 schema/query-budget tests pass;
- POC-03 safe degradation is demonstrated;
- POC-04 private evidence integrity passes;
- POC-05 offline encryption/account isolation passes on physical Android devices;
- POC-06 sync idempotency/conflict preservation passes;
- POC-07 full restore and archive retrieval pass;
- POC-08 WITA boundaries and reference allocation pass;
- POC-09 Rp0 plan is verified;
- no unresolved critical/high risk remains unaccepted.

A PASS does not authorize production deployment. It only supports a later owner decision to begin implementation.

**End of Technical Proof of Concept Plan v2.0**


## Final Policy Inputs for POC (2026-12-24)

All synthetic POC scenarios must use the final stage/evidence and Master Data rules:
- six ordered Ticket stages and two Batch mobilization activities;
- operational Ticket photo evidence per stage; Report Ticket document evidence/final PDF;
- JPEG <=1 MB/960x960, PDF <=5 MB, 20 photos + 5 PDFs/Ticket;
- GPS SN/IMEI/Unit ID/GSM required and unique by same field type; Dashcam IMEI required/unique; SN/GSM optional;
- no Vehicle Master; Vehicle ID duplicates allowed across Customers with per-Customer+Vehicle active-device constraints;
- Dismantle only from Active; linked Dismantle transaction; Pending Validation excluded;
- one-time activation code and one active device per user;
- daily encrypted Google Drive backup and isolated restore; receipt payload 30 days/tombstone permanent;
- reports generated at 00:00 WITA for the just-completed period, no backfill.
POC remains a technical proof obligation. No result is considered PASS without reproducible test output, exact commit, environment and limitations.



## Current Rp0 Capacity Baseline (2026-12-24)

Use [RP0-PROVIDER-CAPACITY-BASELINE-2026-12-24.md](RP0-PROVIDER-CAPACITY-BASELINE-2026-12-24.md) as the current public-quota reference. The POC must test D1 500 MB/database + 5 GB/account, 5M rows read/day, 100K rows written/day; Workers 100K requests/day + 10ms CPU/request; R2 10GB-month + Class A/B allowances; Firebase Spark 3,000 DAU for most providers; and actual Google Drive storage capacity.
The six-stage photo requirement creates a critical storage risk: 50–100 operational Tickets/day x six photos x up to 1MB = 9–18GB new evidence per 30 days. The current R2 free allowance is not sufficient to assume sustainable long-term retention. This must be proven against real compressed image distributions and a company-controlled archive with existing capacity. Do not weaken the photo requirement or use paid fallback.




## CI validation evidence — Run 481 (2026-12-24)

- GitHub Actions run: https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51541480939
- Tested commit: `fce155aced43645686c704569f20061220fb435e`
- DDL syntax/core constraint validator: PASS.
- Isolated DDL/Worker compatibility suite: 62/62 PASS.
- Work Packet schema experiment: 6/6 PASS.
- IndexedDB/offline outbox suite: 27/27 PASS.
- Real Chromium offline browser smoke: 10/10 PASS.
- Total automated test cases in this run: 105 PASS, 0 reported failures.
- Historical Group-centric POC-01 A-E suite was intentionally excluded from this run.

Evidence boundary: these are local SQLite/D1-compatible, Work Packet, IndexedDB and Chromium network-emulation tests. They do not prove hosted Cloudflare D1/R2, whole-system daily quota, real Android camera/browser behavior, live Firebase, Google Drive backup/restore, or production security. No production/KKH data was used.



## Main branch final validation

- Main merge commit: `05bfae6651f8e3f833c1de4cfd11033a52144af1`.
- Main Actions run: https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51541906440 — PASS.
- DDL/Worker compatibility 62/62; Work Packet 6/6; IndexedDB/offline 27/27; Chromium offline browser 10/10; total 105/105.
- Documentation/API validation on latest main: https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51542266470 — PASS.
- This remains local CI evidence only, not hosted Cloudflare D1/R2 or physical Android validation.

**End of Technical Proof of Concept v2.0**
