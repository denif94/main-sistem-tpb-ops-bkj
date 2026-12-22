# Test Strategy — PT TPB Operational Management System

| Metadata | Value |
|---|---|
| Document ID | PTTPB-TEST-001 |
| Version | 1.0 |
| Status | Quality assurance baseline |
| Depends on | PRD.md v1.1; Architecture v0.2; Data Dictionary v0.2; Permission Matrix v0.2; State Transaction v0.2; Stage Dictionary v1.0; API Specification v1.0 |
| Scope | Phase 1 Master Data; Ticketing & Monitoring |
| Cost constraint | Rp0 recurring service cost |

## 1. Purpose

Define the test levels, coverage, acceptance gates, and release evidence required to establish that Phase 1 is correct, secure, auditable, usable in field conditions, recoverable, and operable within the Rp0 service-cost constraint.

Testing validates approved requirements. It does not reopen Discovery decisions or silently relax business rules.

## 2. Quality Objectives

1. Prevent unauthorized access and cross-location data leakage.
2. Preserve data integrity, device identity uniqueness, Ticket ownership, and workflow state.
3. Ensure offline events cannot override authoritative server decisions.
4. Ensure required evidence and verification are enforced.
5. Preserve audit history and archived evidence.
6. Prove backup/restore and quota-degradation behavior.
7. Demonstrate that critical operations remain correct under concurrency.
8. Confirm all mandatory functionality works without recurring paid services.

## 3. Test Levels

| Level | Purpose | Minimum coverage |
|---|---|---|
| Static checks | Detect defects before execution | Formatting, lint, type checks, dependency/security scan |
| Unit tests | Validate isolated rules | Validators, permission evaluator, state rules, ID/reference generation |
| Integration tests | Validate module boundaries | API/database/object storage/auth/audit/sync |
| Transaction/concurrency tests | Prove atomic behavior | Claim, lock, reference allocation, identity uniqueness, cancellation |
| API contract tests | Verify endpoint behavior | Request validation, response schema, status/error codes, idempotency |
| UI tests | Verify user workflows | Role-based menus, forms, queue, stage/evidence, sync indicators |
| End-to-end tests | Verify complete business journeys | Create → claim → work → verify → close; Master Data validation |
| Security tests | Verify confidentiality and authorization | Authentication, session, access scope, injection, IDOR, secrets |
| Offline tests | Verify field operation | Offline persistence, lock prerequisite, sync, conflict, device/account isolation |
| Performance/quota tests | Verify free-tier feasibility | Workers CPU/requests, D1 reads/writes/storage, R2 operations/storage |
| Recovery tests | Verify resilience | Backup restore, archive retrieval, offline data recovery |
| User Acceptance Testing | Confirm business usability | Representative Technician, Supervisor, Manager, Superuser scenarios |

## 4. Traceability

Every test case must reference:
- PRD requirement ID or section;
- API endpoint or domain operation, where applicable;
- Permission Matrix rule;
- State Transaction or Stage Dictionary rule;
- expected result and evidence artifact;
- test data/setup;
- execution result, tester, timestamp, build/version;
- defect ID and retest result if failed.

No critical requirement may be marked tested based only on a manual visual review.

## 5. Mandatory Functional Test Suites

### 5.1 Authentication and Account

- Login, logout, password change, first-login password reset.
- One active device session per account.
- Deactivated account denied online access and cannot sync as active user.
- User can view own profile only; cannot edit protected profile fields.
- Role/location changes apply at effective date and release active Ticket locks with required reason.
- Two Superusers have equal permissions; Primary/Backup protocol does not change authorization.
- No Technical Operator account or role is created.
- Audit records account, session, role, assignment and permission changes.

### 5.2 Authorization and Data Scope

- Default deny for unspecified permission.
- Server rejects direct API calls even if UI controls are hidden.
- Technician, Supervisor, Manager and Superuser permissions match Permission Matrix.
- Global Queue visibility does not imply cross-location claim permission.
- Supervisor sees/exports assigned locations only.
- Manager scope follows configured authorization.
- Superuser sees all authorized system data.
- User cannot read another account's encrypted offline data.
- Export and archived evidence retrieval enforce access scope.

### 5.3 Customer and Location Master

- Customer Code uniqueness and historical alias search.
- Location Code uniqueness within Customer.
- Exactly one Primary Location per Active Customer.
- PIC1 mandatory; PIC2 conditional.
- Pending Validation Customer cannot be selected as official Active Customer.
- Provisional Customer reference does not silently create Master Data.
- Customer deactivation blocked while active devices remain.
- Location deactivation blocked until devices are moved and approval recorded.
- Historical Ticket references remain unchanged after Customer Code/Location resolution.

### 5.4 GPS and Dashcam Master

- IMEI mandatory; optional identity values are NULL when absent.
- Same-type uniqueness for IMEI, SN, Unit ID and GSM across Active GPS/Dashcam.
- Duplicate identity rejected under concurrent creation.
- Dashcam Offline forces Unit ID and GSM blank.
- Nonactive Dashcam forces GSM blank.
- Active Dismantle Date blank; Nonactive requires Dismantle Date.
- Pending Validation device excluded from Active counts and cannot be maintained/dismantled.
- Reinstallation creates new Installation Period on same device record.
- Replacement IMEI creates new device record while preserving old identity/history.
- Location move without physical dismantle creates Location Assignment History only.
- GPS does not expose Online/Offline connection status.

### 5.5 Ticket and Group

- Ticket creation online only.
- One Ticket references exactly one physical device.
- GPS and Dashcam work on same vehicle require separate Tickets.
- Group can contain multiple Tickets from one Customer request and is not official Customer WO.
- Ticket/Group references globally unique, opaque, immutable, and not derived from Customer/Location.
- Provisional Customer/Location resolution never renumbers references.
- Draft edit by Creator only.
- Submitted edit by effective PIC or Superuser only, with reason/version/audit.
- Batch Claim is whole Group; partial Group claim rejected.
- Pending rework requires explicit selection.
- Closed/Awaiting Verification are read-only to Technician.
- Ticket statuses remain independent within Group.
- Cancel Group is atomic; Closed/Cancelled tickets excluded.
- Soft Delete changes visibility only and preserves history; restore returns prior status.

### 5.6 Queue, Lock, and Offline

- One active Processor per Ticket.
- Start Working requires server-acknowledged Ticket Lock acquired online.
- Missing/uncertain lock acknowledgement blocks offline work and evidence.
- Offline cannot create, claim, renew or transfer server locks.
- Lock survives logout, app closure and network loss until authorized release.
- Superuser release/transfer while Processor offline preserves local data as Offline Pending Data.
- Server cancellation/release/transfer remains authoritative.
- Local stale data cannot resurrect Cancelled Ticket or overwrite new Processor work.
- Duplicate sync event is processed once.
- Non-conflicting events may sync; conflicts preserve both versions.
- Account A local data cannot be accessed or synced by account B on same device.
- Logout with unsynced data warns user and preserves encrypted data.
- Lost/damaged device unsynced data is treated as lost and redocumented.

### 5.7 Stage and Evidence

- Stage 1, 2, 7, 8 Group-level; Stage 3, 4, 5, 6 Ticket-level.
- Wrong scope, skipped predecessor, unauthorized actor or missing lock is rejected.
- Group stage is recorded once, not duplicated per Ticket.
- Ticket stage progress is independent per Ticket.
- Applicable stages require photo unless Superuser exception with reason/audit.
- Photo JPEG, <=960×960 px and <=1 MB.
- Work-type-specific Job Documentation requirements enforced.
- Replacement Parts selection enforces old/new SN/IMEI and/or GSM evidence.
- Finish Work does not itself close Ticket.
- Automatic completion validation blocks incomplete requirements.
- Stage events are append-only; correction creates superseding event.

### 5.8 PIC Verification and Group Lifecycle

- PIC closes compliant Ticket individually.
- PIC returns noncompliant Ticket to Revision with reason/checklist.
- Technician cannot self-close.
- Superuser may verify own work only with mandatory reason.
- Substitute verifier applies only within effective delegation scope/date.
- Group Operationally Completed requires all Tickets completed or Pending, return mobilization done, and no Cancelled Ticket.
- Awaiting Verification may remain when Group Operationally Completed.
- Group Fully Closed requires all Tickets Closed or Cancelled.
- All-Cancelled Group is Fully Closed, not Operationally Completed.
- Pending rework reopens Group lifecycle; return mobilization is required again.

### 5.9 Reports, Notifications, Audit

- Exactly four report templates in MVP.
- Filter combinations and role scope enforced.
- XLSX and PDF output opens and contains correct localized formats.
- Exactly four notification types; reminder every 24h while Awaiting Verification.
- Read/archive state does not delete underlying notification/audit history.
- Audit includes actor, action, entity, time, old/new, reason, location, online/offline source and sync/reconciliation metadata.
- Audit history cannot be edited or deleted through application.

## 6. Security Test Requirements

- Authentication bypass and session fixation checks.
- Broken Object Level Authorization / IDOR across Ticket, Customer, Device, evidence, export and archive IDs.
- SQL injection, XSS, CSRF where applicable, request tampering and mass assignment.
- Rate limiting and brute-force protection.
- Secure password hashing and secret management.
- Sensitive data leakage through logs, errors, exports and client storage.
- Encrypted local offline storage and per-account isolation.
- Private object storage access and short-lived upload/download authorization.
- Dependency vulnerability review.
- Verify no production secrets or credentials are committed to GitHub.
- Verify Superuser technical assistance audit metadata and direct supervision protocol.

## 7. Concurrency and Transaction Test Matrix

At minimum run simultaneous requests for:
1. Multiple users claiming the same Group.
2. Multiple users acquiring the same Ticket Lock.
3. Duplicate IMEI/SN/Unit ID/GSM registration.
4. Concurrent Ticket and Group reference generation.
5. Group cancellation while a Processor submits completion.
6. PIC verification while Ticket data version changes.
7. Sync duplicate delivery and out-of-order events.
8. Superuser release/transfer while offline events are pending.

Expected result: one valid winner or an explicit conflict; never duplicate active ownership, duplicate identity, lost audit, partial Group cancellation, or silently overwritten evidence.

These tests are a release gate for Cloudflare D1. If transaction guarantees fail, do not deploy by weakening the business rules.

## 8. Performance and Free-Tier Capacity Tests

- Measure Workers CPU time and request count for typical and peak workflows.
- Measure D1 rows read/written, query plans, index use, and storage growth.
- Measure R2 storage and Class A/B operation use under photo workflows.
- Test pagination and search against realistic seeded data volumes.
- Test sync batch size, retries and conflict load.
- Test report generation limits.
- Simulate quota warnings at 80% and hard exhaustion.
- Verify affected operations fail safely and no paid fallback/auto-upgrade occurs.
- Keep performance targets documented in a separate benchmark report; do not invent production capacity from small test datasets.

## 9. Test Data and Environment

- Use synthetic or sanitized test data by default.
- Production PT TPB data may be used only with the user's stated authority, appropriate access controls, and a defined test purpose.
- Do not copy production passwords, tokens, or secrets into test environments.
- Separate development, test/staging and production credentials/data.
- Test environment must not share production object storage or encryption keys.
- Seed data must include edge cases: duplicate identities, multiple Locations, provisional references, Pending/Revision, Cancelled/Closed, offline conflicts, and historical device periods.

## 10. Defect Severity and Release Gates

| Severity | Definition | Release rule |
|---|---|---|
| Critical | Data loss/corruption, unauthorized access, duplicate ownership/identity, bypass of cancellation/lock, paid service activation | Release blocked |
| High | Core workflow failure, incorrect verification, evidence loss, failed restore, incorrect role scope | Release blocked |
| Medium | Limited feature defect with safe workaround and no integrity/security impact | Owner-approved exception only |
| Low | Cosmetic or minor usability defect | May defer with documented backlog |

Release requires:
- All Critical and High defects closed and retested.
- All mandatory business and security tests passed.
- Concurrency tests passed.
- Backup restore and archive retrieval tests passed.
- Rp0 cost behavior verified.
- UAT sign-off recorded by authorized PT TPB representative.
- Known limitations and deferred Medium/Low defects documented.

## 11. User Acceptance Testing

UAT scenarios must be executed by representative users:
- Technician: queue, claim, offline stage capture, evidence, Pending, completion.
- Supervisor: assigned queue, PIC verification, Revision, reports within assigned scope.
- Manager: authorized cross-location monitoring and reports.
- Superuser: Master Data validation, account/permission management, conflict resolution, cancellation, archive/backup operations.

UAT sign-off records scenario, result, issue list, user role, date, build version and approver.

## 12. Test Deliverables

1. Requirements-to-test traceability matrix.
2. Automated test suite and execution report.
3. API contract test report.
4. Security test report.
5. Concurrency test report.
6. Offline/synchronization test report.
7. Performance and free-tier quota benchmark.
8. Backup/restore and archive retrieval report.
9. Defect register and retest evidence.
10. UAT sign-off.
11. Release recommendation and known limitations.

**End of Test Strategy**

---

## 11. Report Ticket Test Matrix

Normative Report Ticket rules: docs/workflow/REPORT-TICKET-SPECIFICATION.md.

- Verify all four roles can create Report Tickets online; Technician creation does not grant standard export or PIC verification.
- Verify Report Ticket can omit Customer/Location/Vehicle/Device and Report Group rejects mixed workflow types.
- Validate Request Source/Report Type enums; require title, requestor name, period, PIC.
- Test Daily single date, Weekly Monday–Sunday, Monthly full calendar month, Custom valid range and required description.
- Only START_WORK, DOCUMENTATION, COMPLETE_WORK are accepted for Report progress.
- Completion without final file/link fails. Test XLSX, PDF, DOCX, CSV, image, and external link; malformed link fails; valid link is reference only.
- Test PIC accept → Closed and PIC return → Revision with reason/rejected items.
- Daily schedule tests: Monday–Friday default, all seven days, one selected day, arbitrary subsets, and unselected weekdays.
- Weekly creates one Ticket per Monday–Sunday period; Monthly one per calendar month. Test lead time, start/end, paused/inactive, WITA boundaries.
- Duplicate concurrent scheduler attempts/retries for same schedule-period create exactly one Ticket/reference.
- Test bounded catch-up, idempotent retry, failure audit, Superuser notification, immutable snapshots, and unfinished prior period not blocking next.
- Matching manual Report Ticket warns but does not block. Quota exhaustion must not trigger paid fallback or partial Ticket creation.
