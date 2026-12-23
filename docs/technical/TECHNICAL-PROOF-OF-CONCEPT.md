> **HISTORICAL / SUPERSEDED DOCUMENT — RECONCILIATION REQUIRED.** This document predates the current Ticket-centric redesign and may contain Ticket Group, Group Claim, Processor Lock, or Group-level workflow assumptions. It is retained for traceability and may be reused only after each section is reconciled with the [Consolidated Engineering Baseline v1.0](../architecture/PT-TPB-CONSOLIDATED-BASELINE-v1.0.md). It is not current implementation authority or production approval.

# Technical Proof of Concept — PT TPB Operational Management System

| Metadata | Value |
|---|---|
| Document ID | PTTPB-POC-001 |
| Version | 1.0 |
| Status | Mandatory pre-implementation validation |
| Related | Implementation Plan v1.0; Architecture v0.3; API Specification v1.0; Test Strategy v1.0 |
| Selected platform | Cloudflare Workers, D1, R2, Pages |
| Cost constraint | Rp0; no paid tier, overage, auto-upgrade or paid fallback |

## 1. Purpose and Decision Rule

This document defines small, isolated experiments to determine whether the selected Cloudflare free-tier services can implement PT TPB's mandatory correctness, security, offline, archive, and cost requirements.

A POC is evidence, not a demonstration video. Every result must include source code/commit, environment, test data, execution procedure, raw logs, measured results, pass/fail decision, and reviewer.

Do not begin full application feature development until all mandatory POC gates pass or an explicit architecture decision is approved by the owner. A failed POC must not be made to pass by weakening a locked business rule.

## 2. POC Environment and Controls

- Use a dedicated Cloudflare test account/project and isolated D1/R2 resources.
- Use synthetic records only; no production PT TPB data or photos.
- Confirm current free-tier limits, terms, region/availability, and account eligibility on the actual test date.
- Disable billing/paid fallback where account controls allow; do not enable a paid product to complete a test.
- Record Cloudflare account-level constraints and any feature unavailable on the free tier.
- Keep secrets in local environment or approved secret store; never commit them.
- Pin dependency versions and record runtime/browser versions.
- Each experiment must be repeatable from a clean test dataset.
- Record request IDs, transaction outcomes, timing, resource consumption, and error responses.
- Use a dedicated branch; do not merge POC-only shortcuts into production code.

## 3. Mandatory Gate Summary

| Gate | Experiment | Critical pass condition |
|---|---|---|
| POC-01 | D1 atomicity and concurrency | No duplicate lock, identity, or reference; no partial Group cancellation |
| POC-02 | D1 transaction behavior | All critical multi-row changes commit or roll back as one logical transaction |
| POC-03 | Workers/D1 quota and performance | Representative workload stays within free-tier limits with safe margin |
| POC-04 | R2 private evidence storage | Unauthorized access denied; evidence integrity verified |
| POC-05 | Offline encrypted storage | Account isolation, encryption, logout persistence and recovery behavior pass |
| POC-06 | Sync and conflict handling | Idempotent replay; stale events never overwrite server-authoritative state |
| POC-07 | Local archive and backup | Checksums, searchable index, encryption and independent restore pass |
| POC-08 | End-to-end Rp0 operation | No paid dependency or automatic billing path; all required components work together |

Any Critical failure blocks production architecture approval.

## 4. POC-01 — D1 Atomicity and Concurrency

**Owner decision (22 Dec 2026):** The Cloudflare ecosystem is selected as the platform family for PT TPB, consistent with the existing KKH implementation experience. POC-01 does not reopen the platform-family decision. It validates whether the selected D1 transaction patterns and constraints are adequate. If a D1 pattern fails, evaluate a corrected D1-native pattern first; any alternative must remain within the Cloudflare ecosystem, satisfy Rp0, and preserve all data-integrity rules unless the owner explicitly changes the decision.

### Objective

Prove that D1 can enforce unique ownership, identity, and reference allocation under concurrent requests.

### Test fixtures

Create synthetic tables/records for:
- Ticket Groups and Tickets;
- active Processor Locks;
- device identity registry;
- Ticket and Group references;
- Group/Ticket status and audit events.

Use unique test-run IDs so experiments can be repeated without collision.

### D1 implementation semantics to validate

- D1 does not accept interactive transaction-control statements through Worker bindings. Multi-statement atomic work must use `DB.batch([...])`, which executes statements in order in one SQLite transaction.
- Conditional state changes must not use an unprotected read-then-write sequence. Use guarded writes such as `INSERT ... SELECT ... WHERE ...` or `UPDATE ... WHERE ... RETURNING`, backed by unique indexes/constraints.
- Each D1 database processes queries one at a time. Concurrent requests are queued; the test therefore measures contention, queue/error behavior, and serialized outcomes. It must not describe D1 as executing parallel SQL transactions.
- The test harness must preserve raw errors and distinguish conflicts from overload/availability failures.

**A. Simultaneous Group Batch Claim**
1. Create one Group with multiple eligible Tickets.
2. Launch at least 20 concurrent claim attempts from separate simulated users for the same Group.
3. Repeat at least 100 rounds.
4. Record successful claimant, rejected requests, lock rows, ownership rows, and audit events.

Pass:
- Exactly one claimant succeeds for the Group.
- No Ticket has more than one active Processor Lock.
- No partial ownership state remains.
- Every accepted claim has its corresponding audit event.
- Losing requests receive a stable conflict response.

**B. Simultaneous Ticket Lock**
1. Have at least 20 clients attempt Start Working for the same Ticket.
2. Repeat at least 100 rounds.
3. Verify the resulting lock owner and lock history.

Pass:
- Exactly one active lock exists.
- Only the winning user can progress the Ticket.
- Rejected requests do not create phantom ownership or audit claims.

**C. Duplicate Device Identity**
1. Simultaneously attempt to register the same IMEI against separate Active GPS/Dashcam records.
2. Repeat for SN, Unit ID, and GSM.
3. Test cross-type entity use (GPS vs Dashcam) for the same identity field.
4. Test reuse only after prior record becomes Nonactive and its identity period is closed.

Pass:
- Exactly one Active record can own each same-type identity value.
- Optional NULL identities do not collide.
- Reuse is blocked until the prior identity period is closed and permitted.
- Database-level constraint or transaction mechanism is the final protection, not only a pre-check query.

**D. Reference Allocation**
1. Generate at least 10,000 Ticket references and 2,000 Group references under concurrent requests.
2. Repeat the test from clean datasets.
3. Resolve provisional Customer/Location references after allocation.

Pass:
- No duplicate reference.
- Reference remains unchanged after provisional resolution.
- Reference is not derived from Customer Code, Location Code, or year-based sequence.
- Allocation failure does not leave an orphan Ticket/Group or consumed reference without a documented retry rule.

**E. Atomic Group Cancellation**
1. Create Groups containing eligible, Closed, and already Cancelled Tickets.
2. Concurrently submit Group cancellation and Ticket completion/verification actions.
3. Force failures at controlled points in the transaction.

Pass:
- Eligible Tickets are cancelled all-or-nothing.
- Closed/already Cancelled Tickets remain unchanged.
- A failed transaction leaves no partial Group cancellation.
- Progress, photos, ownership history and audit are preserved.
- The winning transaction order is deterministic and auditable.

### Required evidence

- Schema and constraint definitions.
- Test harness source and commit.
- Concurrency level, rounds, timing and raw outcomes.
- Database snapshots before/after.
- Failed request/error samples.
- Audit consistency report.

## 5. POC-02 — D1 Transaction and Failure Semantics

### Objective

Verify actual D1 transaction behavior for multi-row business operations.

### Experiments

- Execute a transaction that updates Ticket status, releases Processor Lock, appends ownership history, and appends audit.
- Inject a failure after each individual mutation step.
- Verify all changes commit together or none commit.
- Test optimistic version conflict for simultaneous edits.
- Test retry after timeout/connection interruption using the same idempotency key.
- Test foreign-key and unique-constraint behavior.
- Test migration rollback or forward-repair on a disposable database.

Pass:
- No partially committed critical operation.
- Duplicate retry does not duplicate business action or audit event.
- Version conflict is explicit and preserves both submitted/current versions for review.
- Database constraints reject invalid references and duplicate active identities.
- The chosen implementation pattern is supported by current D1 semantics and documented limits.

Stop condition:
If D1 cannot provide the required transaction/constraint semantics for a critical workflow, do not implement that workflow on a weaker read-then-write pattern. Return to architecture decision while preserving Rp0.

## 6. POC-03 — Workers, D1 and Free-Tier Capacity

### Objective

Establish measured resource use and a realistic operating envelope under the free plan.

### Representative workload

Seed a synthetic dataset representing:
- 20 HO users plus site users across multiple locations;
- at least 10,000 Tickets and 5,000 Ticket Groups;
- at least 5,000 device records;
- realistic queue filters and pagination;
- stage and audit histories;
- repeated photo metadata lookups;
- concurrent sync batches and report requests.

Scale tests upward where practical; record dataset limits.

### Measurements

- Workers requests per user workflow and per day-equivalent workload.
- CPU time per API invocation.
- D1 rows read/written per workflow.
- D1 query latency and query plan/index usage.
- D1 database size and growth projection.
- Sync batch size and retry amplification.
- Report execution time and resource consumption.
- Error/429/503 rate at load.
- Headroom against the currently published free-tier limits.

Pass:
- Critical workflows remain within current free-tier quotas under the agreed representative workload.
- Queries use suitable indexes and bounded result sets.
- No unbounded scan or uncontrolled retry loop.
- At 80% projected quota, alerts and safe degradation activate.
- At hard limit, no false success, data loss, or paid fallback occurs.

The test report must state the workload assumptions. Do not convert a small synthetic test into an unsupported claim of unlimited capacity.

## 7. POC-04 — R2 Private Evidence Storage

### Objective

Prove secure evidence upload, retrieval, retention metadata and integrity.

### Experiments

1. Upload JPEG test files at the allowed maximum (960×960 px and 1 MB) and below the maximum.
2. Verify server-side metadata, file size, MIME type and checksum.
3. Attempt unauthenticated access, cross-user access, cross-location access, expired upload authorization, and modified object key access.
4. Simulate interrupted upload and retry.
5. Replace a photo while preserving the prior evidence record.
6. Test object version/reference behavior and deletion guard.
7. Test quota-limit and R2 operation failures.

Pass:
- Bucket/object access is private; direct unauthorized access is denied.
- Upload authorization is short-lived and scoped to the intended object/action.
- Server verifies association and checksum before marking evidence accepted.
- Retry is idempotent or safely produces a distinct, auditable upload attempt.
- Failed upload is never shown as accepted evidence.
- Replaced evidence retains original record and audit linkage.
- No public permanent URL is required by the application.

## 8. POC-05 — Encrypted Offline Storage and Account Isolation

### Objective

Prove that browser/device offline storage can protect unsynced data and isolate accounts sharing one physical device.

### Required design to test

- Use browser-supported cryptography with authenticated encryption.
- Derive or unwrap per-account data-encryption keys through a documented secure process.
- Do not store raw encryption keys alongside ciphertext.
- Partition local records by immutable account ID and device ID.
- Keep event IDs and evidence IDs unique and immutable.
- Define key loss, password reset, logout, account deactivation and device-loss behavior.
- Avoid claiming that browser storage is protected against a fully compromised device or malicious local administrator.

### Experiments

1. Store synthetic Ticket details, photos and unsynced events while online, then disconnect.
2. Close/reopen browser and device; verify authorized account can resume.
3. Log out with unsynced data; verify warning and encrypted persistence.
4. Log in as a second account on the same device; attempt to enumerate/read/change/sync first account data.
5. Modify local ciphertext, metadata and event payload.
6. Test expired/revoked account session while offline, then reconnect.
7. Test password reset and account deactivation with pending local data.
8. Test storage quota exhaustion and interrupted writes.
9. Test recovery path for deactivated account without reactivating it.
10. Simulate device loss and verify the system does not falsely claim unsynced data is recoverable.

Pass:
- Account B cannot read, alter or sync account A's offline data.
- Data is encrypted at rest using authenticated encryption; tampering is detected.
- No raw key is stored with ciphertext.
- Logout preserves encrypted pending data and clearly warns the user.
- Account deactivation/revocation is enforced on reconnect; server-authoritative events are reconciled.
- Key recovery procedure is documented, tested, and does not require a paid service.
- If key/data recovery is impossible after device loss, the user is told that unsynced work must be redocumented, consistent with the approved policy.

Critical design decision:
Do not assume that a password-derived key can safely support password reset, multi-device recovery, and deactivated-account recovery without a separate key-wrapping design. Demonstrate the complete lifecycle before approving the design.

## 9. POC-06 — Offline Sync, Idempotency and Conflict Reconciliation

### Objective

Prove offline events can sync without duplication or overwriting server-authoritative state.

### Experiments

- Submit the same event repeatedly with identical event_id.
- Submit events out of order.
- Submit an event based on an old server entity version.
- Release/transfer a Ticket on server while old Processor has pending offline work.
- Cancel a Ticket while a device holds unsynced events.
- Deactivate an account with unsynced events.
- Interrupt sync after server commit but before client receives acknowledgement.
- Submit conflicting stage/evidence changes from two clients where the workflow allows testing.

Pass:
- Duplicate event delivery returns the original result and does not duplicate effects.
- Server cancellation, release, transfer and deactivation cannot be undone by stale offline events.
- Old Processor's local data is preserved as Offline Pending Data.
- Conflicting server/client versions remain available for Superuser reconciliation.
- No accepted photo or event is silently discarded.
- Every event has traceable actor, device, event ID, base version, sync outcome and audit record.
- Client displays Pending Sync, Synced, Conflict or Failed states accurately.

## 10. POC-07 — Company-Controlled Local Photo Archive

### Objective

Prove archive package integrity, searchability, encryption and independent recoverability without a paid service.

### Experiments

1. Create a test archive with at least 1,000 synthetic evidence files and metadata records.
2. Generate a manifest containing immutable file ID, checksum, byte count, Ticket/Group/device relation, timestamps, retention metadata and archive locator.
3. Encrypt archive files and metadata/index according to the selected design.
4. Create a second independent backup and an offline copy.
5. Simulate incomplete copy, corrupted file, missing file, wrong metadata link and unavailable backup.
6. Search by Ticket Number, Group Number, device identity, date and file ID.
7. Restore a selected file and a complete test batch to a clean location.
8. Verify checksums after restore.
9. Attempt retrieval without authorized Superuser procedure.

Pass:
- Every file has a verifiable checksum and searchable metadata.
- Missing/corrupt/mismatched files are detected.
- Archive and independent backup are encrypted with separately protected keys.
- Search results map to the correct Ticket/Group/device.
- Restore produces byte-identical content as verified by checksum.
- Unauthorized retrieval is denied.
- Failure never triggers deletion of R2 primary.
- Tested storage capacity is sufficient for current eligible photos plus independent backup, without buying new hardware/services.

If existing company storage is insufficient, stop the archive release gate and present capacity options. Do not assume an unverified device or disk is adequate.

## 11. POC-08 — End-to-End Rp0 and Degradation

### Objective

Prove the complete selected service combination can operate without recurring paid cost and fail safely at limits.

### Experiments

- Deploy static UI to Pages, API to Workers, database to D1, private evidence to R2.
- Run login, Customer search, device lookup, Ticket creation, Batch Claim, lock, stage, photo upload, completion, PIC verification and report flows.
- Trigger simulated quota thresholds and hard-limit responses where safely possible.
- Inspect account billing configuration and usage dashboard.
- Review build pipeline, dependencies, external services and DNS/domain dependencies.
- Verify no custom domain purchase or paid email/WhatsApp service is required for MVP.
- Confirm no automatic upgrade, overage or paid fallback is configured.

Pass:
- All required MVP components operate within current free-tier terms and quotas.
- No mandatory recurring paid dependency exists.
- At quota pressure, affected functions degrade safely and both Superusers are notified.
- Existing data and unsynced evidence are preserved.
- No automatic billing or paid fallback is activated.

## 12. Evidence and Reporting Template

Each POC experiment report must contain:

| Field | Required content |
|---|---|
| POC ID | POC-01 through POC-08 |
| Experiment | Exact experiment name |
| Date/time | Timestamp and WITA timezone |
| Environment | Cloudflare account/project, browser/runtime versions |
| Commit | Git commit SHA |
| Configuration | D1/R2/Workers settings and relevant limits |
| Dataset | Synthetic dataset size and generator version |
| Procedure | Reproducible numbered steps |
| Expected result | Exact pass conditions |
| Actual result | Measurements and observed behavior |
| Evidence | Logs, screenshots, query results, checksums, test output |
| Result | PASS / FAIL / BLOCKED |
| Defects | Linked issue IDs and severity |
| Reviewer | Person reviewing evidence |
| Decision | Proceed / repeat / redesign / stop |

## 13. Overall Exit Criteria

The POC program passes only when:
- POC-01 through POC-08 have evidence and reviewer sign-off.
- All Critical and High failures are resolved and retested.
- D1 correctness guarantees are proven under concurrency.
- Offline encryption, account isolation, key lifecycle and sync conflict handling are proven.
- Private R2 evidence handling is proven.
- Local archive and independent backup restore are proven.
- Free-tier capacity has measured headroom for the agreed workload.
- Rp0 operation is verified without automatic paid billing/fallback.
- No approved business rule has been weakened.

A POC marked BLOCKED is not a pass. A screenshot of a successful happy-path demo is not sufficient evidence.

## 14. Decision Outcomes

**Proceed:** all mandatory gates pass. Finalize detailed API schemas and database migration v1.

**Repeat:** test harness or environment was invalid/incomplete; correct and rerun.

**Redesign:** requirement is implementable, but the selected technical approach fails. Propose a compliant alternative and assess Rp0/security/data impact.

**Stop:** no viable Rp0 implementation can satisfy a mandatory business or security rule. Present evidence and alternatives to the owner before further implementation.

**End of Technical Proof of Concept**
