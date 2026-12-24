# PT TPB Operational Management System

Repository resmi untuk konsolidasi spesifikasi, arsitektur, POC, dan pengembangan sistem operasional **PT Trisatria Persada Borneo (PT TPB)**.

## Current authority

**Start here:** [PT TPB Consolidated Engineering Baseline v1.0](docs/architecture/PT-TPB-CONSOLIDATED-BASELINE-v1.0.md)

This baseline supersedes the earlier Ticket Group / Group Claim / Processor Lock model. The target architecture is Ticket-centric; Mobilization Batch represents one physical trip, not a work-order group.

## Canonical architecture and technical specifications

- [Consolidated Engineering Baseline v1.0](docs/architecture/PT-TPB-CONSOLIDATED-BASELINE-v1.0.md)
- [Architecture Redesign — current entry point](docs/architecture/PT-TPB-ARCHITECTURE-REDESIGN-STAGE-1.md)
- [Ticket-centric API Target Contract v0.1](docs/api/API-TARGET-CONTRACT-TICKET-CENTRIC-v0.1.md)
- [Ticket-centric ERD & Data Dictionary](docs/architecture/PT-TPB-ERD-DATA-DICTIONARY.md)
- [Draft DDL v0.1 — review only, not a migration](docs/architecture/PT-TPB-DDL-DRAFT-v0.1.sql)
- [State Transition & Command Contracts](docs/architecture/PT-TPB-STATE-TRANSITION-COMMAND-CONTRACTS.md)
- [DDL Structural Audit](docs/architecture/PT-TPB-DDL-STRUCTURAL-AUDIT.md)
- [Offline Sync Protocol v0.2 — prototype only](docs/architecture/PT-TPB-OFFLINE-SYNC-PROTOCOL-v0.2.md)
- [Work Packet Data Model v0.1](docs/architecture/PT-TPB-WORK-PACKET-DATA-MODEL-v0.1.md)
- [Device Lifecycle Specification v0.1](docs/architecture/PT-TPB-DEVICE-LIFECYCLE-SPEC-v0.1.md)
- [Authentication & Device Security ADR v0.1](docs/security/PT-TPB-AUTHENTICATION-DEVICE-SECURITY-ADR-v0.1.md)
- [Report Ticket Specification](docs/workflow/REPORT-TICKET-SPECIFICATION.md) — discovery baseline; historical Group/PIC assumptions still need reconciliation.

## Evidence and tests

- [Latest local CI Run #286](https://github.com/denif94/app-development-roadmap/actions/runs/51258294824) — passed on the architecture branch; consolidation must rerun CI.
- [D1 query-scale experiment](docs/technical/PT-TPB-DDL-LOCAL-QUERY-SCALE-EXPERIMENT.md)
- [Concurrent Ticket lifecycle simulation](docs/technical/PT-TPB-CONCURRENT-TICKET-LIFECYCLE-SIMULATION.md)
- [POC-01](poc/poc-01/README.md) — synthetic-only; do not connect to production or KKH.

## Historical / superseded documents

The following documents are retained for traceability, not as current implementation authority:
- PRD.md v1.1 — discovery baseline; still contains Ticket Group requirements.
- docs/architecture/ARCHITECTURE-SPECIFICATION.md — older Group-centric architecture.
- docs/api/API-SPECIFICATION.md — legacy API; its banner identifies superseded Group endpoints.
- Older data dictionary, permission matrix, workflow, migration, implementation, and operations documents must be reconciled against the consolidated baseline before implementation.
- The original POC-01 Group Claim/Processor Lock harness is historical and must not be used as the target business model or rerun as a hosted stress test.

## Development and release rules

- Rp0 mandatory recurring cost; no paid upgrade or overage without explicit owner approval.
- KKH remains independent and must not be changed.
- Use synthetic data only in POC.
- Do not deploy the draft DDL to hosted or production D1.
- Do not run broad hosted load tests while local simulations have not met the agreed targets.
- No production deployment, migration, employee onboarding, or paid service is authorized by this documentation.
