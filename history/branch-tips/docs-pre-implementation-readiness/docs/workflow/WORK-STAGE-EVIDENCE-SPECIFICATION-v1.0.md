# Work Stage and Evidence Specification v1.0 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-WF-EVIDENCE-002 |
| Version | 1.0 |
| Status | Analyst-defined final stage/evidence baseline |
| Authority | Final Business and Analyst Decisions v1.0 |
| Build authorization | Not granted |

## 1. Model separation

A Ticket has six individual work stages. A Mobilization Batch has two physical trip activities. Mobilization must never be represented as a Ticket work stage or duplicated as six separate trip records for every Ticket.

The legacy eight-stage mixed list is superseded. The mapping is documented in the Final Decisions register. The six stage names below are analyst decisions because exact labels were not recoverable as explicit owner-approved text.

## 2. Six individual Ticket stages

| Seq | Code | English UI label | Operational requirement | Minimum evidence |
|---:|---|---|---|---|
| 1 | PREPARE | Work Preparation | Confirm Ticket type, Customer, Work Location, Vehicle ID, assigned worker, tools/spares and permit/readiness | One context photo or approved work-document photo |
| 2 | ARRIVE_CHECK | Arrival & Pre-Work Inspection | Confirm target vehicle and safe work condition before intervention | One photo showing vehicle/cabin context and identifiable work target |
| 3 | BASELINE | Initial Condition & Device Identification | Capture before condition and existing device identity | One or more readable photos of device label and relevant SN/IMEI/Unit ID/GSM |
| 4 | EXECUTE | Work Execution | Perform installation, PM, unplanned repair, dismantle, log download or report production | One or more photos of actual work/action; old/new component evidence when replaced |
| 5 | TEST | Functional Testing & Validation | Validate configuration, connection, output and selected repair result | One photo/screenshot of test outcome where available plus structured result |
| 6 | HANDOVER | Final Documentation & Handover | Record final state, structured data, customer handover and submit for verification | Final-condition photo and customer acknowledgement evidence where available |

All six stages must be completed in order for Operational Tickets. Stage completion requires a structured outcome plus required evidence; free-text is not the default. A stage cannot be skipped by ordinary users. A correction creates a new version/event and preserves original evidence.

### 2.1 Type-specific evidence matrix

| Ticket type | Stage 1 | Stage 2 | Stage 3 | Stage 4 | Stage 5 | Stage 6 |
|---|---|---|---|---|---|---|
| Installation | Preparation/context | Vehicle and cabin context | Device label, SN/IMEI/Unit ID/GSM before installation where applicable | Mounting, wiring/power, installed position | GPS/dashcam function, configuration and connection | Final installed condition and handover |
| Maintenance (PM) | PM scope/tools | Vehicle/device context | Before condition and device identity | Checklist-based maintenance actions and any selected repair/parts | Functional test and checklist result | Final condition, maintenance date and handover |
| Maintenance (Unplanned) | Fault report/tools/spares | Vehicle and fault context | Fault/diagnostic and device identity | Selected repair outcome and parts; old/new identity photos for replacement | Functional test proving repair outcome | Final condition, repair summary and handover |
| Dismantle | Dismantle authorization | Vehicle/device context | Active device identity and before condition | Safe removal; device/part identity | Confirm device removed and system state | Removed device, vehicle after-condition and linked Dismantle transaction |
| Download Log Data | Request/period/tools | Vehicle/device context | Device identity and requested log period | Download action | Validate file/output completeness | Attach output file/reference and handover |
| Report Ticket | Request scope and period | Source records/data collection | Source inventory and analysis basis | Draft/compile report | Internal quality check and reconciliation | Final PDF/output and handover |

Report Tickets use the same six-stage progression as a work-control framework, but stages 1–6 require document/source evidence rather than six field photos. At least one final output file is mandatory at stage 6. Report Ticket has no Vehicle ID/Work Location requirement and cannot join Batch.

### 2.2 Structured outcomes and no-free-typing rule

For standard operational progress, use controlled checklists and selections. Free-text is limited to:
- Other (with mandatory explanation);
- exception description when a controlled reason cannot describe the condition;
- handover note where needed.

Repair outcome choices:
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

When Replace Part is selected, capture part type, quantity and before/after evidence. When module is replaced, record old/new SN and IMEI as applicable. When GSM is changed, record old/new GSM. The old and new identity photos are mandatory for the changed identity. Do not compare unlike identity fields for uniqueness.

## 3. Two physical Mobilization Batch activities

| Seq | Code | Activity | Required event |
|---:|---|---|---|
| 1 | OUTBOUND_MOBILIZATION | Outbound Mobilization | PIC starts trip; record departure and destination arrival; attach one departure/context photo |
| 2 | RETURN_MOBILIZATION | Return Mobilization | PIC starts return; record return arrival at pickup/return point; attach one return-arrival photo; then close Batch |

Batch trip evidence is limited to the two photos and server timestamps in MVP. Do not collect GPS tracking, odometer readings or employee location trails. Batch is one Customer + exact Work Location. Batch close does not close or cancel member Tickets.

## 4. Photo and document constraints

- Field photos: JPEG, maximum 960 x 960 pixels and 1 MB after compression.
- Report output: PDF, maximum 5 MB per file.
- Maximum per Ticket: 20 photos and 5 PDF documents.
- Camera is default for field-stage photos; existing documents may be selected for Report deliverables.
- Capture source, uploader, client capture time and server receipt time are retained.
- Unreadable labels/serials must be retaken; system must not auto-score image quality.
- Do not infer GPS/location from EXIF. Remove EXIF GPS metadata on upload; retain only the evidence metadata needed for audit.
- Local photo/document bytes are retained until server integrity verification and acknowledgement.
- Corrections append new evidence and preserve the original.
- Quota exhaustion defers upload and preserves local evidence; it never silently deletes data or triggers paid billing.

## 5. Attachment state machine

LOCAL_PENDING → UPLOAD_AUTHORIZED → UPLOADED → VERIFIED.

Failure paths:
- UPLOAD_REJECTED: preserve local Blob and reason; user may correct/retry.
- INTEGRITY_FAILED: quarantine object; do not mark VERIFIED.
- SERVER_ACK_UNKNOWN: retry same immutable attachment ID; do not create duplicate evidence.
- ORPHAN_OBJECT: reconciliation job checks D1 metadata and R2 object hash; delete only after verified orphan policy and audit.

R2 and D1 are not one atomic transaction. Use immutable attachment IDs, opaque object keys, SHA-256 hash, bounded upload authorization and retry-safe confirmation.

## 6. Verification

- Verifier directly opens and reviews the evidence.
- No AI/photo scoring or automated approval.
- Completion is rejected if any required stage/evidence is missing or unreadable.
- Approval closes Ticket; return to Revision requires one controlled reason.
- Technician cannot verify. Selected Supervisor must be independent from creator and execution owner. Superuser may reassign verifier to another Supervisor; no self-verification.

## 7. Acceptance tests

- All six stages are ordered and required for Operational Tickets.
- All six stage evidence requirements are enforced.
- Each work type uses only its applicable evidence categories.
- Report Ticket can complete without Vehicle ID/Work Location and requires final PDF/output.
- Batch outbound and return evidence is separate from Ticket evidence.
- SN/IMEI/Unit ID/GSM old/new identity photos required when applicable.
- Unreadable identity image must be retaken.
- Retry is idempotent; local Blob persists until server ACK.
- Hash mismatch cannot be marked VERIFIED.
- Quota exhaustion preserves local evidence.
- Corrections preserve prior evidence.
- Verifier sees original and replacement evidence; no automated scoring.
- Batch cannot be closed with an active Ticket execution or an undispositioned claimed-but-unstarted Ticket.

**End of Work Stage and Evidence Specification v1.0**
