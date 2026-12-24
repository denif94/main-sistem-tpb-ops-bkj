> **HISTORICAL / NON-CANONICAL — DO NOT IMPLEMENT FROM THIS FILE.** Retained for audit trail and historical context only. Active authority: `AI-START-HERE.md`, `docs/readiness/INDEX.md`, `docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md`, and canonical files listed in `docs/readiness/REPOSITORY-DOCUMENT-REGISTER-v1.0.md`. If this file conflicts with those sources, this file is superseded.

# PT TPB Stage 1 — Audit of Business Rules and ERD

**Status:** Completed review; corrective edits applied  
**Date:** 2026-12-22  
**Scope:** Audit of the finalized Ticket-centric business rules and ERD/Data Dictionary draft. This is a design audit only; no source code, DDL, hosted test, production change, or KKH change.

## 1. Executive result

The overall architecture remains coherent: independent Tickets, separate claim/execution/mobilization membership, one physical-trip Batch, server-authoritative coordination, bounded local-first work, and quota-first simulation.

The audit found several incomplete mappings and one important lifecycle ambiguity. These were corrected in the ERD before proceeding.

## 2. Findings and actions

| ID | Severity | Finding | Action |
|---|---|---|---|
| AUD-01 | High | Claim lifecycle after Pending/Completion was not explicit. An active claim could remain attached to a Ticket that was no longer being executed, blocking later work or revision. | ERD now states Submit Pending and Submit Completion close execution and release active claim. Resume/revision requires a new claim. |
| AUD-02 | High | Recommendation and batch authorization relied on Work Location scope, but no explicit user-to-location authorization entity existed in the ERD. | Added effective-dated `user_location_scopes`; team membership alone does not imply access to every site. |
| AUD-03 | High | A Ticket attached to a Batch could be executed by a user who was not a member of the Batch's assigned Team unless enforced in command logic. | Added explicit execution invariant: executor must be active member of assigned Team and pass Work Location scope and configured competency checks. |
| AUD-04 | Medium | Sync cursor referenced a server sequence without defining its source. A single global sequence row could create a write hotspot. | Retained as an open technical choice; next sync contract must compare entity-version/partitioned feeds against global sequencing and measure write cost before selection. |
| AUD-05 | Medium | Competency tables existed, but the exact matrix is unknown. Treating missing requirements as a universal pass/fail could block legitimate work or falsely authorize work. | ERD explicitly says no requirements are invented; skill filtering is enabled only for configured and approved requirements. |
| AUD-06 | Medium | The old architecture document still contains historical Group-centric assumptions. | Final Business Rules section is authoritative and supersedes older Group-based sections. Historical sections must not be used as the target schema. |

## 3. Consistency checks passed

- Ticket, claim, execution, and Batch membership are separate concepts.
- One Ticket can have at most one active claim, execution, and Batch membership.
- Batch is constrained to one Customer, one controlled Work Location, one Team, and one active PIC.
- Batch lifecycle does not control Ticket closure or cancellation.
- Pending and Awaiting Verification do not require the physical Batch to remain open.
- Verification rejection enters distinct REVISION state.
- Server remains authoritative for claim, assignment, execution, Batch lifecycle, verification, and cancellation.
- Offline client data is retained until acknowledgement; stale submissions become conflicts rather than overwriting newer state.
- Candidate indexes are not blanket-approved; each must pass local query-plan and Rows Read/Written measurement.
- No Customer/Site summary counters are introduced without measured net savings.
- Broad hosted stress/capacity testing remains blocked until full local simulation meets the quota target with reserve. A separate two-Ticket hosted integration smoke was later run with strict limits; it does not satisfy the capacity gate.

## 4. Remaining design risks (not blockers for the next document)

1. **Ticket work packet schema:** checklist, findings, parts, and evidence structures depend on actual Ticket types and SOPs.
2. **Reference allocation:** human-readable Ticket/Batch reference format and offline behavior remain open.
3. **Role/scope model:** actual identity provider and effective-dated permission model must be reconciled before DDL.
4. **Competency matrix:** required skills/certifications must be supplied or explicitly left unconfigured.
5. **Batch cancellation after departure:** command contract must require a recorded return/termination milestone or a documented safety exception.
6. **Command receipt retention:** expiry must exceed the supported offline retry window.
7. **Sync cursor strategy:** no global sequence hotspot may be introduced without benchmark evidence.
8. **Retention and archive policy:** legal/company retention period remains a policy input.

## 5. Audit conclusion

**No fundamental architectural contradiction was found that requires changing the Ticket-centric + Dynamic Mobilization design.** The three high-severity mapping gaps were corrected in the ERD. The remaining points are explicit policy/technical inputs and can be carried as guarded parameters into the state-transition and command-contract design.

The next stage is the normalized State-Transition Matrix and Command Contracts. DDL remains blocked until those contracts are reviewed, and hosted D1 remains blocked until local full-cycle simulation passes with reserve.
