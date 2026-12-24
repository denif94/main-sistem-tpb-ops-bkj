# Pre-Implementation Readiness Pack — PT TPB Operations Management System

| Field | Value |
|---|---|
| Document ID | PTTPB-READINESS-001 |
| Version | 0.1 |
| Branch | docs/pre-implementation-readiness |
| Status | Preparation in progress — NOT approved for frontend or core implementation |
| Current product baseline | [PRD v2.0](../product/PRD-v2.0.md) |
| Timezone | Asia/Makassar (WITA) |

## 1. Purpose and hard stop

This pack defines all work that must be completed before frontend construction or core application implementation begins.

**Current instruction:** freeze new frontend and core application coding. Documentation-only updates may be merged to `main` after review because the owner explicitly requested repository publication. Existing POC code is experimental evidence only; it is not a final product implementation. Do not extend application APIs, create frontend screens, run production migrations, create production Workers, deploy, or integrate KKH during this preparation stage.

Documentation, specification review, synthetic-data modelling, architecture analysis, local-only technical feasibility experiments explicitly approved as preparation evidence, and test-plan design may continue.

## 2. Current repository audit

The repository contains a substantial amount of design documentation, but the documents are not yet a single consistent implementation authority.

| Existing artifact | Current observation | Required action before implementation |
|---|---|---|
| Root `PRD.md` v1.1 | Explicitly historical; contains Ticket Group, Group Claim, old work types, and old queue requirements | Use PRD v2.0; retain v1.1 for history only |
| `docs/architecture/PT-TPB-CONSOLIDATED-BASELINE-v1.0.md` | Ticket-centric, but still includes Team/competency-based recommendation assumptions and older details | Reconcile against current owner decisions; remove Competency Matrix gating |
| `docs/architecture/ARCHITECTURE-SPECIFICATION.md` | Contains legacy Group references and candidate technology assumptions | Rewrite or supersede with a current architecture v2 |
| `docs/api/API-SPECIFICATION.md` | Legacy Group-centric contract | Mark historical; never implement it |
| `docs/api/API-TARGET-CONTRACT-TICKET-CENTRIC-v0.1.md` | Useful draft but contains unresolved fields and older assumptions | Produce complete API contract v1 from current PRD and domain model |
| `docs/security/PERMISSION-MATRIX.md` | Explicitly historical/superseded and includes Group-level actions | Produce current Ticket-centric permission matrix |
| `docs/architecture/PT-TPB-ERD-DATA-DICTIONARY.md` and `docs/data/DATA-DICTIONARY-ERD.md` | Multiple overlapping data dictionaries; not yet confirmed as one canonical schema | Merge, reconcile and designate one authoritative ERD/data dictionary |
| `docs/architecture/PT-TPB-DDL-DRAFT-v0.1.sql` | Design draft; not production migration approval | Reconcile against canonical ERD; validate constraints and migrations offline |
| `docs/implementation/IMPLEMENTATION-PLAN.md` | Contains old Group/Batch Claim sequence and treats implementation POC as next step | Replace with gated preparation-to-build plan |
| `docs/reviews/FINAL-CONSISTENCY-AUDIT.md` | Audit conclusion is based on older Group-centric documents | Supersede with a new audit after all current documents are reconciled |
| POC source and tests | Partial implementation evidence, not a final product baseline | Freeze feature development; preserve as isolated experiments until reviewed |

### 2.1 Critical discrepancies already identified

1. **Ticket Group is obsolete.** Ticket is the independent work item. Mobilization Batch is a physical trip only. No Ticket Group, Group Claim, Group-level PIC inheritance, or Group lifecycle may remain in current specifications.
2. **Report Ticket fields were wrong in earlier assumptions.** Report Ticket requires Customer only; it does not require Vehicle ID or Work Location.
3. **Operational Ticket fields differ.** Operational Tickets require Customer, exact controlled Work Location, and Vehicle ID as free text in MVP. Vehicle ID is not validated against a Vehicle Master.
4. **Work type list changed.** Current operational types are Installation, Maintenance (PM), Maintenance (Unplanned), Dismantle, and Download Log Data. Report is a separate Ticket type.
5. **Competency Matrix was removed from MVP.** No recommendation, claim, authorization, or batch eligibility may depend on the removed competency feature.
6. **Claim and Batch membership are separate.** A claim does not automatically add a Ticket to a Batch; recommendations are optional and user-selected.
7. **Automatic Pending at WITA midnight is a current business rule.** Older documents that require manual daily handling or omit the boundary job are incomplete.
8. **Current reference format is fixed.** Ticket: `TPB-TKT-YYYY-NNNNNN`; Batch: `TPB-BAT-YYYY-NNNNNN`; official references are online-only.
9. **Current queue filter is Customer only.** No free-text search, status filter, or user-controlled sort. The backend must always enforce location scope.
10. **Queue ordering follows accepted UI v2.** Revision first, then oldest created time, then stable Ticket ID. Existing POC queue ordering must be reviewed against this rule.
11. **Daily Pending does not close the Batch.** It releases active Ticket claim/execution as specified but does not auto-close or auto-detach Batch membership.
12. **Report schedules are versioned and current-period only.** No automatic backfill. The exact report templates and weekly period convention still need a frozen definition.

## 3. Preparation workstreams and exit gates

| Gate | Workstream | Required deliverables | Exit condition |
|---|---|---|---|
| P0 | Repository governance | Document index, authority hierarchy, versioning, change control, code freeze | Every document has status and authority; obsolete docs cannot be mistaken as current |
| P1 | Product discovery / PRD | PRD v2, scope, roles, workflows, business rules, acceptance criteria | No contradictory active business rule; owner-only decisions identified |
| P2 | Domain and data architecture | Domain glossary, canonical ERD, data dictionary, constraints, lifecycle/history model | Every field/entity has one definition and ownership; no hidden Group model |
| P3 | Workflow/state design | Ticket state machine, Batch state machine, claim/execution lifecycle, daily Pending, verification/revision | Every transition has actor, precondition, atomic effects, audit and failure behavior |
| P4 | API contract | OpenAPI or equivalent request/response schemas, errors, pagination, idempotency, concurrency and authorization | All MVP use cases mapped to stable endpoint/command contracts |
| P5 | Security/privacy | Current permission matrix, threat model, auth/session/device design, offline key lifecycle, audit and retention | No role/scope/ownership bypass; unresolved security decisions explicitly approved |
| P6 | Offline/sync/evidence | Work packet specification, outbox protocol, conflict matrix, evidence lifecycle, R2/archive contract | Data loss scenarios and recovery behavior have testable acceptance criteria |
| P7 | Cost/capacity feasibility | Rp0 service plan, provider quota ledger, whole-system workload simulation plan/results, archive capacity | Owner-accepted Cloudflare stack shown feasible within safety reserve; no unapproved billing dependency |
| P8 | Quality strategy | Test strategy, traceability matrix, acceptance test catalogue, concurrency/security/offline/recovery scenarios | Every critical requirement has one or more tests and expected outcomes |
| P9 | Operations and release design | Environment plan, migration/rollback plan, backup/restore runbook, incident response, monitoring, maintenance | Restore/recovery and quota failure procedures are operationally executable |
| P10 | UI/UX specification (not frontend) | Navigation map, screen inventory, role-based journeys, wireframes/prototypes, validation/error states, responsive/accessibility rules | User journeys and screen behavior approved without implementing production UI |
| P11 | Independent consistency review | Cross-document audit, unresolved-decision register, risk register, signed readiness checklist | All mandatory gates pass; owner approves build authorization |

**No gate is considered complete because a document merely exists.** Its content must be reconciled, reviewed, and traceable.

## 4. Required document set before build authorization

**Legend:** “Draft exists” means a working document is present; it does not mean the document is approved or the gate has passed.

### Product
- [x] PRD v2.0 consolidated from current decisions (draft exists; owner review pending).
- [x] Initial role-based Use-Case Catalogue v0.1 (draft exists; coverage review pending).
- [ ] Functional requirement catalogue with stable IDs.
- [ ] Business glossary and canonical terminology.
- [ ] Acceptance criteria for every MVP workflow.
- [ ] Non-functional requirements with measurable thresholds.

### Architecture and domain
- [x] Current Architecture Specification v2 (draft exists; technical proof/review pending).
- [ ] Context/container/component diagrams.
- [x] Canonical ERD and data dictionary v2 (logical draft exists; DDL freeze pending).
- [ ] Data ownership, lifecycle, retention, and deletion rules.
- [x] Ticket and Batch state machines (draft exists; open decisions pending).
- [ ] Claim/execution and physical trip sequence diagrams.
- [ ] Idempotency, concurrency, reference allocation, and audit design.
- [ ] ADRs for every material technology/security decision.

### API and integration
- [x] Current Ticket-centric API contract v1 and OpenAPI v1 draft (endpoint/semantic/schema draft exists; full schema validation and completion pending).
- [ ] Authentication/device/session contract.
- [ ] Customer/Location/Device Master Data contract.
- [ ] Ticket create/queue/claim/start/pending/complete/verify/revision/cancel contracts.
- [ ] Mobilization Batch create/add/remove/return/close/cancel contracts.
- [ ] Offline sync, conflict, and attachment contracts.
- [ ] Report schedule, generation, and export contracts.
- [ ] Standard error catalogue and versioning policy.
- [ ] Contract tests derived from the schemas.

### Security and offline
- [x] Current permission matrix by role, scope, relationship, state, and online/offline (draft exists; owner approval pending).
- [x] Threat model and abuse cases (initial draft exists; review/testing pending).
- [ ] Authentication provider and account recovery decision.
- [ ] Device registration/revocation and session policy.
- [ ] Offline encryption/key unlock/recovery design.
- [ ] Shared-device account isolation design.
- [ ] Audit event catalogue and retention policy.
- [ ] Privacy classification and data minimization rules.
- [ ] Secret management and rotation runbook.

### Quality, capacity, and operations
- [x] Test strategy and requirement-to-test traceability (strategy and initial matrix exist; detailed cases/evidence pending).
- [x] Initial OpenAPI schema draft (linting, full endpoint coverage and schema review pending).
- [x] Initial project risk register.
- [ ] Synthetic test data specification.
- [ ] D1 atomicity/concurrency test plan.
- [ ] Whole-system daily read/write quota simulation.
- [ ] R2 upload/download/verification and quota tests.
- [ ] IndexedDB/browser crash/offline/recovery tests.
- [ ] Physical Android browser/device validation plan.
- [ ] Backup, restore, archive and checksum verification.
- [x] Deployment/recovery and migration plans (drafts exist; executable runbooks and restore proof pending).
- [ ] Monitoring, alert thresholds, maintenance calendar and owner responsibilities.

### UI/UX preparation only
- [x] Navigation and information architecture (draft exists; review pending).
- [ ] Screen inventory and role visibility matrix.
- [x] Initial text wireframes and screen inventory (draft exists; detailed reviewed wireframes pending).
- [ ] Form field and validation specifications.
- [ ] Empty/loading/error/offline/conflict states.
- [ ] Accessibility, responsive and performance targets.
- [ ] English UI terminology glossary.
- [ ] Indonesian user-manual outline.

## 5. Technical proof boundaries

Technical experiments may be used to validate feasibility, but they are not the same as product implementation.

Allowed during preparation:
- synthetic-data-only local D1/SQLite transaction experiments;
- local query-budget and load simulation;
- local IndexedDB/offline encryption experiments;
- private object-store feasibility experiments only in isolated test resources and with no production data;
- API schema validation and contract test design;
- architecture diagrams and UI wireframes.

Not allowed before readiness approval:
- production frontend or core business modules;
- production D1 migrations or data import;
- real customer/employee data in POC;
- production Cloudflare Worker creation/deployment;
- connecting or modifying KKH;
- enabling paid plans, billing, or paid fallback;
- hosted load/stress tests without a documented local pass and explicit test scope.

## 6. Build authorization checklist

Implementation can begin only when every item below is true:

- [ ] PRD v2 accepted by owner.
- [ ] All critical owner decisions resolved or explicitly accepted as deferred with safe defaults.
- [ ] Current architecture v2 approved.
- [ ] Canonical ERD/data dictionary approved.
- [ ] API contract v1 complete and internally consistent.
- [ ] Ticket/Batch state machines and command effects approved.
- [ ] Permission matrix and threat model reviewed.
- [ ] Offline encryption/key lifecycle and recovery design proven.
- [ ] Rp0 cost plan and free-tier safety budget verified.
- [ ] Whole-system workload simulation meets the internal reserve.
- [ ] Backup and restore demonstrated in an isolated environment.
- [ ] Test catalogue covers all critical requirements.
- [ ] UI/UX wireframes and role journeys approved.
- [ ] Requirement-to-test traceability is complete.
- [ ] Final cross-document consistency audit passes.
- [ ] Owner explicitly authorizes the start of frontend/core implementation.

A failed item means **HOLD**. Do not treat the user's general request to continue preparation as authorization to deploy or alter production.

## 7. Known owner decisions and known unresolved inputs

The canonical decision register is maintained in [OPEN-DECISIONS-AND-ASSUMPTIONS.md](OPEN-DECISIONS-AND-ASSUMPTIONS.md). Do not infer an owner decision from a technical draft.

High-priority unresolved inputs include:
- secure initial credential policy (the legacy username-derived initial password is not acceptable as a default security design);
- implementation alignment of existing Queue API sort with accepted UI v2 order;
- exact mobilization trip evidence requirements;
- report templates and weekly period definition;
- attachment size/media constraints and evidence retention;
- offline device-revocation and key-recovery edge cases;
- archive capacity and verified restore evidence;
- provider quota measurements and full-system simulation.

## 8. Change-control rules

1. Owner-approved business decisions are immutable until the owner changes them.
2. Never resurrect superseded Ticket Group or Competency Matrix requirements.
3. Technical assumptions must be labelled as assumptions, not owner decisions.
4. A proposed change must state business, data, security, cost, migration, workflow and test impacts.
5. No recurring paid service or billing-enabled fallback without explicit owner approval.
6. No production data in experiments.
7. No implementation work should be added to this documentation branch except tools/scripts that validate documents and schemas without creating application functionality.

## 9. Historical status at initial audit

**Overall status: HOLD — preparation is not complete.**

Completed in this branch:
- Created PRD v2.0 as the current consolidated product baseline.
- Created draft Architecture v2.0, Data Dictionary/ERD v2.0, Ticket/Batch State Machine v2.0, API Contract v1.0, Permission Matrix v2.0, Report Ticket v2.0, Work Stage/Evidence v0.1, Security Threat Model v0.1, Test Strategy v2.0, Technical POC Plan v2.0, Migration Plan v2.0, Deployment/Recovery Plan v2.0, UI/UX Specification v0.1, and Implementation Roadmap v2.0.
- Created the document index, owner decision register, initial project risk register, requirement-to-design-to-test traceability matrix, and a partial cross-document consistency audit.
- Audited the existing documentation hierarchy and identified major legacy conflicts.

Not completed or not approved:
- Owner review of PRD and all current draft specifications.
- Detailed use-case catalogue, complete field-level JSON schemas, canonical DDL/migration review, and fully reconciled data dictionary.
- Exact work-stage names/order and photo evidence matrix; trip evidence policy.
- Secure credential provisioning decision and unresolved role/cancellation permissions.
- Report templates/week definition.
- Complete security/offline key lifecycle proof, physical Android validation, whole-system quota simulation, R2 integrity test, and verified archive restore.
- Complete executable acceptance test catalogue and passing CI evidence for the current requirements.
- OpenAPI lint/schema validation and full request/response/error examples for every endpoint.
- Final reviewed mobile/desktop wireframes, supported-device matrix, and Indonesian user-manual outline.
- Final cross-document consistency audit after all owner decisions and technical evidence are complete.
- Source data inventory (if migration is required), operational ownership/support model, and final cross-document audit.

**No frontend or core application implementation is authorized by this document.**

**End of Pre-Implementation Readiness Pack**


## 10. Final preparation update (2026-12-24)

The initial open business/specification questions have been closed in [Final Business and Analyst Decisions v1.0](FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md). The six Ticket stages and two Batch activities are in [Work Stage/Evidence v1.0](../workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md); Master Data is in [Master Data Final Specification v1.0](../data/MASTER-DATA-FINAL-SPECIFICATION-v1.0.md).

The latest audit is [Final Pre-Implementation Audit v1.0](FINAL-PRE-IMPLEMENTATION-AUDIT-v1.0.md). Specification consolidation is complete. D1 concurrency, full quota simulation, R2 integrity, physical Android/offline security, encrypted Google Drive restore, live Rp0 identity-provider validation, OpenAPI lint/contract coverage, source-data migration dry run and final CI remain technical gates. No frontend/core implementation or production deployment is authorized.
