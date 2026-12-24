# Archive Index — PT TPB OMS

## Purpose
Preserve historical branch lineage and testing/documentation evidence without allowing old drafts or POC implementations to compete with the current `main` baseline.

## Branch lineage preserved
The archive consolidation commit has `main` as its first parent and the following historical branch tips as additional parents:

| Branch | Preserved tip | Notes |
|---|---|---|
| `architecture/pttpb-redesign-stage-1` | `af7b3445adfd9b03ad57f78b4e8a07232c2d7261` | Historical branch tip; inspect only for provenance/test history. |
| `archive/main-pre-consolidation-2026-12-23` | `a730f1c27a4f593964523bf9aafa5424ef3ea1b5` | Historical branch tip; inspect only for provenance/test history. |
| `consolidation/pttpb-mainline-2026-12-23` | `ef9e2a60af6e4e12e5b72429e84a6c986010b0db` | Historical branch tip; inspect only for provenance/test history. |
| `docs/pre-implementation-readiness` | `92fd3800f0f1ba8a960a1d29647229a1c2299767` | Historical branch tip; inspect only for provenance/test history. |
| `docs/ticket-report-discovery` | `c4ca102bf9772411aaddb92c0fa25f6024b66a09` | Historical branch tip; inspect only for provenance/test history. |
| `fix/phase-1-timestamp-units` | `29652b0cc4593f38f7cb125bb20e568b3484f6b4` | Historical branch tip; inspect only for provenance/test history. |
| `poc/poc-01-bug-hunt-hardening` | `8eb1903937f2b17fa739410f9f0b12c9541bb7a7` | Historical branch tip; inspect only for provenance/test history. |
| `poc/poc-01-d1-atomicity` | `65dc2592d9865f9f9ae34d0f342e7e075f920abc` | Historical branch tip; inspect only for provenance/test history. |
| `poc/poc-01-d1-efficiency-audit` | `2598013d65983ecff616a8214394a418f13492c4` | Historical branch tip; inspect only for provenance/test history. |

Some listed branches were already ancestors of main; they are preserved in main's existing ancestry as well. Additional-parent links retain divergent tips, including branches whose changes were squash-merged into main and therefore are not ancestors of main.

## Current-tree policy
Only archive index and test documentation belong in this branch's current tree. Historical source files are reachable through the Git commit graph but are intentionally not copied into the current branch tree.

## Reading rules
1. Read current requirements only from `main`.
2. Read exact verified CI results from `main:docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md`.
3. Historical reports are not equivalent to successful CI runs.
4. A test report applies only to its recorded commit, environment, fixture and test scope.
5. No historical result proves hosted production readiness, sustainable Rp0 storage, physical Android readiness, backup/restore or migration readiness.

## Historical test and experiment areas
- Ticket-centric and earlier Group-centric POC iterations.
- D1 schema/atomicity/concurrency and query-efficiency experiments.
- Work Packet model and offline outbox/IndexedDB experiments.
- Device lifecycle, sync command, ticket creation/queue, report scheduler and WITA scheduler prototypes.
- Bug-hunt hardening and workload simulations.
- Historical API, ERD, permission, migration and deployment drafts.

**Important:** The final POC CI suite #482 excluded the old Group-centric POC-01 A–E stress suite. Do not describe that excluded suite as passing final validation.
