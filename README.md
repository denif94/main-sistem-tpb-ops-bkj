# PT TPB Operational Management System

Repository untuk persiapan, konsolidasi spesifikasi, arsitektur, eksperimen teknis lokal, dan pengembangan sistem operasional **PT Trisatria Persada Borneo (PT TPB)**.

## Current preparation authority

**Start here:** [Documentation Index](docs/readiness/INDEX.md) · [Pre-Implementation Readiness Pack](docs/readiness/PRE-IMPLEMENTATION-READINESS.md) · [Final Pre-Implementation Audit](docs/readiness/FINAL-PRE-IMPLEMENTATION-AUDIT-v1.0.md) · [Final Decisions](docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md)

**Current product baseline:** [PRD v2.0](docs/product/PRD-v2.0.md)

**Owner decisions and unresolved inputs:** [Decision Register](docs/readiness/OPEN-DECISIONS-AND-ASSUMPTIONS.md)

**Requirement traceability:** [Requirement-to-Design-to-Test Matrix](docs/readiness/REQUIREMENT-TRACEABILITY.md) · [Project Risk Register](docs/readiness/PROJECT-RISK-REGISTER-v0.1.md) · [Rp0 Provider Capacity Baseline](docs/technical/RP0-PROVIDER-CAPACITY-BASELINE-2026-12-24.md)

**Current architecture:** [Architecture v2.0](docs/architecture/ARCHITECTURE-SPECIFICATION-v2.0.md) · [Data Dictionary/ERD v2.0](docs/data/DATA-DICTIONARY-ERD-v2.0.md) · [Ticket/Batch State Machine v2.0](docs/workflow/TICKET-BATCH-STATE-MACHINE-v2.0.md) · [API Contract v1.0](docs/api/API-CONTRACT-v1.0.md) · [OpenAPI v1 draft](docs/api/openapi-v1-draft.yaml)

**Product/workflow design:** [Use-Case Catalogue](docs/product/USE-CASE-CATALOGUE-v0.1.md) · [UI/UX Specification](docs/product/UI-UX-SPECIFICATION-v0.1.md) · [Work Stage/Evidence v1.0](docs/workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md) · [Master Data Final Specification](docs/data/MASTER-DATA-FINAL-SPECIFICATION-v1.0.md) · [Report Ticket v2.0](docs/workflow/REPORT-TICKET-SPECIFICATION-v2.0.md)

**Security, UX and operations:** [Permission Matrix v2.0](docs/security/PERMISSION-MATRIX-v2.0.md) · [Threat Model](docs/security/THREAT-MODEL-v0.1.md) · [UI/UX Specification](docs/product/UI-UX-SPECIFICATION-v0.1.md) · [Test Strategy v2.0](docs/testing/TEST-STRATEGY-v2.0.md) · [POC Plan v2.0](docs/technical/TECHNICAL-PROOF-OF-CONCEPT-v2.0.md) · [Migration Plan v2.0](docs/migration/DATA-MIGRATION-PLAN-v2.0.md) · [Deployment/Recovery Plan v2.0](docs/operations/DEPLOYMENT-AND-RECOVERY-PLAN-v2.0.md)

### Important status

<em>Preparation is in progress. Frontend and core application implementation are on hold until the readiness gates are completed and the owner explicitly authorizes implementation.</em>

The existing Ticket-centric POC source is experimental evidence only. It is not the final application and does not establish that requirements, APIs, database design, security, offline behavior, or capacity are ready.

## Product and architecture rules

- Ticket is the independent work item; Ticket Group and Group Claim are obsolete.
- Mobilization Batch represents one physical trip and does not merge Ticket lifecycles.
- Report Ticket requires Customer only; no Vehicle ID or Work Location is required.
- Operational Tickets require Customer, controlled Work Location, and free-text Vehicle ID in MVP.
- Competency Matrix is removed from MVP.
- Target platform accepted: Cloudflare Pages, Workers, D1 and R2; D1 atomicity/concurrency and free-tier capacity proof remain mandatory.
- Rp0 mandatory recurring cost; no paid upgrade, overage, or paid fallback without explicit owner approval.
- KKH remains independent and must not be changed or interrupted.
- Use synthetic data only in preparation experiments.
- WITA (Asia/Makassar) is the business timezone.

## Historical technical documents — reference only

These documents are retained for provenance only. Do not implement from them. Use the canonical specifications listed in the Repository Document Register:

- [Consolidated Engineering Baseline v1.0](docs/architecture/PT-TPB-CONSOLIDATED-BASELINE-v1.0.md)
- [Architecture Specification](docs/architecture/ARCHITECTURE-SPECIFICATION.md)
- [Ticket-centric API Target Contract v0.1](docs/api/API-TARGET-CONTRACT-TICKET-CENTRIC-v0.1.md)
- [Ticket-centric ERD & Data Dictionary](docs/architecture/PT-TPB-ERD-DATA-DICTIONARY.md)
- [Draft DDL v0.1 — review only, not a migration](docs/architecture/PT-TPB-DDL-DRAFT-v0.1.sql)
- [State Transition & Command Contracts](docs/architecture/PT-TPB-STATE-TRANSITION-COMMAND-CONTRACTS.md)
- [Offline Sync Protocol v0.2 — prototype only](docs/architecture/PT-TPB-OFFLINE-SYNC-PROTOCOL-v0.2.md)
- [Device Lifecycle Specification v0.1](docs/architecture/PT-TPB-DEVICE-LIFECYCLE-SPEC-v0.1.md)
- [Authentication & Device Security ADR v0.1](docs/security/PT-TPB-AUTHENTICATION-DEVICE-SECURITY-ADR-v0.1.md)
- [Implementation Plan](docs/implementation/IMPLEMENTATION-PLAN.md) — must be replaced/reconciled before build.

## Historical / superseded documents

- Root `PRD.md` v1.1 is historical; use PRD v2.0.
- `docs/api/API-SPECIFICATION.md` is legacy Group-centric API.
- Older Permission Matrix and Group-based workflows are not current authorization authority.
- Old Group Claim / Processor Lock POC harness is historical and must not be used as the target model.

## Development and release restrictions

- No production Worker creation/deployment, hosted migration, production data import, or KKH integration during preparation.
- No paid plan, paid overage, automatic upgrade, or billing-linked fallback.
- No production DDL deployment.
- No broad hosted stress tests before local workload simulation has met the approved target.
- Any future build starts only after the readiness checklist passes and explicit owner authorization.


## Final preparation decision set (2026-12-24)

- [Final Business and Analyst Decisions v1.0](docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md) is the authority for closed business/specification gaps.
- [Master Data Final Specification v1.0](docs/data/MASTER-DATA-FINAL-SPECIFICATION-v1.0.md) is the canonical Master Data policy.
- [Work Stage/Evidence v1.0](docs/workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md) defines six Ticket stages and two Batch mobilization activities.
- [Final Pre-Implementation Audit v1.0](docs/readiness/FINAL-PRE-IMPLEMENTATION-AUDIT-v1.0.md) records the final specification audit and outstanding technical gates.

**Specification consolidation is complete; technical readiness is not proven. Frontend/core implementation remains HOLD.**


## AI handoff and repository authority (binding)

- Read [AI-START-HERE.md](AI-START-HERE.md) before any work. It is the durable handoff if all chat sessions are deleted.
- Only `main` is the active product/specification baseline. `Arsip` is historical/testing evidence only.
- Use [Repository Document Register](docs/readiness/REPOSITORY-DOCUMENT-REGISTER-v1.0.md) to distinguish canonical, supporting, historical and experimental files.
- Use [Test Evidence Register](docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md) for verified runs, tested scope and limitations.
- Task 06 local verification and deployment preparation: [Task 06 Handover](docs/handover/TASK-06-INTEGRATION-BACKUP-RECOVERY-TESTING-HANDOVER.md) and [Deployment Readiness](docs/operations/DEPLOYMENT-READINESS-TASK-06.md). These are local engineering checks only; no production deployment or production resource creation occurred.
- Current readiness remains HOLD: Rp0 evidence storage, hosted D1/R2/Workers behavior, physical Android/device security, Google Drive restore and migration-source inventory are not proven.
- No frontend/core production implementation, production deployment, production migration, KKH integration or paid service is authorized until all gates pass and the owner explicitly approves.
