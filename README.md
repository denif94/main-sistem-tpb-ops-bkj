# PT TPB Operational Management System — Development Roadmap

Repository dokumentasi, spesifikasi, dan pengembangan sistem operasional PT Trisatria Persada Borneo (PT TPB).

## Product Baseline

- [Product Requirements Document (PRD)](PRD.md)
- [Final Consistency Audit](docs/reviews/FINAL-CONSISTENCY-AUDIT.md)

## Architecture and Data

- [Architecture Specification](docs/architecture/ARCHITECTURE-SPECIFICATION.md)
- [PT TPB Architecture Redesign Stage 1](docs/architecture/PT-TPB-ARCHITECTURE-REDESIGN-STAGE-1.md)
- [D1 Query Budget and Simulation Plan](docs/architecture/PT-TPB-D1-QUERY-BUDGET-SIMULATION-PLAN-v0.1.md)
- [Data Dictionary and ERD](docs/data/DATA-DICTIONARY-ERD.md)
- [Permission Matrix](docs/security/PERMISSION-MATRIX.md)
- [Offline Data Encryption Design](docs/security/OFFLINE-DATA-ENCRYPTION-DESIGN-v0.1.md)

## Workflow and API

- [State and Transaction Specification](docs/workflow/STATE-TRANSACTION-SPECIFICATION.md)
- [Stage Dictionary](docs/workflow/STAGE-DICTIONARY.md)
- [API Target Contract — Ticket-Centric](docs/api/API-TARGET-CONTRACT-TICKET-CENTRIC-v0.1.md)
- [Offline Sync Protocol v0.2](docs/architecture/PT-TPB-OFFLINE-SYNC-PROTOCOL-v0.2.md)
- [Ticket Work Packet Data Model v0.1](docs/architecture/PT-TPB-WORK-PACKET-DATA-MODEL-v0.1.md)
- [Legacy API Specification v1.0 — Historical](docs/api/API-SPECIFICATION.md)

## Migration, Testing and Operations

- [Data Migration Plan](docs/migration/DATA-MIGRATION-PLAN.md)
- [Test Strategy](docs/testing/TEST-STRATEGY.md)
- [Deployment and Recovery Plan](docs/operations/DEPLOYMENT-AND-RECOVERY-PLAN.md)

## Implementation

- [Implementation Plan](docs/implementation/IMPLEMENTATION-PLAN.md)
- [Technical Proof of Concept](docs/technical/TECHNICAL-PROOF-OF-CONCEPT.md)
- [POC-01 D1 Atomicity & Concurrency Harness](poc/poc-01/README.md)

## Development Rule

Implementation must follow the approved PRD and technical baseline. The mandatory recurring service-cost constraint is Rp0. Do not begin full feature implementation before the mandatory technical proof-of-concept gates pass. Keep the existing KKH application independent and operational during Phase 1.
