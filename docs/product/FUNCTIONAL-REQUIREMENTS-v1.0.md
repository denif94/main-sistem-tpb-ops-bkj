# Functional Requirements Catalogue v1.0 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-FR-001 |
| Version | 1.0 |
| Status | Specification baseline |
| Authority | PRD v2.0 + Final Decisions v1.0 |

## 1. Accounts and authorization

| ID | Requirement | Priority |
|---|---|---|
| FR-AUTH-001 | System shall support exactly Technician, Supervisor, Manager and Superuser roles. | Must |
| FR-AUTH-002 | System shall enforce role capability, effective Work Location scope, entity relationship, state and online/offline policy server-side. | Must |
| FR-AUTH-003 | All four roles may create Tickets online and view data within assigned scope. | Must |
| FR-AUTH-004 | Manager is monitoring/reporting only and cannot Claim, Execute or Verify Tickets. | Must |
| FR-AUTH-005 | Technician, Supervisor and Superuser may Claim/Execute; Supervisor may dispatch to a named Technician. | Must |
| FR-AUTH-006 | Only the selected independent Supervisor may verify/return a Ticket; self-verification is prohibited. | Must |
| FR-AUTH-007 | Only Superuser may execute Ticket cancellation; other roles may submit cancellation requests with reason. | Must |
| FR-AUTH-008 | Superuser shall manage official Master Data, users, roles, scopes and system settings. | Must |
| FR-AUTH-009 | Account activation shall use a random one-time code, expire after 24 hours and require user-created password. | Must |
| FR-AUTH-010 | One active registered device per user; replacement requires online Superuser revocation. | Must |

## 2. Master Data

| ID | Requirement | Priority |
|---|---|---|
| FR-MD-001 | System shall maintain Customer Name, immutable unique Customer Code and one or more controlled Customer Locations. | Must |
| FR-MD-002 | Customer PIC1 Name/Phone are mandatory; PIC2 is optional but both fields are required if PIC2 is supplied. | Must |
| FR-MD-003 | Active GPS and Active Dashcam counts shall be derived from validated ACTIVE device records. | Must |
| FR-MD-004 | System shall not create or require a Vehicle Master. | Must |
| FR-MD-005 | Vehicle ID is required for Operational Tickets and device records, may repeat across Customers, and is not a global unique key. | Must |
| FR-MD-006 | For one Customer + Vehicle ID, at most one ACTIVE GPS and one ACTIVE Dashcam may exist. | Must |
| FR-MD-007 | GPS SN, IMEI, Unit ID and GSM are required and unique within their own identity field type. | Must |
| FR-MD-008 | Dashcam IMEI is required/unique; SN and GSM are optional subject to connection/status constraints. | Must |
| FR-MD-009 | PENDING_VALIDATION devices cannot be used for Maintenance or Dismantle. | Must |
| FR-MD-010 | Maintenance and Dismantle are allowed only for ACTIVE devices. | Must |
| FR-MD-011 | Dismantle shall create linked transaction history, set device NONACTIVE and preserve identity/install history. | Must |
| FR-MD-012 | Reinstallation shall create a new immutable installation period; transfer to another Customer requires Dismantle then new installation. | Must |
| FR-MD-013 | Lastcheck shall be last maintenance date or installation date if never maintained. | Must |
| FR-MD-014 | ACTIVE device has blank Dismantle Date; NONACTIVE requires Dismantle Date. | Must |
| FR-MD-015 | Dashcam OFFLINE requires Unit ID and GSM blank; NONACTIVE requires GSM blank. | Must |

## 3. Ticket creation and queue

| ID | Requirement | Priority |
|---|---|---|
| FR-TKT-001 | System shall support Installation, Maintenance (PM), Maintenance (Unplanned), Dismantle, Download Log Data and Report Ticket types. | Must |
| FR-TKT-002 | Operational Ticket requires Customer, controlled Work Location and free-text Vehicle ID. | Must |
| FR-TKT-003 | Report Ticket requires Customer only; Vehicle ID and Work Location are not required. | Must |
| FR-TKT-004 | Official Ticket reference shall be allocated online as TPB-TKT-YYYY-NNNNNN. | Must |
| FR-TKT-005 | Queue shall show REVISION, QUEUED and PENDING only. | Must |
| FR-TKT-006 | Queue shall have optional Customer filter only, no search/status filter/user sort, 10 rows/page and keyset cursor. | Must |
| FR-TKT-007 | Queue order shall be REVISION first, then oldest created time, then stable Ticket ID. | Must |
| FR-TKT-008 | Backend shall enforce effective Work Location scope; Report Ticket visibility uses matching Customer scope. | Must |

## 4. Claim, execution and Ticket lifecycle

| ID | Requirement | Priority |
|---|---|---|
| FR-LIFE-001 | Claim shall be online-only, atomic and separate from Ticket status and Batch membership. | Must |
| FR-LIFE-002 | Maximum one active claim and one active execution per Ticket. | Must |
| FR-LIFE-003 | Start requires the active claim owner; Team membership alone grants no execution authority. | Must |
| FR-LIFE-004 | Pending/Completion submission ends execution and releases claim atomically. | Must |
| FR-LIFE-005 | Resume from PENDING/REVISION requires new authorized Claim and Start. | Must |
| FR-LIFE-006 | Daily WITA boundary transitions IN_PROGRESS and claimed-unstarted QUEUED to PENDING; AWAITING_VERIFICATION remains unchanged. | Must |
| FR-LIFE-007 | Daily Pending job shall be idempotent and append SYSTEM event/receipt exactly once. | Must |
| FR-LIFE-008 | Ticket verification approval closes Ticket; return sets REVISION with controlled reason. | Must |
| FR-LIFE-009 | Ticket cancellation shall be online Superuser-only, reasoned and audited. | Must |
| FR-LIFE-010 | Official Ticket status shall never be changed by unrestricted client-side patch. | Must |

## 5. Work stages and evidence

| ID | Requirement | Priority |
|---|---|---|
| FR-EVD-001 | Operational Ticket shall use six ordered stages defined in Work Stage/Evidence v1.0. | Must |
| FR-EVD-002 | Each operational stage shall require its applicable photo evidence and structured outcome. | Must |
| FR-EVD-003 | Report Ticket shall use source/document evidence and require final output before completion. | Must |
| FR-EVD-004 | Replacement of Module/GSM shall preserve old/new identity values and required photos. | Must |
| FR-EVD-005 | Verifier shall review evidence directly; no automated photo scoring/approval. | Must |
| FR-EVD-006 | Attachments shall be JPEG <=1 MB/960x960 and PDF <=5 MB; per Ticket <=20 photos and <=5 PDFs. | Must |
| FR-EVD-007 | Client shall preserve local evidence until server hash verification and acknowledgement. | Must |
| FR-EVD-008 | Corrections shall append evidence and preserve original versions. | Must |

## 6. Mobilization Batch

| ID | Requirement | Priority |
|---|---|---|
| FR-BAT-001 | Batch shall represent one physical trip for one Customer and exact Work Location. | Must |
| FR-BAT-002 | Batch shall have one PIC, default creator; Supervisor/Superuser may reassign with audit. | Must |
| FR-BAT-003 | Claim and Batch membership shall remain separate; membership is optional and user-selected. | Must |
| FR-BAT-004 | Eligible same-Customer/same-Work-Location queued Tickets may be suggested; no auto-claim. | Must |
| FR-BAT-005 | Add Ticket only while Batch OPEN/IN_PROGRESS; no add after RETURNING. | Must |
| FR-BAT-006 | Batch shall have outbound and return mobilization activities with one photo each. | Must |
| FR-BAT-007 | Batch shall not collect GPS tracking or odometer in MVP. | Must |
| FR-BAT-008 | Batch close/cancel shall not mutate Ticket status; claimed-unstarted work must be dispositioned. | Must |

## 7. Reports and backup

| ID | Requirement | Priority |
|---|---|---|
| FR-RPT-001 | Daily Report Ticket generation shall run 00:00 WITA for previous calendar day. | Must |
| FR-RPT-002 | Weekly generation shall run Monday 00:00 WITA for previous Monday-Sunday week. | Must |
| FR-RPT-003 | Monthly generation shall run first day 00:00 WITA for previous month. | Must |
| FR-RPT-004 | Missed recurring runs shall not be backfilled; generation is idempotent by schedule/Customer/period. | Must |
| FR-RPT-005 | Reports shall include Ticket counts by type/status, Customer/Location, processor, Pending/Revision reasons, repair/parts, Batch and verification. | Must |
| FR-BKP-001 | Full command receipt payload shall be retained 30 days and idempotency tombstone indefinitely. | Must |
| FR-BKP-002 | System shall create daily encrypted Google Drive backup. | Must |
| FR-BKP-003 | Compaction/destructive retention shall remain disabled until isolated restore is RESTORE_VERIFIED. | Must |

## 8. Offline and cost

| ID | Requirement | Priority |
|---|---|---|
| FR-OFF-001 | Offline use is limited to previously authorized Ticket progress/evidence. | Must |
| FR-OFF-002 | Offline authorization lease is 24 hours. | Must |
| FR-OFF-003 | Claim/create/release/Batch control/verification/cancellation/settings/official Master Data are online-only. | Must |
| FR-OFF-004 | Sync commands are <=10, idempotent and expected-version checked; conflicts preserve local payload. | Must |
| FR-COST-001 | Mandatory recurring service cost is Rp0; no paid fallback or automatic billing. | Must |
| FR-COST-002 | System shall degrade safely before quota exhaustion and never delete evidence to recover quota. | Must |

**End of Functional Requirements Catalogue v1.0**



## Cancellation retention requirements

| ID | Requirement | Priority |
|---|---|---|
| FR-TKT-009 | CANCELLED Tickets remain visible in authorized Closed/History views and are not represented as successful completion. | Must |
| FR-TKT-010 | Application UI/API shall not expose hard deletion of Tickets; permanent deletion is database maintenance only under retention/backup/audit controls. | Must |




## Report Ticket form requirements

| ID | Requirement | Priority |
|---|---|---|
| FR-RPT-006 | Report Ticket shall require Customer, Report Category, Report Title, Period Start, Period End and selected Supervisor verifier. | Must |
| FR-RPT-007 | Report Ticket requestor name/contact is optional and defaults to creator; requestor and verifier are separate identities. | Must |
| FR-RPT-008 | Report Ticket shall not require Vehicle ID or Work Location and shall not join a Mobilization Batch. | Must |
| FR-RPT-009 | Final PDF output is required before Report Ticket completion. | Must |

