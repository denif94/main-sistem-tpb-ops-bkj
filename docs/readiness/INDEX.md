# Documentation Index and Authority Hierarchy — PT TPB OMS

## 1. Start here

1. [Final Pre-Implementation Audit](FINAL-PRE-IMPLEMENTATION-AUDIT-v1.0.md) — latest audit verdict and technical gates.\n2. [Final Business and Analyst Decisions](FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md) — closed owner decisions and analyst defaults.\n3. [Master Data Final Specification](../data/MASTER-DATA-FINAL-SPECIFICATION-v1.0.md) — Customer/GPS/Dashcam/Dismantle rules.\n4. [Work Stage/Evidence v1.0](../workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md) — six Ticket stages and two Batch activities.\n5. [Pre-Implementation Readiness Pack](PRE-IMPLEMENTATION-READINESS.md) — current gate and build hold.
6. [PRD v2.0](../product/PRD-v2.0.md) — current product requirements baseline.
7. [Owner Decision Register](OPEN-DECISIONS-AND-ASSUMPTIONS.md) — locked decisions and unresolved questions.
8. [Implementation Roadmap v2.0](../implementation/IMPLEMENTATION-ROADMAP-v2.0.md) — preparation-first sequence.
9. [Requirement Traceability](REQUIREMENT-TRACEABILITY.md) — requirements to design and tests.
10. [Project Risk Register](PROJECT-RISK-REGISTER-v0.1.md) — current technical, security, cost and operational risks.
11. [Historical Partial Consistency Audit](CURRENT-CONSISTENCY-AUDIT-v0.1.md) — partial cross-document review; not final readiness approval.

## 2. Current working documents

| Area | Current document | Status |
|---|---|---|
| Product | [PRD v2.0](../product/PRD-v2.0.md) | Consolidated draft; owner review |
| Product workflows | [Use-Case Catalogue v0.1](../product/USE-CASE-CATALOGUE-v0.1.md) | Initial role-based use cases |
| API schemas | [OpenAPI v1 draft](../api/openapi-v1-draft.yaml) | Draft schemas; validation pending |
| UX | [UI/UX Specification v0.1](../product/UI-UX-SPECIFICATION-v0.1.md) | Screen inventory/wireframes; owner review |
| Architecture | [Architecture v2.0](../architecture/ARCHITECTURE-SPECIFICATION-v2.0.md) | Draft; proof required |
| Data | [Data Dictionary/ERD v2.0](../data/DATA-DICTIONARY-ERD-v2.0.md) | Logical draft; not DDL |
| Workflow evidence | [Work Stage/Evidence v0.1](../workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v0.1.md) | Stage catalogue and photo matrix not frozen |
| Report Ticket | [Report Ticket v2.0](../workflow/REPORT-TICKET-SPECIFICATION-v2.0.md) | Consolidated draft |
| Ticket/Batch workflow | [State Machine v2.0](../workflow/TICKET-BATCH-STATE-MACHINE-v2.0.md) | Draft; open decisions |
| Work stages/evidence | [Evidence Specification v0.1](../workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v0.1.md) | Partial; stage catalogue not frozen |
| Report Ticket | [Report Ticket v2.0](../workflow/REPORT-TICKET-SPECIFICATION-v2.0.md) | Consolidated draft |
| API | [API Contract v1.0](../api/API-CONTRACT-v1.0.md) · [OpenAPI v1 draft](../api/openapi-v1-draft.yaml) | Endpoint/semantic draft; schemas require review and completion |
| Security | [Threat Model v0.1](../security/THREAT-MODEL-v0.1.md) | Initial threat model; review pending |
| Permissions | [Permission Matrix v2.0](../security/PERMISSION-MATRIX-v2.0.md) | Draft; role decisions open |
| Security | [Threat Model v0.1](../security/THREAT-MODEL-v0.1.md) | Initial draft |
| UI/UX | [UI/UX Specification v0.1](../product/UI-UX-SPECIFICATION-v0.1.md) | Screen inventory/wireframes; owner review |
| Testing | [Test Strategy v2.0](../testing/TEST-STRATEGY-v2.0.md) | Strategy; detailed test cases incomplete |
| Technical feasibility | [POC Plan v2.0](../technical/TECHNICAL-PROOF-OF-CONCEPT-v2.0.md) | Plan only; experiments not all passed |
| Migration | [Migration Plan v2.0](../migration/DATA-MIGRATION-PLAN-v2.0.md) | Plan; source inventory absent |
| Operations | [Deployment/Recovery v2.0](../operations/DEPLOYMENT-AND-RECOVERY-PLAN-v2.0.md) | Plan; restore proof absent |
| Migration | [Migration Plan v2.0](../migration/DATA-MIGRATION-PLAN-v2.0.md) | Plan; source inventory absent |
| Implementation roadmap | [Roadmap v2.0](../implementation/IMPLEMENTATION-ROADMAP-v2.0.md) | Preparation-first; build hold |

## 3. Authority hierarchy

When documents conflict, apply this order:

1. Direct current owner instruction/decision, recorded in the decision register.
2. PRD v2.0 for product/business requirements.
3. Approved Architecture, Data Dictionary, State Machine, API and Permission Matrix v2 documents once owner-approved.
4. Approved supporting ADRs, evidence and operations plans.
5. Historical/superseded documents are reference only and must never override current decisions.
6. POC source code is not a business specification and does not override any document.

If a conflict is found, stop the affected requirement and record it in the decision register. Do not silently choose whichever document is easiest to code.

## 4. Historical/superseded documents

| Document | Status |
|---|---|
| Root PRD.md v1.1 | Historical; superseded by PRD v2.0 |
| docs/api/API-SPECIFICATION.md | Legacy Group-centric API; do not implement |
| docs/architecture/ARCHITECTURE-SPECIFICATION.md | Older architecture; reconcile against Architecture v2.0 |
| docs/security/PERMISSION-MATRIX.md | Historical/superseded; use Permission Matrix v2.0 draft |
| docs/workflow/STAGE-DICTIONARY.md | Group-level stage model; not current Ticket-centric workflow |
| docs/workflow/STATE-TRANSACTION-SPECIFICATION.md | Legacy Group state machine; do not implement |
| docs/workflow/REPORT-TICKET-SPECIFICATION.md | Discovery reference; superseded by Report Ticket v2.0 |
| docs/architecture/PT-TPB-STATE-TRANSITION-COMMAND-CONTRACTS.md | Ticket-centric draft with older Team/Competency assumptions; reconcile against State Machine v2.0 |
| docs/architecture/PT-TPB-ERD-DATA-DICTIONARY.md | Prior logical model includes removed competency requirements; reconcile against Data Dictionary v2.0 |
| docs/implementation/IMPLEMENTATION-PLAN.md | Older Group-based implementation plan; superseded by Implementation Roadmap v2.0 |
| docs/reviews/FINAL-CONSISTENCY-AUDIT.md | Audit of older baseline; not a current readiness approval |

## 5. Build authorization

No current working document alone authorizes frontend/core implementation, production migration, hosted deployment, paid service, or KKH integration. Build authorization requires all gates in the Pre-Implementation Readiness Pack to pass and explicit owner approval.
