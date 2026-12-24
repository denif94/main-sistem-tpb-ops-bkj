# Archive Index — PT TPB OMS

## Purpose and rules
This is the one-branch historical index for development, testing, handling, review, and audit. `main` remains the only active source of truth. The original branch snapshots below are preserved byte-for-byte under `history/branch-tips/`.

## Historical branch tips preserved
| Historical branch | Tip SHA | Snapshot folder |
|---|---|---|
| architecture/pttpb-redesign-stage-1 | `af7b3445adfd9b03ad57f78b4e8a07232c2d7261` | `history/branch-tips/architecture-pttpb-redesign-stage-1/` |
| archive/main-pre-consolidation-2026-12-23 | `a730f1c27a4f593964523bf9aafa5424ef3ea1b5` | `history/branch-tips/archive-main-pre-consolidation-2026-12-23/` |
| consolidation/pttpb-mainline-2026-12-23 | `ef9e2a60af6e4e12e5b72429e84a6c986010b0db` | `history/branch-tips/consolidation-pttpb-mainline-2026-12-23/` |
| docs/pre-implementation-readiness | `92fd3800f0f1ba8a960a1d29647229a1c2299767` | `history/branch-tips/docs-pre-implementation-readiness/` |
| docs/ticket-report-discovery | `c4ca102bf9772411aaddb92c0fa25f6024b66a09` | `history/branch-tips/docs-ticket-report-discovery/` |
| fix/phase-1-timestamp-units | `29652b0cc4593f38f7cb125bb20e568b3484f6b4` | `history/branch-tips/fix-phase-1-timestamp-units/` |
| poc/poc-01-bug-hunt-hardening | `8eb1903937f2b17fa739410f9f0b12c9541bb7a7` | `history/branch-tips/poc-poc-01-bug-hunt-hardening/` |
| poc/poc-01-d1-atomicity | `65dc2592d9865f9f9ae34d0f342e7e075f920abc` | `history/branch-tips/poc-poc-01-d1-atomicity/` |
| poc/poc-01-d1-efficiency-audit | `2598013d65983ecff616a8214394a418f13492c4` | `history/branch-tips/poc-poc-01-d1-efficiency-audit/` |

Each snapshot folder contains the exact file tree from that branch tip plus `__ARCHIVE_NOTICE.md`. Branch tips are preserved for provenance; their contents are not current specifications.

## Historical categories
- Product discovery and PRD revisions.
- Architecture, API, DDL, ERD and data dictionary drafts.
- Workflow, ticket/report, stage and state-machine experiments.
- Security, permission, authentication and offline protocol drafts.
- Migration, deployment, operations and recovery plans.
- POC source code, SQL migrations, fixtures and test suites.
- Bug-hunt, performance, quota, workload, concurrency, and hosted-smoke reports.
- Review, consistency, readiness, and implementation audit records.

## How to interpret evidence
1. Read `AI-READING-GUIDE.md`, `DECISION-CHANGELOG.md`, and `TRIAL-AND-ERROR-REGISTER.md` first.
2. Read exact original documents in their branch snapshot; do not silently mix versions from different tips.
3. A test result applies only to its recorded commit, environment, fixture and scope.
4. No historical result proves hosted production readiness, Rp0 storage sustainability, physical Android readiness, backup/restore, or migration correctness.
5. Never merge this branch wholesale into main.
