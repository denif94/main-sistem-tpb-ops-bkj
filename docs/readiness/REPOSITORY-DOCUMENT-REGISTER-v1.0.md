# Repository Document Register v1.0

**As of:** 2026-12-24 | **Branch:** main  
Presence in the repository does not make a file authoritative.

## Status definitions
- **CANONICAL** — active requirement/design authority; read with Final Decisions.
- **SUPPORTING** — current supporting design, test, migration or operations detail; must remain consistent with canonical decisions.
- **HISTORICAL** — retained for traceability; not an implementation source.
- **EXPERIMENTAL** — POC/test code or report; proves only its exact tested scope, never production readiness.

## Primary entry points

| Path | Status | Use |
|---|---|---|
| `AI-START-HERE.md` | CANONICAL HANDOFF | First file for every new AI/developer. |
| `README.md` | CANONICAL NAVIGATION | Repository summary and guardrails. |
| `docs/readiness/INDEX.md` | CANONICAL NAVIGATION | Document hierarchy and links. |
| `docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md` | CANONICAL | Closed owner decisions and analyst defaults. |
| `docs/readiness/FINAL-PRE-IMPLEMENTATION-AUDIT-v1.0.md` | CANONICAL STATUS | Current readiness verdict and gates. |
| `docs/readiness/OPEN-DECISIONS-AND-ASSUMPTIONS.md` | CANONICAL REGISTER | Decision history; final register overrides resolved items. |
| `docs/readiness/REPOSITORY-DOCUMENT-REGISTER-v1.0.md` | CANONICAL INDEX | This file. |
| `docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md` | CANONICAL EVIDENCE INDEX | Verified CI runs and limitations. |

## Canonical product and workflow specifications

| Path | Status | Authority |
|---|---|---|
| `docs/product/PRD-v2.0.md` | CANONICAL | Product scope/business requirements. |
| `docs/product/FUNCTIONAL-REQUIREMENTS-v1.0.md` | CANONICAL | Stable FR IDs and traceability. |
| `docs/product/DOMAIN-GLOSSARY-v1.0.md` | CANONICAL | Canonical vocabulary. |
| `docs/product/USE-CASE-CATALOGUE-v0.1.md` | SUPPORTING | Use cases mapped to FRs. |
| `docs/product/UI-UX-SPECIFICATION-v0.1.md` | SUPPORTING | UI design only; no frontend authorization. |
| `docs/architecture/ARCHITECTURE-SPECIFICATION-v2.0.md` | CANONICAL DESIGN | Target architecture; technical proof required. |
| `docs/architecture/SEQUENCE-FLOWS-v1.0.md` | SUPPORTING | Claim, Batch, scheduler, report and evidence flows. |
| `docs/data/DATA-DICTIONARY-ERD-v2.0.md` | CANONICAL DESIGN | Logical data model; DDL freeze pending. |
| `docs/data/MASTER-DATA-FINAL-SPECIFICATION-v1.0.md` | CANONICAL | Customer, Work Location, GPS, Dashcam and Dismantle. |
| `docs/workflow/TICKET-BATCH-STATE-MACHINE-v2.0.md` | CANONICAL DESIGN | Ticket/Batch state rules and final addenda. |
| `docs/workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md` | CANONICAL | Six Ticket stages, two Batch activities, evidence. |
| `docs/workflow/REPORT-TICKET-SPECIFICATION-v2.0.md` | CANONICAL | Final form/schedule addenda override older candidate text. |
| `docs/api/API-CONTRACT-v1.0.md` | CANONICAL DRAFT | Endpoint inventory; schemas/runtime tests not frozen. |
| `docs/api/openapi-v1-draft.yaml` | SUPPORTING DRAFT | Minimal lint passed; semantic validation remains. |
| `docs/security/PERMISSION-MATRIX-v2.0.md` | CANONICAL | Roles and final permission addendum. |

## Supporting readiness, testing, migration and operations
- `docs/security/THREAT-MODEL-v0.1.md` — SUPPORTING risk analysis; controls require implementation proof.
- `docs/technical/TECHNICAL-PROOF-OF-CONCEPT-v2.0.md` — SUPPORTING test plan, not a proof result.
- `docs/technical/RP0-PROVIDER-CAPACITY-BASELINE-2026-12-24.md` — SUPPORTING capacity facts and critical storage risk.
- `docs/testing/TEST-STRATEGY-v2.0.md`, `ACCEPTANCE-TEST-CATALOGUE-v1.0.md`, `UAT-TEST-SCRIPTS-v1.0.md` — SUPPORTING; execution status is in Test Evidence Register.
- `docs/migration/DATA-MIGRATION-PLAN-v2.0.md`, `IMPORT-TEMPLATES-AND-VALIDATION-v1.0.md`, `templates/*.csv` — SUPPORTING templates; source inventory/dry run pending.
- `docs/operations/DEPLOYMENT-AND-RECOVERY-PLAN-v2.0.md` — SUPPORTING; real backup/restore not proven.
- `docs/implementation/IMPLEMENTATION-ROADMAP-v2.0.md` — SUPPORTING roadmap; implementation remains HOLD.
- `docs/readiness/PRE-IMPLEMENTATION-READINESS.md`, `REQUIREMENT-TRACEABILITY.md`, `PROJECT-RISK-REGISTER-v0.1.md` — SUPPORTING readiness/traceability/risk.
- `scripts/validate_pttpb_docs.py` and `.github/workflows/pttpb-docs-validation.yml` — SUPPORTING documentation validation.

## Historical / non-canonical documents
Retained for provenance; do not implement from them:
- `PRD.md` (legacy PRD v1.1).
- `docs/api/API-SPECIFICATION.md`; `API-TARGET-CONTRACT-TICKET-CENTRIC-v0.1.md`.
- `docs/architecture/ARCHITECTURE-SPECIFICATION.md`; `FREE-TIER-COST-CONSTRAINTS.md`; `PT-TPB-ARCHITECTURE-REDESIGN-STAGE-1.md`; `PT-TPB-CONSOLIDATED-BASELINE-v1.0.md`; `PT-TPB-D1-QUERY-BUDGET-SIMULATION-PLAN-v0.1.md`; `PT-TPB-DDL-DRAFT-v0.1.sql`; `PT-TPB-DDL-REVIEW-v0.1.md`; `PT-TPB-DDL-STRUCTURAL-AUDIT.md`; `PT-TPB-DEVICE-LIFECYCLE-SPEC-v0.1.md`; `PT-TPB-ERD-DATA-DICTIONARY.md`; `PT-TPB-OFFLINE-INDEXEDDB-OUTBOX-PROTOCOL-v0.1.md`; `PT-TPB-OFFLINE-SYNC-PROTOCOL-v0.2.md`; `PT-TPB-R2-ATTACHMENT-PROTOCOL-v0.1.md`; `PT-TPB-STAGE-1-AUDIT.md`; `PT-TPB-STATE-TRANSITION-COMMAND-CONTRACTS.md`; `PT-TPB-WORK-PACKET-DATA-MODEL-v0.1.md`; `PT-TPB-WORK-PACKET-DDL-EXPERIMENT-v0.1.sql`.
- `docs/data/DATA-DICTIONARY-ERD.md`; `docs/implementation/IMPLEMENTATION-PLAN.md`; `docs/migration/DATA-MIGRATION-PLAN.md`; `docs/operations/DEPLOYMENT-AND-RECOVERY-PLAN.md`; `docs/reviews/FINAL-CONSISTENCY-AUDIT.md`; `docs/readiness/CURRENT-CONSISTENCY-AUDIT-v0.1.md`.
- `docs/security/OFFLINE-DATA-ENCRYPTION-DESIGN-v0.1.md`; `docs/security/PERMISSION-MATRIX.md`; `docs/security/PT-TPB-AUTHENTICATION-DEVICE-SECURITY-ADR-v0.1.md`.
- `docs/technical/TECHNICAL-PROOF-OF-CONCEPT.md`; `docs/testing/TEST-STRATEGY.md`; `docs/workflow/REPORT-TICKET-SPECIFICATION.md`; `docs/workflow/STAGE-DICTIONARY.md`; `docs/workflow/STATE-TRANSACTION-SPECIFICATION.md`; `docs/workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v0.1.md`.

## Historical technical test reports
The following are retained as scoped experiment records, not production readiness certificates: `D1-QUERY-EFFICIENCY-AUDIT.md`, `D1-QUOTA-CONTROL-PLAN.md`, `POC-01-BUG-HUNT-ROUND-1.md`, `POC-01-BUG-HUNT-ROUND-2.md`, `POC-01-HOST-SIMULATION-RESULT.md`, `POC-01-HOSTED-WORKLOAD-REPLAY-SIMULATION.md`, `PT-TPB-ARCHITECTURE-HOSTED-SYNC-SMOKE-REPORT.md`, `PT-TPB-COMPETENCY-CLAIM-GATE-INDEX-BENCHMARK.md`, `PT-TPB-CONCURRENT-TICKET-LIFECYCLE-SIMULATION.md`, and `PT-TPB-DDL-LOCAL-QUERY-SCALE-EXPERIMENT.md`. Exact current CI evidence is in the Test Evidence Register.

## Experimental POC and test artifacts
Everything under `poc/poc-01/` is EXPERIMENTAL, not the production application. Workflows containing `poc`, `hosted-smoke` or `ddl-draft-validation` are test harnesses. The presence of a hosted-smoke workflow does not prove a hosted test passed. Older technical experiment reports are supporting historical evidence only; use Test Evidence Register for exact scope.

## Conflict rule
For business rules, Final Decisions wins. Update every affected canonical/supporting document in the same change. Never delete historical evidence merely to make the repository look clean.
