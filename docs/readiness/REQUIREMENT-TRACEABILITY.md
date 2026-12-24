# Requirement-to-Design-to-Test Traceability — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-TRACE-001 |
| Version | 0.1 |
| Status | Initial traceability skeleton; test IDs to be expanded during specification |
| Parent | [Pre-Implementation Readiness](PRE-IMPLEMENTATION-READINESS.md) |

This matrix prevents a requirement from being implemented without a defined design and verification method. Test IDs below are planned identifiers, not evidence that tests have already passed.

| Requirement ID | Requirement / workflow | Source authority | Design artifact required | Planned test group | Status |
|---|---|---|---|---|---|
| REQ-001 | Role model: Technician, Supervisor, Manager, Superuser | PRD v2; DEC-005 | Permission Matrix v2; auth ADR | SEC-ROLE-* | Spec pending |
| REQ-002 | Effective-dated Work Location scope | PRD v2; DEC-011 | ERD; authorization policy | SEC-SCOPE-* | Spec pending |
| REQ-003 | Customer Master and PIC history | PRD v2 | Data Dictionary; Master API | MD-CUSTOMER-* | Spec pending |
| REQ-004 | Work Location belongs to Customer | PRD v2; DEC-007 | ERD; Master API | MD-LOCATION-* | Spec pending |
| REQ-005 | GPS and Dashcam identity/history rules | PRD v2; DEC-040 | Device lifecycle model | MD-DEVICE-* | Spec pending |
| REQ-006 | Report Ticket requires Customer only | PRD v2; DEC-008 | Ticket schema; API contract | TKT-REPORT-* | Spec pending |
| REQ-007 | Operational Ticket requires Customer, Work Location, free-text Vehicle ID | PRD v2; DEC-007 | Ticket schema; API contract | TKT-OP-CREATE-* | Spec pending |
| REQ-008 | Ticket reference format and online allocation | PRD v2; DEC-023 | Reference ADR; DB constraints | REF-CONCURRENCY-* | Partial POC only |
| REQ-009 | Queue actionable states and Customer filter | PRD v2; DEC-010 | Queue API schema | QUEUE-FILTER-* | Partial POC only |
| REQ-010 | Queue server-side location scope | PRD v2; DEC-011 | Permission Matrix; query design | QUEUE-SCOPE-* | Partial POC only |
| REQ-011 | Queue sort precedence | PRD v2; DEC-012 | Queue ordering ADR | QUEUE-SORT-* | Spec locked; implementation test pending |
| REQ-012 | Atomic Ticket claim and single active owner | PRD v2; DEC-013/014 | Claim command contract; transaction design | CLAIM-CONCURRENCY-* | Not implemented as final |
| REQ-013 | Start and execution ownership separate from claim | PRD v2; DEC-013/014 | Ticket state machine | EXEC-STATE-* | Spec pending |
| REQ-014 | Daily automatic Pending at WITA midnight | PRD v2; DEC-020/021 | Scheduler contract; state machine | PENDING-BOUNDARY-* | Partial POC only |
| REQ-015 | Pending reason catalogue | PRD v2; DEC-035 | Enumerations; API validation | PENDING-REASON-* | Spec pending |
| REQ-016 | Completion evidence and submission | PRD v2; DEC-032 | Stage/evidence matrix; attachment API | EVIDENCE-COMPLETE-* | Spec pending |
| REQ-017 | Supervisor verification and Revision | PRD v2; DEC-033/034 | Verification command contract | VERIFY-* | Spec pending |
| REQ-018 | Repair outcomes and part evidence | PRD v2; DEC-036 | Work-stage data model | REPAIR-OUTCOME-* | Spec pending |
| REQ-019 | Physical Mobilization Batch lifecycle | PRD v2; DEC-015/017 | Batch state machine/API | BATCH-LIFECYCLE-* | Spec pending |
| REQ-020 | Optional same-Customer/same-Location suggestions | PRD v2; DEC-016 | Recommendation query contract | BATCH-SUGGEST-* | Spec pending |
| REQ-021 | Batch close does not mutate Ticket lifecycle | PRD v2; DEC-017/018 | Batch close transaction | BATCH-CLOSE-* | Spec pending |
| REQ-022 | Offline authorized work and 24h lease | PRD v2; DEC-024/026 | Offline threat model/key lifecycle | OFFLINE-LEASE-* | Partial prototype only |
| REQ-023 | Idempotent sync and per-Ticket conflict preservation | PRD v2; DEC-025 | Sync API/outbox protocol | SYNC-IDEMPOTENCY-* | Partial prototype only |
| REQ-024 | Evidence upload integrity and private storage | PRD v2; TECH-003 | Attachment/R2 contract | FILE-INTEGRITY-* | Spec pending |
| REQ-025 | Daily/weekly/monthly recurring reports | PRD v2; DEC-037 | Report definition/scheduler contract | REPORT-PERIOD-* | Partial scheduler prototype |
| REQ-026 | Rp0 and quota reserve | PRD v2; DEC-003 | Cost ADR; workload model | COST-QUOTA-* | Not proven |
| REQ-027 | Backup/restore and recovery | PRD v2; DEC-030 | Operations runbook | DR-RESTORE-* | Not proven |
| REQ-028 | Audit for consequential actions | PRD v2; DEC-027 | Audit event catalogue | AUDIT-COVERAGE-* | Spec pending |
| REQ-029 | No KKH changes or dependency | PRD v2; DEC-002 | System context diagram | INTEGRATION-ISOLATION-* | Constraint |
| REQ-030 | UI language English and WITA/IDR formatting | PRD v2; DEC-022/038 | UI terminology and formatting spec | UI-LOCALIZATION-* | Spec pending |

| REQ-031 | Secure account provisioning and credential reset | OPEN-001; Threat Model | Auth ADR / provisioning flow | AUTH-PROVISION-* | Owner decision pending |
| REQ-032 | WITA business date and daily Pending scheduler | DEC-020/022 | Scheduler contract | PENDING-BOUNDARY-* | Partial prototype; proof pending |
| REQ-033 | 24-hour offline authorization lease | DEC-026 | Offline security protocol | OFFLINE-LEASE-* | Design/proof pending |
| REQ-034 | 30-day receipt detail + permanent idempotency tombstone | DEC-029 | Receipt retention policy | RECEIPT-RETENTION-* | Partial prototype; proof pending |
| REQ-035 | Daily external backup and restore-verified compaction guard | DEC-030 | Backup/retention ADR | BACKUP-RESTORE-* | Not proven |
| REQ-036 | Recurring Report Ticket only current period, no backfill | DEC-037 | Report schedule contract | REPORT-CURRENT-PERIOD-* | Partial scheduler prototype |
| REQ-037 | Batch PIC defaults to creator; Supervisor may reassign | DEC-015 | Batch command/API contract | BATCH-PIC-* | Spec pending |
| REQ-038 | No Competency Matrix gating in MVP | DEC-039 | Architecture and query contract | NO-COMPETENCY-GATE-* | Spec rule |
| REQ-039 | Required stage photos are reviewed directly; no automatic scoring | DEC-032 | Work Stage/Evidence Matrix | EVIDENCE-REVIEW-* | Stage matrix pending |
| REQ-040 | Report Ticket cannot be member of physical Mobilization Batch | PRD v2; DEC-006/008 | ERD + Batch API | REPORT-NO-BATCH-* | Drafted |

## Test design requirements

Every planned test group must include, where relevant:
- valid/positive flow;
- invalid input and missing required fields;
- unauthorized role and out-of-scope location;
- invalid state transition;
- duplicate request and idempotent retry;
- concurrent requests/race condition;
- stale version/conflict;
- offline, reconnect, retry, and crash/reload;
- quota exhaustion and storage failure;
- audit event and immutable history;
- WITA date boundary and year boundary.

## Evidence status rule

A test group is marked **PASS** only when:
1. Test source is committed and reviewed.
2. It runs in the documented environment.
3. The exact commit SHA and CI run are recorded.
4. The result is reproducible.
5. The test proves the requirement, not merely that a route returns HTTP 200.

Existing POC test results must be labelled **prototype evidence** until their fixtures, scope, security assumptions, and expected behavior are reconciled with the current specification.

**End of Traceability Matrix**



## Final requirement traceability extension (2026-12-24)

| Requirement ID | Requirement | Final design | Acceptance tests | Evidence status |
|---|---|---|---|---|
| REQ-041 | Six ordered individual Ticket work stages | Work Stage/Evidence v1.0 | AT-EVD-001/002 | Spec complete; execution pending |
| REQ-042 | Two Batch physical mobilization activities | Work Stage/Evidence v1.0 | AT-BAT-004/005 | Spec complete; execution pending |
| REQ-043 | Batch photo evidence only; no GPS/odometer | Work Stage/Evidence v1.0 | AT-BAT-006 | Spec complete; execution pending |
| REQ-044 | Customer PIC1/PIC2 rules and immutable Customer Code | Master Data Final v1.0 | AT-MD-001–006 | Spec complete; execution pending |
| REQ-045 | No Vehicle Master; duplicate Vehicle ID policy | Master Data Final v1.0 | AT-MD-008–010 | Spec complete; execution pending |
| REQ-046 | GPS/Dashcam identity and status constraints | Master Data Final v1.0 | AT-MD-011–020 | Spec complete; execution pending |
| REQ-047 | Linked Dismantle transaction and installation periods | Master Data Final v1.0 | AT-MD-017/018 | Spec complete; execution pending |
| REQ-048 | Manager cannot Claim/Execute/Verify | Final Decisions v1.0 / Permission Matrix | AT-SEC-001–004 | Spec complete; execution pending |
| REQ-049 | Superuser-only final Ticket cancellation | Final Decisions v1.0 / API Contract | AT-SEC-006–008 | Spec complete; execution pending |
| REQ-050 | Independent selected Supervisor verification | Final Decisions v1.0 | AT-SEC-005 | Spec complete; execution pending |
| REQ-051 | Secure one-time activation code and one active device | Final Decisions v1.0 | AT-SEC-010–012 | Spec complete; execution pending |
| REQ-052 | Daily/weekly/monthly completed-period reporting at 00:00 WITA | Final Decisions v1.0 / Report Ticket v2.0 | AT-RPT-001–006 | Spec complete; scheduler proof pending |
| REQ-053 | Backup A and compaction guard | Final Decisions v1.0 / Operations Plan | AT-BKP-001–004 | Policy complete; restore proof pending |
| REQ-054 | Attachment type/size/count and retention | Final Decisions v1.0 / Evidence v1.0 | AT-EVD-006–009 | Spec complete; quota/legibility proof pending |

The full executable acceptance catalogue is [ACCEPTANCE-TEST-CATALOGUE-v1.0.md](../testing/ACCEPTANCE-TEST-CATALOGUE-v1.0.md). Role-based UAT scripts are [UAT-TEST-SCRIPTS-v1.0.md](../testing/UAT-TEST-SCRIPTS-v1.0.md). A planned test ID is not a PASS result.

