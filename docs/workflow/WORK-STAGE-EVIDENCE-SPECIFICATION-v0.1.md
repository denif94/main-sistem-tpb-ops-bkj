> **HISTORICAL / NON-CANONICAL — DO NOT IMPLEMENT FROM THIS FILE.** Retained for audit trail and historical context only. Active authority: `AI-START-HERE.md`, `docs/readiness/INDEX.md`, `docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md`, and canonical files listed in `docs/readiness/REPOSITORY-DOCUMENT-REGISTER-v1.0.md`. If this file conflicts with those sources, this file is superseded.

**SUPERSEDED — NOT CURRENT IMPLEMENTATION AUTHORITY.** Exact Ticket stage names and evidence rules are defined in [WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md](WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md). The six Ticket stages and two Batch activities in v1.0 are analyst decisions made to close the prior gap.

# Work Stage and Evidence Specification v0.1 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-WF-EVIDENCE-001 |
| Version | 0.1 |
| Status | SUPERSEDED; use WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md |
| Depends on | PRD v2.0; State Machine v2.0; Decision Register |
| Build authorization | Not granted |

## 1. Authority and supersession

The old Stage Dictionary v1.0 contains four Group-level activities in an older eight-stage model and depends on Ticket Group/Group Claim. It is not valid as an implementation contract after the later six-Ticket-stage plus two-Batch-activity decision. This document preserves the current confirmed evidence principles and explicitly identifies what is not yet decided.

## 2. Locked evidence principles

1. Required work-progress stages use photo evidence.
2. Verifier reviews the evidence directly.
3. No automatic photo scoring or AI photo approval.
4. Evidence is linked to the relevant Ticket and stage/work item.
5. Evidence and stage events are append-only; corrections add a new version/superseding record rather than overwriting the original.
6. Local evidence is not deleted until server acknowledgement and integrity confirmation.
7. Offline evidence is allowed only for previously authorized Ticket work.
8. A Superuser exception, if permitted by the final approved policy, requires mandatory reason and audit; exact exception scope still needs approval.
9. Batch is a physical trip; Ticket work stages must not be stored as Group-level stages.
10. Batch trip evidence is separate from Ticket work evidence.

## 3. Stage model — not yet frozen

The current Ticket-centric architecture must not inherit Group-level stages from the historical eight-stage dictionary. The current approved structure is **six individual Ticket work stages plus two physical Mobilization Batch activities**. The older eight-stage mixed Group/Ticket model is superseded. Exact names, order, per-type applicability and evidence requirements still require owner review.

Required stage definition fields:

| Field | Description |
|---|---|
| stage_code | Stable code; never based on display label |
| stage_name_en | English UI label |
| sequence | Ordered progression |
| applicable_ticket_types | Operational and/or Report types |
| entry_condition | Required prior state/command |
| required_fields | Structured values needed |
| required_photo_categories | Photo evidence categories |
| min_photo_count | Owner-approved count |
| actor_guard | Current claim/execution owner or other approved actor |
| offline_allowed | True only for previously authorized work |
| completion_effect | Stage event only or Ticket state command |
| correction_policy | How to append corrected evidence |
| acceptance_test_ids | Traceable test identifiers |

A stage event does not itself close a Ticket. Ticket state transitions remain governed by the Ticket state machine.

## 4. Work-type evidence catalogue — initial inventory

This is a checklist of evidence subjects already present in the business workflow; it is not yet the final mandatory photo matrix.

| Ticket Type | Evidence subjects to define |
|---|---|
| Installation | Vehicle context; device identity; installation position; power/wiring; final installed condition; required old/new identity evidence if replacement |
| Maintenance (PM) | Vehicle/device context; maintenance checklist; inspection/final condition; any repair action and parts |
| Maintenance (Unplanned) | Fault/damage context; device identity; selected repair outcome; parts replaced or explicit no-replacement; final condition |
| Dismantle | Vehicle/device identity before removal; removed device/condition; dismantle confirmation; identity and date evidence |
| Download Log Data | Vehicle/device identity; download context; data file/output reference; successful completion evidence |
| Report | Request/scope evidence where relevant; work notes/source references; final report output file or permitted reference |

### 4.1 Repair outcome data

Controlled repair outcomes:
- Re-Setting Module
- Re-Wiring Power
- Re-Position Module
- Re-Install Module
- Refresh GSM
- Replace Part (Module)
- Replace Part (GSM)
- Replace Part (Power Cable)
- Replace Part (Antenna)
- Replace Part (Fuse)
- Replace Part (Bracket)
- Replace Part (SDCard)

For replacement work, the system must be able to preserve old/new identifiers as applicable:
- SN / IMEI old and new;
- GSM old and new;
- Unit ID old and new where relevant;
- part category and quantity where approved;
- supporting photos.

The exact mandatory fields depend on the selected repair outcome and must be frozen in a decision table before DDL/API implementation.

## 5. Report Ticket evidence

A Report Ticket requires Customer only and has no required Vehicle ID or Work Location. It cannot be attached to Mobilization Batch.

Before completion submission:
- a final output file or approved reference must exist;
- report title and period/scope must be recorded;
- source/reference notes are retained where applicable;
- evidence metadata and final output integrity are verified.

Allowed output file formats, maximum size, and external link rules remain unresolved.

## 6. Attachment lifecycle

Proposed lifecycle:
1. Client captures/selects file and creates a local immutable attachment ID.
2. Client stores the Blob and metadata in account-partitioned local storage.
3. Client submits upload intent while online.
4. Server validates actor, entity relationship, file policy, size and media type.
5. Server creates opaque object key and short-lived scoped upload authorization.
6. Client uploads bytes.
7. Server verifies object metadata and recalculates content hash.
8. Server marks attachment VERIFIED only after integrity succeeds.
9. Server acknowledges canonical metadata; client may then clear local Blob according to retention policy.
10. Failed/rejected uploads remain recoverable and are retried or reviewed; no silent local deletion.

R2/D1 are not one atomic transaction. Retry, orphan reconciliation, integrity checks and retention must be specified.

## 7. Image handling and privacy

The old 960×960 and 1 MB image limit is not automatically carried forward. The final policy must balance readability of IMEI/SN/GSM/labels against free-tier storage and upload reliability.

Before implementation, decide:
- maximum original bytes;
- accepted media types;
- whether original photo is retained alongside a compressed derivative;
- resize/compression quality;
- EXIF/GPS metadata retention or removal;
- minimum legibility rules for serial/IMEI images;
- per-stage maximum file count;
- malware/content scanning approach feasible at Rp0;
- evidence retention and archive period.

Do not strip metadata or compress away required identity details without testing and owner approval.

## 8. Batch trip evidence

Batch start/return/close evidence is separate from Ticket work evidence. Whether Batch requires start/end photos, odometer, GPS, vehicle identity, origin/return confirmation or no additional evidence remains OPEN-003. Do not collect precise location or odometer data without explicit owner approval.

## 9. Acceptance tests required

- Stage cannot be completed before its prerequisites.
- Required photos cannot be omitted.
- Evidence belongs to the correct Ticket and stage.
- Duplicate command retry does not duplicate evidence/event.
- Rejected or corrupt upload does not delete local Blob.
- Server verifies content hash before acknowledgement.
- Corrected evidence retains original history.
- Offline capture survives reload/crash and account switch.
- Sync conflict preserves local evidence.
- Report Ticket can complete without Vehicle ID or Work Location but requires final output.
- Batch trip evidence never masquerades as Ticket evidence.
- Verifier sees actual evidence and decides directly; no AI/photo scoring.
- Quota exhaustion defers upload without losing local evidence.

**End of Work Stage and Evidence Specification v0.1**
