# PT TPB Operational Management System — Development Roadmap

Repository dokumentasi, spesifikasi, dan pengembangan sistem operasional PT Trisatria Persada Borneo (PT TPB).

## Product Baseline

- [Product Requirements Document (PRD)](PRD.md)
- [Final Consistency Audit](docs/reviews/FINAL-CONSISTENCY-AUDIT.md)

## Architecture and Data

- [Architecture Specification](docs/architecture/ARCHITECTURE-SPECIFICATION.md)
- [Free-Tier Cost Constraints](docs/architecture/FREE-TIER-COST-CONSTRAINTS.md)
- [Data Dictionary and ERD](docs/data/DATA-DICTIONARY-ERD.md)
- [Permission Matrix](docs/security/PERMISSION-MATRIX.md)

## Workflow and API

- [State and Transaction Specification](docs/workflow/STATE-TRANSACTION-SPECIFICATION.md)
- [Stage Dictionary](docs/workflow/STAGE-DICTIONARY.md)
- [API Specification](docs/api/API-SPECIFICATION.md)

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

---

## Report Ticket Discovery

Report Ticket is a fifth Ticket Type, separate from standard operational data exports. The canonical discovery, fields, workflow, scheduler, and acceptance baseline is [Report Ticket Specification](docs/workflow/REPORT-TICKET-SPECIFICATION.md).
