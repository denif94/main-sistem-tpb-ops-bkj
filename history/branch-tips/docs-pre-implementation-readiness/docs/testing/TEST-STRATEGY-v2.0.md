# Test Strategy v2.0 — PT TPB Operations Management System

| Field | Value |
|---|---|
| Document ID | PTTPB-TEST-002 |
| Version | 2.0 |
| Status | Strategy baseline; detailed cases and numeric performance budgets pending |
| Depends on | PRD v2.0; Architecture v2.0; API Contract v1.0; Permission Matrix v2.0 |
| Build authorization | Not granted |

## 1. Quality objectives

1. No unauthorized Customer, Work Location, Ticket, Batch, evidence, or report access.
2. No duplicate active Ticket claim, execution, or Batch membership.
3. No invalid Ticket/Batch state transition.
4. No unsynced evidence loss after crash, reconnect, conflict, quota pressure or retry.
5. No duplicate canonical effects from repeated command IDs.
6. WITA date boundaries and references are deterministic.
7. Rp0/free-tier limits are respected with reserve.
8. Backup can be restored and verified, not merely created.
9. UI reflects canonical server state and clearly distinguishes local sync states.
10. KKH remains independent.

## 2. Test levels and environments

| Level | Environment | Purpose |
|---|---|---|
| Static/document validation | CI | Markdown/link/schema consistency, forbidden legacy terminology scan |
| Unit | Local Node/Vitest | Pure validation, WITA period logic, sorting, policy rules |
| Database integration | Local D1-compatible SQLite/Workers runtime | Constraints, transaction semantics, indexes, receipts |
| API integration | Local Worker + synthetic auth | Authentication, role/scope, command validation, errors |
| Browser integration | Real Chromium + IndexedDB | Offline persistence, account isolation, retry and conflict UX behavior |
| Physical device | Supported Android/browser matrix | Camera, storage, offline, crash/restart, encryption/key lifecycle |
| Provider sandbox | Isolated nonproduction accounts only | D1/R2/identity-provider semantics and quota behavior after local pass |
| Recovery drill | Isolated restore environment | Full backup restore, evidence integrity and measured RPO/RTO |
| UAT | Controlled synthetic or approved test data | User workflow and operational acceptance |

Never use KKH or production data in POC/testing. Hosted tests must be narrowly scoped and explicitly approved after local validation.

## 3. Requirement traceability

Every requirement must map to:
- source PRD/decision ID;
- design/API/data model section;
- test group and case IDs;
- evidence artifact;
- exact tested commit SHA and CI run;
- pass/fail and unresolved defect.

Use the [Requirement Traceability Matrix](../readiness/REQUIREMENT-TRACEABILITY.md). A route returning HTTP 200 is not proof that its business requirement is satisfied.

## 4. Mandatory functional test groups

### Authentication and account
- active/inactive/suspended account;
- invalid/expired/revoked session;
- registered/revoked device;
- secure invite/reset;
- profile self-view and forbidden profile edits;
- Superuser parity and last-active-Superuser protection if approved.

### Authorization and scope
- every role × action;
- assigned and unassigned Work Location;
- expired/future scope;
- Report Ticket with Customer scope and null Work Location;
- direct API call bypassing hidden UI controls;
- attachment and export cross-scope attempts.

### Customer/Location/Device Master
- Customer Code uniqueness/history;
- PIC1/PIC2 validation and history;
- Customer/Work Location relationship;
- active/nonactive transitions;
- same-type IMEI/SN/Unit ID/GSM uniqueness across GPS/Dashcam;
- Dashcam Offline clears Unit ID/GSM;
- Nonactive device clears GSM and requires Dismantle Date;
- active device has blank Dismantle Date;
- reinstallation reuses physical device identity and creates new installation period;
- Superuser-only official Master Data edits.

### Ticket creation and queue
- Operational Ticket requires Customer, controlled Work Location, free-text Vehicle ID;
- Report Ticket requires Customer only, no Vehicle ID or Work Location;
- invalid Customer/Location relationship;
- queue only REVISION/QUEUED/PENDING;
- Customer filter does not bypass scope;
- Report Ticket visibility with null Work Location;
- page size 10 and stable keyset cursor;
- deterministic queue sort: REVISION first, then oldest created time, then stable Ticket ID;
- duplicate/invalid query parameters.

### Claim and execution
- simultaneous competing claims;
- claim remains separate from Ticket status;
- first valid claim wins exactly once;
- Start requires current claim owner;
- duplicate Start rejected/idempotent;
- Submit Pending/Completion atomically ends execution and releases claim;
- re-claim from Pending/Revision;
- Superuser force release with reason/audit;
- team membership does not grant execution ownership.

### WITA Pending scheduler
- exact 23:59:59 → 00:00 boundary;
- claimed but unstarted QUEUED Ticket;
- IN_PROGRESS Ticket;
- unclaimed QUEUED unaffected;
- AWAITING_VERIFICATION unaffected;
- CLOSED/CANCELLED unaffected;
- repeated scheduler execution idempotent;
- Batch remains open and membership unchanged.

### Verification and Revision
- selected Supervisor can approve/return;
- wrong verifier denied;
- approval closes only AWAITING_VERIFICATION;
- return requires controlled reason and creates REVISION;
- no REJECTED state;
- evidence/history retained;
- role separation rules enforced.

### Mobilization Batch
- one Customer and exact Work Location;
- creator default PIC and Supervisor PIC change;
- add while OPEN/IN_PROGRESS;
- reject add after RETURNING;
- suggestion same Customer/location and optional selection;
- Report Ticket cannot join Batch;
- one active membership per Ticket;
- close/cancel membership effects do not mutate Ticket status;
- Pending/AWAITING_VERIFICATION can remain when no active execution;
- claimed-but-unstarted disposition required;
- next trip requires new Batch.

### Evidence and attachments
- required evidence cannot be skipped;
- file type/size validation;
- SHA-256 mismatch rejection;
- retry after object write/response loss;
- private object access;
- original evidence preserved after correction;
- local Blob retained until server acknowledgement;
- quota exhaustion never deletes local evidence.

### Reports
- Daily/Weekly/Monthly WITA periods;
- no backfill;
- owner/verifier assignment;
- append-only schedule versions;
- same schedule-period retry idempotent;
- old generated Ticket unchanged after schedule edit;
- final report output required;
- export permission and scope.

## 5. Security tests

- IDOR and cross-customer/location reads/writes.
- Role and actor spoofing.
- CSRF/CORS/session misuse as applicable.
- XSS and malicious attachment metadata.
- SQL injection and query parameter abuse.
- Rate/burst/quota abuse and unbounded pagination.
- Secret leakage in Git, bundle, artifacts and logs.
- Device revocation and offline residual access.
- CSV/XLSX formula injection.
- Audit tampering and privileged action traceability.

## 6. Concurrency and transaction matrix

At minimum run simultaneous requests for:
- two users claiming the same Ticket;
- two starts on the same claim;
- submit Pending racing with submit Completion;
- verification racing with cancellation;
- two reference allocations at the same sequence;
- two active memberships for one Ticket;
- Batch close racing with AttachTicket;
- Batch RETURNING racing with AttachTicket;
- duplicate scheduler invocation at WITA midnight;
- duplicate recurring report generation;
- attachment confirmation retry after response loss.

Expected result: one valid canonical outcome per entity, no duplicate active records, no lost audit/receipt, and stable retry responses.

## 7. Performance and free-tier capacity

The load model must include:
- 50–100 operational Tickets/day;
- 30–50 Report Tickets/day;
- total 80–150 Tickets/day initially;
- 8–10 concurrent Ticketing users initially;
- future volume scenario 8–15× without assuming concurrency scales identically;
- Customer/Location/Device reads;
- queue and detail reads;
- claim/start/submit/verify;
- daily Pending scheduler;
- attachment metadata and R2 operations;
- sync cursor and command receipts;
- reports, audit, backup and archive work.

Internal D1 target from the current planning baseline: at most 3.5M rows read/day and 70K rows written/day (30% reserve against cited free-tier limits). Re-verify actual provider limits before use. Whole-system measurement is authoritative; isolated endpoint benchmarks are not capacity proof.

## 8. Offline and recovery tests

- offline lease valid/expired;
- browser refresh/close/reopen;
- Android process killed/restarted;
- device storage nearly full;
- account switch on shared device;
- logout with unsynced evidence;
- device revoked while offline;
- stale Ticket ownership/status on reconnect;
- same command ID/same payload;
- same command ID/different payload;
- partial per-Ticket sync success;
- local Blob preserved until server ACK;
- backup restore of D1 metadata and object archive;
- checksum and referential-integrity reconciliation.

## 9. Defect severity and release gates

- Critical: data loss, unauthorized access, duplicate active owner, bypassed verification, secret exposure, corrupted backup, paid billing unexpectedly activated. Release blocker.
- High: core Ticket workflow unavailable, offline evidence loss risk, wrong scope, wrong WITA boundary. Release blocker.
- Medium: feature degradation with safe workaround. Owner decision for release.
- Low: cosmetic/noncritical usability issue.

No critical/high defect may be waived silently.

## 10. UAT and acceptance

UAT roles: Technician, Supervisor, Manager, Superuser. Scenarios must use synthetic data or separately approved masked test data. Each UAT case records actor role, scope, preconditions, steps, expected result, evidence, actual result, defect, tester and date.

UAT does not replace security, concurrency, offline, quota or restore tests.

## 11. Test evidence package

Every release candidate must publish:
- test plan and traceability matrix;
- exact commit SHA;
- CI run URLs and job summaries;
- test artifacts and logs without secrets;
- coverage of negative/concurrency/offline/recovery paths;
- quota simulation results;
- security review results;
- backup restore evidence and measured RPO/RTO;
- unresolved defects and accepted risks;
- UAT sign-off.

**End of Test Strategy v2.0**


## Binding Acceptance Addendum (2026-12-24)

Add these required test groups to the test catalogue:
- **Stage progression:** six ordered Ticket stages; required per-type evidence; stage skip denied; corrected evidence append-only.
- **Master Data:** immutable Customer Code; PIC1/PIC2 pair rules; no Vehicle Master; duplicate Vehicle ID across Customers; one active GPS and one active Dashcam per Customer+Vehicle ID; GPS four required identity fields; Dashcam identity/status rules; Pending Validation restrictions; linked Dismantle transaction; reinstallation period.
- **Batch evidence:** outbound and return photo required; no GPS/odometer collection; Ticket evidence remains separate.
- **Permission final matrix:** Manager cannot Claim/Execute/Verify; only Superuser cancels; independent selected Supervisor; no self-verification; PIC/Supervisor Batch close.
- **Report schedules:** daily 00:00 previous day; weekly Monday 00:00 previous Monday-Sunday; monthly first day 00:00 previous month; missed schedule not backfilled; idempotent per Customer/schedule/period.
- **Attachment limits:** JPEG <=1 MB and 960x960; PDF <=5 MB; <=20 photos and <=5 PDFs per Ticket; five-year retention target; no deletion before verified archive.
- **Backup A:** 30-day full receipt payload, permanent tombstone, daily encrypted Google Drive backup, restore-verification before compaction.
- **Account/device:** one-time random activation code, 24-hour expiry, forced password creation, one active device/user, 24-hour offline lease, offline revocation residual-access tests.
All new test cases require executable evidence on the exact tested commit. This addendum does not mark any test passed.
