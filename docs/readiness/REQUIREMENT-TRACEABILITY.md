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
| REQ-011 | Queue sort precedence | PRD v2; DEC-012 | Queue ordering ADR | QUEUE-SORT-* | Open comparator |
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
