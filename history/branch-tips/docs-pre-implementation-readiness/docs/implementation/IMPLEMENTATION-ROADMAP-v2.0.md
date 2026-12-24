# Implementation Roadmap v2.0 — Preparation First, Build Later

| Field | Value |
|---|---|
| Document ID | PTTPB-PLAN-002 |
| Version | 2.0 |
| Status | Preparation roadmap; implementation not authorized |
| Authority | Pre-Implementation Readiness Pack and PRD v2.0 |

## 1. Purpose

This roadmap separates specification and feasibility work from product implementation. The project must complete the preparation gates before any frontend or core business code is started.

Existing POC code is experimental evidence only. It is not the target application and does not authorize continuing API implementation.

## 2. Phase A — Complete preparation before coding

### A0. Repository governance
Deliver:
- document index and authority hierarchy;
- status/version convention;
- branch/PR and review rules;
- superseded document register;
- change-control and decision process.

Exit: no document can be mistaken for current authority.

### A1. Product requirements
Deliver:
- PRD v2.0;
- role-based user journeys;
- use-case catalogue;
- functional/non-functional requirements;
- business glossary;
- acceptance criteria;
- decision register.

Exit: all critical business behavior locked or explicitly marked for owner decision.

### A2. Domain/data architecture
Deliver:
- Architecture v2.0;
- canonical ERD/data dictionary v2.0;
- data ownership and history model;
- Ticket and Batch state machines;
- claim/execution and membership lifecycle;
- WITA and reference allocation rules.

Exit: all entities, fields, relationships, constraints and transaction invariants reconciled.

### A3. API and integration contracts
Deliver:
- API contract v1.0 with complete JSON schemas;
- common error catalogue;
- authentication/device/session contract;
- Master Data/Ticket/Batch/Report commands;
- attachment and sync contracts;
- contract tests.

Exit: every MVP use case maps to a request, response, guard, atomic write set, idempotency behavior and error path.

### A4. Security and offline readiness
Deliver:
- Permission Matrix v2.0;
- threat model;
- secure account provisioning decision;
- session/device policy;
- offline key lifecycle and 24-hour lease behavior;
- shared-device isolation;
- audit and retention policy.

Exit: no unresolved critical security risk; role/scope/relationship checks are testable.

### A5. Evidence and workflow readiness
Deliver:
- current stage catalogue;
- work-type-specific evidence matrix;
- repair/parts decision table;
- Report output policy;
- Batch trip evidence decision;
- attachment limits, media policy and retention.

Exit: no mandatory stage/evidence behavior is guessed.

### A6. Technical feasibility
Deliver:
- D1 atomicity/concurrency POC;
- whole-system query/read/write simulation;
- Workers request/CPU model;
- R2 private evidence/integrity test;
- offline IndexedDB/encryption/browser test;
- sync conflict/idempotency test;
- physical Android validation;
- archive/restore proof;
- Rp0 cost ledger.

Exit: all mandatory POCs pass with reproducible evidence and reserve.

### A7. Quality and traceability
Deliver:
- Test Strategy v2.0;
- complete requirement-to-test matrix;
- positive/negative/boundary/concurrency/offline/security/recovery cases;
- synthetic data generator specification;
- CI gates and release evidence template.

Exit: every critical requirement has at least one executable acceptance test.

### A8. Migration and operations readiness
Deliver:
- source inventory and data migration plan;
- environment separation;
- deployment/recovery runbook;
- backup/restore/incident response;
- monitoring and maintenance calendar;
- support/ownership model.

Exit: no production data source, migration or recovery procedure is assumed.

### A9. UX preparation (no frontend code)
Deliver:
- navigation map;
- screen inventory;
- role visibility and action matrix;
- mobile/desktop wireframes;
- form validation and error states;
- offline/conflict/sync states;
- accessibility and supported-device matrix;
- English UI terminology and Indonesian manual outline.

Exit: owner can review and approve the complete user journey before frontend development.

### A10. Final readiness review
Deliver:
- cross-document consistency audit;
- resolved decision register;
- risk register and accepted-risk list;
- traceability completeness report;
- POC evidence index;
- signed build authorization checklist.

Exit: all readiness gates pass and owner explicitly authorizes frontend/core implementation.

## 3. Phase B — Product implementation (only after Phase A approval)

The following is the future build sequence, not permission to start now:

1. Repository/application foundation and secure environment configuration.
2. Authentication, account lifecycle, role/scope authorization and audit foundation.
3. Customer and Work Location Master Data.
4. GPS/Dashcam Master Data and installation/dismantle history.
5. Ticket creation and Customer/Operational/Report validation.
6. Ticket Queue and atomic Claim/Dispatch/Start.
7. Pending, Completion, Supervisor Verification and Revision.
8. Mobilization Batch physical-trip lifecycle and optional membership.
9. Stage evidence and attachment lifecycle.
10. Offline work packets, encrypted storage, sync and conflict resolution.
11. Report schedules, report outputs, exports and notifications.
12. Backup, archive, recovery, quota and monitoring controls.

Each vertical slice must include API, data, permissions, audit, tests, docs and UX before being called complete.

## 4. Phase C — Validation and controlled pilot

1. Full CI and contract test suite.
2. Security and concurrency review.
3. Physical Android/offline validation.
4. Whole-system quota simulation.
5. Backup restore and archive retrieval drill.
6. Synthetic UAT by all roles.
7. Controlled pilot plan with scope, users, support and rollback.
8. Owner approval before production deployment.
9. Production smoke test and measured monitoring.
10. Post-pilot review and corrective backlog.

## 5. Definition of Ready for any feature

A feature may enter implementation only if:
- requirement ID and acceptance criteria exist;
- business rule is approved;
- schema and API contract are approved;
- permission/scope/state guards are defined;
- idempotency/concurrency behavior is defined;
- offline behavior is defined or explicitly not applicable;
- audit and retention behavior are defined;
- test cases are written;
- UX flow is approved;
- cost/quota impact is estimated.

## 6. Definition of Done

A feature is complete only when:
- approved requirement and acceptance criteria are linked;
- schema/API/authorization/state/audit contracts are implemented;
- unit, integration, API and relevant end-to-end tests pass;
- offline behavior is tested where applicable;
- errors, quota and retry behavior are safe;
- UX works at supported screen sizes;
- no secret or sensitive production data is exposed;
- documentation, runbook and release notes are updated;
- code review is completed and release is approved.

## 7. Stop conditions

Stop affected work if:
- a business rule is unclear or conflicts with an owner decision;
- D1 cannot guarantee required atomicity;
- offline encryption/account isolation is not proven;
- required service would incur unapproved recurring cost;
- evidence or audit can be lost;
- authorization can be bypassed through direct API;
- backup cannot be restored;
- implementation requires weakening a locked business rule.

## 8. Current status

Phase A is in progress. Several draft documents have been consolidated in the documentation branch, but the final API schemas, stage/evidence matrix, security decisions, physical Android proof, whole-system quota proof, restore drill, complete traceability and final owner review remain incomplete.

**Do not begin frontend or core application implementation until Phase A10 passes.**

**End of Implementation Roadmap v2.0**


## Final Decision Baseline Addendum (2026-12-24)

The business/specification questions are consolidated in [Final Decisions v1.0](../readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md), [Master Data Final Specification v1.0](../data/MASTER-DATA-FINAL-SPECIFICATION-v1.0.md) and [Work Stage/Evidence v1.0](../workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md). The specification decision workstream is complete at draft baseline level. The following remain objective technical gates: D1 concurrency, whole-system quota, R2 integrity, Android offline security, Google Drive backup/restore, identity-provider Rp0 validation, complete OpenAPI lint/contracts, source-data migration dry run and final CI.
No frontend or core code is authorized until these technical gates pass and the owner explicitly authorizes implementation.
