# Documentation Index and Authority Hierarchy — PT TPB OMS

## 1. Start here

1. [Final Pre-Implementation Audit v1.0](FINAL-PRE-IMPLEMENTATION-AUDIT-v1.0.md) — latest audit verdict and remaining technical gates.
2. [Final Business and Analyst Decisions v1.0](FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md) — owner decisions and analyst defaults, clearly distinguished.
3. [Master Data Final Specification v1.0](../data/MASTER-DATA-FINAL-SPECIFICATION-v1.0.md) — Customer, GPS, Dashcam and Dismantle rules.
4. [Work Stage/Evidence v1.0](../workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md) — six Ticket stages and two Batch activities.
5. [Functional Requirements v1.0](../product/FUNCTIONAL-REQUIREMENTS-v1.0.md) — stable functional requirement IDs.
6. [Domain Glossary v1.0](../product/DOMAIN-GLOSSARY-v1.0.md) — canonical terms.
7. [Acceptance Test Catalogue v1.0](../testing/ACCEPTANCE-TEST-CATALOGUE-v1.0.md) — executable acceptance scenarios.
8. [UAT Scripts v1.0](../testing/UAT-TEST-SCRIPTS-v1.0.md) — role-based user acceptance journeys.
9. [Pre-Implementation Readiness Pack](PRE-IMPLEMENTATION-READINESS.md) — build gate and restrictions.
10. [PRD v2.0](../product/PRD-v2.0.md) — product baseline.
11. [Owner Decision Register](OPEN-DECISIONS-AND-ASSUMPTIONS.md) — locked decisions and closure history.
12. [Requirement Traceability](REQUIREMENT-TRACEABILITY.md) — requirements to design/tests/evidence.
13. [Project Risk Register](PROJECT-RISK-REGISTER-v0.1.md) — technical and operational risks.
14. [Implementation Roadmap v2.0](../implementation/IMPLEMENTATION-ROADMAP-v2.0.md) — preparation/build/pilot sequence.
15. [Historical Partial Consistency Audit](CURRENT-CONSISTENCY-AUDIT-v0.1.md) — retained historical audit only.

## 2. Current authoritative and supporting documents

| Area | Document | Status |
|---|---|---|
| Product | [PRD v2.0](../product/PRD-v2.0.md) | Binding baseline plus final decision addendum |
| Functional requirements | [Functional Requirements v1.0](../product/FUNCTIONAL-REQUIREMENTS-v1.0.md) | Specification baseline |
| Domain terms | [Domain Glossary v1.0](../product/DOMAIN-GLOSSARY-v1.0.md) | Canonical vocabulary |
| Use cases | [Use-Case Catalogue v0.1](../product/USE-CASE-CATALOGUE-v0.1.md) | Initial catalogue; detailed coverage mapped to FRs |
| UX | [UI/UX Specification v0.1](../product/UI-UX-SPECIFICATION-v0.1.md) | Design only; no frontend implementation |
| Architecture | [Architecture v2.0](../architecture/ARCHITECTURE-SPECIFICATION-v2.0.md) | Target design; technical proof required |
| Sequence flows | [Sequence Flows v1.0](../architecture/SEQUENCE-FLOWS-v1.0.md) | Claim, Batch, scheduler, reports, evidence |
| Data | [Data Dictionary/ERD v2.0](../data/DATA-DICTIONARY-ERD-v2.0.md) | Logical model; DDL review still required |
| Master Data | [Master Data Final v1.0](../data/MASTER-DATA-FINAL-SPECIFICATION-v1.0.md) | Binding Master Data policy |
| Ticket/Batch | [State Machine v2.0](../workflow/TICKET-BATCH-STATE-MACHINE-v2.0.md) | Baseline plus final addendum |
| Stage/evidence | [Work Stage/Evidence v1.0](../workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md) | Six Ticket stages, two Batch activities |
| Report Ticket | [Report Ticket v2.0](../workflow/REPORT-TICKET-SPECIFICATION-v2.0.md) | Baseline plus completed period/template addendum |
| API | [API Contract v1.0](../api/API-CONTRACT-v1.0.md) | Endpoint inventory; JSON schemas and runtime semantic tests remain pending |
| OpenAPI | [OpenAPI v1 draft](../api/openapi-v1-draft.yaml) | Redocly minimal lint PASS (run #70); full semantic contract/runtime validation pending |
| Permissions | [Permission Matrix v2.0](../security/PERMISSION-MATRIX-v2.0.md) | Final analyst permission addendum |
| Threat model | [Threat Model v0.1](../security/THREAT-MODEL-v0.1.md) | Risk analysis; technical controls require proof |
| Testing | [Test Strategy v2.0](../testing/TEST-STRATEGY-v2.0.md) | Strategy and required test groups |
| Acceptance | [Acceptance Test Catalogue v1.0](../testing/ACCEPTANCE-TEST-CATALOGUE-v1.0.md) | Test cases specified; execution pending |
| UAT | [UAT Scripts v1.0](../testing/UAT-TEST-SCRIPTS-v1.0.md) | Role-based scripts; execution pending |
| Technical proof | [POC Plan v2.0](../technical/TECHNICAL-PROOF-OF-CONCEPT-v2.0.md) · [Rp0 Provider Capacity Baseline](../technical/RP0-PROVIDER-CAPACITY-BASELINE-2026-12-24.md) | Required experiments; storage feasibility not proven |
| Migration | [Migration Plan v2.0](../migration/DATA-MIGRATION-PLAN-v2.0.md) · [Import Templates/Validation v1.0](../migration/IMPORT-TEMPLATES-AND-VALIDATION-v1.0.md) | Templates complete; actual source inventory/dry run pending |
| Operations | [Deployment/Recovery v2.0](../operations/DEPLOYMENT-AND-RECOVERY-PLAN-v2.0.md) | Backup A defined; real restore pending |
| Risk | [Risk Register v0.1](PROJECT-RISK-REGISTER-v0.1.md) | Final specification closure addendum |

## 3. Authority hierarchy

1. Direct current owner instruction/decision, recorded in the final decision register.
2. Final Business and Analyst Decisions v1.0, with OWNER and ANALYST labels preserved.
3. PRD v2.0 for product/business requirements.
4. Current Architecture, Data Dictionary, State Machine, API and Permission Matrix with their final addenda.
5. Final Master Data and Work Stage/Evidence specifications.
6. Supporting test, migration, operations and technical evidence.
7. Historical/superseded documents and POC source code never override current business decisions.

If two current documents conflict, the final decision register wins for business rules; technical design must be reconciled before implementation. Never silently choose the easiest rule to code.

## 4. Historical/superseded documents

| Document | Status |
|---|---|
| Root PRD.md v1.1 | Historical; superseded by PRD v2.0 |
| docs/api/API-SPECIFICATION.md | Legacy Group-centric API; do not implement |
| docs/architecture/ARCHITECTURE-SPECIFICATION.md | Older architecture |
| docs/security/PERMISSION-MATRIX.md | Historical; use v2.0 plus final addendum |
| docs/workflow/STAGE-DICTIONARY.md | Old mixed Group-stage model; superseded by six Ticket stages + two Batch activities |
| docs/workflow/STATE-TRANSACTION-SPECIFICATION.md | Legacy Group state machine |
| docs/workflow/REPORT-TICKET-SPECIFICATION.md | Discovery reference; superseded by v2.0 |
| docs/architecture/PT-TPB-STATE-TRANSITION-COMMAND-CONTRACTS.md | Historical Ticket-centric draft; reconcile only as reference |
| docs/architecture/PT-TPB-ERD-DATA-DICTIONARY.md | Prior logical model; not canonical |
| docs/implementation/IMPLEMENTATION-PLAN.md | Older Group-based plan |
| docs/reviews/FINAL-CONSISTENCY-AUDIT.md | Audit of older baseline |

## 5. Build authorization

No document or merge authorizes frontend/core implementation, production migration, hosted deployment, paid service, or KKH integration. Build authorization requires all technical gates to pass and explicit owner approval.

**End of Documentation Index**


## Repository-wide reading contract (2026-12-24)

Read [AI-START-HERE.md](../../AI-START-HERE.md) first. It is the mandatory handoff for a new AI/developer and is designed to preserve continuity without prior chat history.

Use [Repository Document Register](REPOSITORY-DOCUMENT-REGISTER-v1.0.md) to identify authority: CANONICAL, SUPPORTING, HISTORICAL or EXPERIMENTAL. A file's presence does not make it authoritative. Use [Test Evidence Register](../testing/TEST-EVIDENCE-REGISTER-v1.0.md) for exact CI run IDs and limitations.

The `Arsip` branch is historical/testing evidence only. `main` is the sole active source of truth.

## Task 09–10 remediation and operations links

- [Task 09 WITA Midnight Scheduler Hardening Handover](../handover/TASK-09-WITA-MIDNIGHT-SCHEDULER-HARDENING-HANDOVER.md)
- [Task 10 Final Consolidated Remediation Handover](../handover/TASK-10-FINAL-CONSOLIDATED-REMEDIATION-HANDOVER.md)
- [Cloudflare Plan Limits and Cost Alerts](../operations/CLOUDFLARE-PLAN-LIMITS-AND-COST-ALERTS.md)
- [Static Assets versus Pages Decision](../operations/STATIC-ASSETS-VS-PAGES-DECISION.md)
- [Backup Monitoring and Restore Runbook](../operations/BACKUP-MONITORING-AND-RESTORE-RUNBOOK.md)
- [Task 10 Deployment and Operations Readiness](../operations/TASK-10-DEPLOYMENT-OPERATIONS-READINESS.md)
