# Acceptance Test Catalogue v1.0 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-AT-001 |
| Version | 1.0 |
| Status | Executable test specification; results pending |
| Rule | A test is PASS only with reproducible output, exact commit SHA and environment |

## 1. Master Data

| ID | Scenario | Expected result |
|---|---|---|
| AT-MD-001 | Create Customer without Customer Code | Rejected |
| AT-MD-002 | Duplicate Customer Code | Rejected |
| AT-MD-003 | Edit immutable Customer Code | Rejected except audited correction workflow |
| AT-MD-004 | Customer missing PIC1 Name or Phone | Rejected |
| AT-MD-005 | PIC2 Name supplied without Phone or vice versa | Rejected |
| AT-MD-006 | Duplicate Location Code within same Customer | Rejected |
| AT-MD-007 | Same Location Code under different Customers | Allowed |
| AT-MD-008 | Vehicle ID repeated across Customers | Allowed |
| AT-MD-009 | Two active GPS for same Customer+Vehicle ID | Second rejected |
| AT-MD-010 | Two active Dashcam for same Customer+Vehicle ID | Second rejected |
| AT-MD-011 | GPS missing SN/IMEI/Unit ID/GSM | Rejected |
| AT-MD-012 | Duplicate GPS identity in same identity field | Rejected |
| AT-MD-013 | Dashcam missing IMEI | Rejected |
| AT-MD-014 | Dashcam Offline with Unit ID or GSM | Rejected/cleared by controlled transition |
| AT-MD-015 | Pending Validation device used for Maintenance | Rejected |
| AT-MD-016 | Dismantle Nonactive device | Rejected |
| AT-MD-017 | Dismantle Active device | Linked transaction created; status Nonactive; period closed |
| AT-MD-018 | Reinstall dismantled device | New installation period; old history preserved |
| AT-MD-019 | Active device with Dismantle Date | Rejected |
| AT-MD-020 | Nonactive device without Dismantle Date | Rejected |

## 2. Ticket creation and queue

| ID | Scenario | Expected result |
|---|---|---|
| AT-TKT-001 | Operational Ticket missing Customer | Rejected |
| AT-TKT-002 | Operational Ticket missing Work Location | Rejected |
| AT-TKT-003 | Operational Ticket missing Vehicle ID | Rejected |
| AT-TKT-004 | Operational Ticket uses Work Location from another Customer | Rejected |
| AT-TKT-005 | Report Ticket with Customer only | Accepted |
| AT-TKT-006 | Report Ticket missing Customer | Rejected |
| AT-TKT-007 | Report Ticket without Vehicle ID/Work Location | Accepted |
| AT-TKT-008 | Report Ticket attached to Batch | Rejected |
| AT-TKT-009 | Queue shows only REVISION/QUEUED/PENDING | Exact states only |
| AT-TKT-010 | Queue sort | REVISION first, oldest created next, Ticket ID stable tie-break |
| AT-TKT-011 | Customer filter | Cannot expand effective location scope |
| AT-TKT-012 | Queue pagination | Fixed 10 rows; stable keyset cursor |

## 3. Claim and execution concurrency

| ID | Scenario | Expected result |
|---|---|---|
| AT-LIFE-001 | Two users claim same Ticket simultaneously | Exactly one active claim |
| AT-LIFE-002 | Claim command retried with same ID/payload | Original result returned; no duplicate |
| AT-LIFE-003 | Same command ID with changed payload | Rejected |
| AT-LIFE-004 | User other than claim owner starts work | Rejected |
| AT-LIFE-005 | Team member executes another user's claim | Rejected |
| AT-LIFE-006 | Submit Pending races Submit Completion | Exactly one valid canonical transition |
| AT-LIFE-007 | Pending/Revision resume without new Claim | Rejected |
| AT-LIFE-008 | Superuser force releases active execution | Reason/audit; local payload conflict preserved |

## 4. WITA boundary and reports

| ID | Scenario | Expected result |
|---|---|---|
| AT-TIME-001 | IN_PROGRESS crosses 00:00 WITA | PENDING; execution and claim released |
| AT-TIME-002 | QUEUED with active claim crosses 00:00 WITA | PENDING; claim released |
| AT-TIME-003 | Unclaimed QUEUED crosses boundary | Unchanged |
| AT-TIME-004 | AWAITING_VERIFICATION crosses boundary | Unchanged |
| AT-TIME-005 | CLOSED/CANCELLED crosses boundary | Unchanged |
| AT-TIME-006 | Scheduler invoked twice | One event/receipt; idempotent |
| AT-RPT-001 | Daily run at 00:00 | Ticket for previous WITA calendar day |
| AT-RPT-002 | Weekly run Monday 00:00 | Ticket for previous Monday-Sunday |
| AT-RPT-003 | Monthly run first day 00:00 | Ticket for previous month |
| AT-RPT-004 | Missed schedule | No automatic catch-up/backfill |
| AT-RPT-005 | Same schedule-period retried | Same generated Ticket/receipt |
| AT-RPT-006 | Schedule edited after Ticket generation | Existing generated Ticket snapshot unchanged |

## 5. Stage/evidence and Batch

| ID | Scenario | Expected result |
|---|---|---|
| AT-EVD-001 | Skip one of six Operational Ticket stages | Rejected |
| AT-EVD-002 | Complete stage without required photo | Rejected |
| AT-EVD-003 | Unreadable SN/IMEI/GSM image | Retake required; no auto-scoring |
| AT-EVD-004 | Replace Module | Old/new SN/IMEI and photos retained |
| AT-EVD-005 | Change GSM | Old/new GSM and photos retained |
| AT-EVD-006 | Report completion without final PDF/output | Rejected |
| AT-EVD-007 | Correct evidence | New version appended; original retained |
| AT-EVD-008 | Upload hash mismatch | Not VERIFIED; local Blob preserved |
| AT-EVD-009 | Quota exhausted | Upload deferred; local evidence preserved |
| AT-BAT-001 | Batch has different Customer or Work Location Ticket | Add rejected |
| AT-BAT-002 | Add Ticket after RETURNING | Rejected |
| AT-BAT-003 | Claim Ticket without Batch membership | Allowed |
| AT-BAT-004 | Batch outbound activity | One photo and server timestamp |
| AT-BAT-005 | Batch return activity | One photo and server timestamp |
| AT-BAT-006 | Batch attempts GPS/odometer capture | No such field/control in MVP |
| AT-BAT-007 | Close Batch with active execution | Rejected |
| AT-BAT-008 | Close Batch with claimed-unstarted Ticket | Requires explicit disposition |
| AT-BAT-009 | Batch closes with Pending member | Allowed if no active execution and claims disposed |
| AT-BAT-010 | Batch close/cancel | Ticket status unchanged |

## 6. Authorization and security

| ID | Scenario | Expected result |
|---|---|---|
| AT-SEC-001 | Manager attempts Claim | Forbidden |
| AT-SEC-002 | Manager attempts Execute | Forbidden |
| AT-SEC-003 | Manager attempts Verify | Forbidden |
| AT-SEC-004 | Technician attempts Verify | Forbidden |
| AT-SEC-005 | Selected Supervisor verifies own Ticket | Forbidden |
| AT-SEC-006 | Non-Superuser attempts final cancellation | Forbidden |
| AT-SEC-007 | Non-Superuser requests cancellation with reason | Request recorded; status unchanged |
| AT-SEC-008 | Superuser cancels without reason | Rejected |
| AT-SEC-009 | Cross-location direct API access | Forbidden |
| AT-SEC-010 | Revoked device syncs | Rejected |
| AT-SEC-011 | Activation code reused or expired | Rejected |
| AT-SEC-012 | Second active device registered for same user | Rejected until prior device revoked |

## 7. Backup, quota and migration

| ID | Scenario | Expected result |
|---|---|---|
| AT-BKP-001 | Full receipt payload after 30 days | Payload eligible for expiry; tombstone remains |
| AT-BKP-002 | Daily backup uploaded but not restored | No compaction permitted |
| AT-BKP-003 | Isolated restore and checksum mismatch | RESTORE_VERIFIED denied |
| AT-BKP-004 | Evidence object missing from restore | Restore fails |
| AT-COST-001 | D1/R2/Workers quota pressure | Safe degradation; no paid billing or data deletion |
| AT-MIG-001 | Duplicate/ambiguous source identity | Quarantine; no auto-merge |
| AT-MIG-002 | Active device count imported as scalar | Ignore/recalculate from validated records |
| AT-MIG-003 | Legacy Ticket history lacks mapping | Exclude from initial migration and report exception |

**End of Acceptance Test Catalogue v1.0**



## Report Ticket form validation

| ID | Scenario | Expected result |
|---|---|---|
| AT-RPT-007 | Report Ticket missing Report Category | Rejected |
| AT-RPT-008 | Report Ticket missing Report Title or Period Start/End | Rejected |
| AT-RPT-009 | Report Ticket missing selected Supervisor verifier | Rejected |
| AT-RPT-010 | Requestor name/contact omitted | Accepted; defaults to creator/schedule owner |
| AT-RPT-011 | Requestor and verifier are same person | Rejected if it violates verifier independence |

