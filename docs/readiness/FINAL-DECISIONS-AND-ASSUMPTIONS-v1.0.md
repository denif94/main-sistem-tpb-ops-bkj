# Final Business and Analyst Decisions v1.0 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-DEC-FINAL-001 |
| Version | 1.0 |
| Status | Consolidated decision baseline for pre-implementation |
| Effective date | 2026-12-24 |
| Authority | Direct owner decisions first; analyst decisions fill gaps only |
| Supersedes | OPEN-DECISIONS-AND-ASSUMPTIONS.md where this document explicitly resolves an item |

## 1. Decision authority

Labels:
- **OWNER** — explicitly decided by the user in prior project conversations; must not be changed by analyst.
- **ANALYST** — professional default selected to close an unspecified design gap; may be changed only by a later owner instruction.
- **TECHNICAL GATE** — cannot be marked passed by choosing a policy; requires reproducible implementation/test evidence.

An analyst decision is not represented as an earlier owner statement. This register closes design questions so preparation can progress; it does not waive technical proof or authorize frontend/core implementation.

## 2. Locked owner decisions

The full locked list remains in [OPEN-DECISIONS-AND-ASSUMPTIONS.md](OPEN-DECISIONS-AND-ASSUMPTIONS.md), including:
- PT Trisatria Persada Borneo (PT TPB); Rp0 mandatory recurring cost; KKH independent.
- Phase 1: Customer/Location/Device Master Data, Ticketing, Mobilization Batch and recurring/operational reporting.
- Target technology: Cloudflare Pages, Workers, D1 and R2 (owner-accepted target; deployment remains gated by Rp0 quota, atomicity, security and restore proof).
- Four roles: Technician, Supervisor, Manager, Superuser. Two Superusers have equal privileges; Primary/Backup is operational only.
- Operational Ticket requires Customer, controlled Work Location and free-text Vehicle ID. No Vehicle Master.
- Report Ticket requires Customer only; no Vehicle ID or Work Location; cannot join Mobilization Batch.
- Ticket is the independent work item. Mobilization Batch is one physical trip. Claim, execution and Batch membership are separate.
- Queue: Customer filter only; no search/status filter/user sorting; page size 10; REVISION first, oldest Ticket next, stable Ticket ID tie-break.
- Daily Pending at 00:00 WITA: IN_PROGRESS and claimed-but-unstarted QUEUED become PENDING and release claim/execution; AWAITING_VERIFICATION stays unchanged; Batch stays open and membership remains.
- Recurring Reports are generated automatically at 00:00 WITA; missed runs are not backfilled.
- Backup A: full command-receipt payload retained 30 days, permanent idempotency tombstone, daily automatic encrypted backup to Google Drive. Compaction remains disabled until a real backup is RESTORE_VERIFIED.
- 24-hour offline authorization lease; command batches <=10; unsynced payload/evidence retained until server acknowledgement.
- Selected Supervisor is verifier at Ticket creation; verifier directly reviews evidence; no automated photo scoring.
- Pending and Revision reason lists and repair outcome catalogue in PRD remain controlled values.
- Competency Matrix is removed from MVP.

## 3. Work stages and mobilization

**ANALYST DECISION — final six individual Ticket stages:**

| Order | Stage code | English label | Required intent |
|---:|---|---|---|
| 1 | PREPARE | Work Preparation | Confirm Ticket, Customer, Work Location, vehicle, assigned worker, tools/spares and required permit/readiness |
| 2 | ARRIVE_CHECK | Arrival & Pre-Work Inspection | Confirm arrival at the target vehicle, vehicle identity and safe work condition before intervention |
| 3 | BASELINE | Initial Condition & Device Identification | Capture before-condition, device identity and existing SN/IMEI/Unit ID/GSM as applicable |
| 4 | EXECUTE | Work Execution | Perform installation, PM, unplanned repair, dismantle, log download or report production |
| 5 | TEST | Functional Testing & Validation | Verify function/output, connection/configuration and selected repair result |
| 6 | HANDOVER | Final Documentation & Handover | Capture final state, complete structured fields, attach deliverable and submit for verification |

**ANALYST DECISION — two physical Batch activities:**
1. OUTBOUND_MOBILIZATION — departure from pickup/origin and arrival at work destination.
2. RETURN_MOBILIZATION — departure from work destination and arrival at pickup/return point.

The old mixed eight-stage list is mapped as follows: Waiting for Pickup is a pre-dispatch/queue condition, not a Ticket work stage; Pickup Arrived/Mobilization belongs to Batch outbound; Arrived at Vehicle Location maps to Ticket stage 2; Start Work is the transition into Ticket stage 4 after stages 1–3; Job Documentation is distributed across stages 3, 5 and 6; Finish Work maps to stage 6; Return Mobilization and Arrived at Pickup Point belong to Batch return. This is an analyst mapping, not a claim that the user previously approved these exact labels.

## 4. Evidence and attachments

**ANALYST DECISION:**
- Each of the six operational Ticket stages requires at least one readable JPEG photo; stage-specific subjects are defined in WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md.
- Report Ticket uses document/source evidence; a final report output file is mandatory before completion. It does not require six field photos.
- Batch requires one departure photo and one return-arrival photo. No GPS tracking or odometer is collected in MVP.
- JPEG only for field-photo evidence, maximum 960 x 960 pixels and 1 MB after compression. Unreadable serial/IMEI/GSM labels must be retaken; compression must not make identity unreadable.
- PDF is allowed for report deliverables, maximum 5 MB/file.
- Per Ticket: maximum 20 photos and 5 PDF documents. Additional evidence requires splitting/archiving by an authorized process, not silent omission.
- Camera capture is the default for field-stage evidence. Existing documents may be selected from device storage for Report deliverables. Evidence metadata records source (camera/file), uploader and server receipt time.
- No automatic image scoring or inferred GPS/location.
- Evidence and audit retention target: 5 years from Ticket closure/cancellation. Do not automatically delete until archive capacity and restore are verified. If provider quota is approached, defer uploads/new work safely and alert Superusers; never silently delete evidence or incur paid usage.

These limits are analyst defaults based on the earlier draft constraints and must be tested for image legibility and R2 quota before build.

## 5. Master Data decisions

### Customer
- Customer Name and Customer Code are required.
- Customer Code is unique and immutable once created/used in a transaction.
- Customer has one or more controlled Work Locations; Location Code is unique within that Customer.
- PIC1 Name and Phone are mandatory.
- PIC2 is optional; if supplied, both Name and Phone are mandatory.
- Active GPS Unit count and Active Dashcam Unit count are calculated from validated active device records, never manually entered.
- Do not show a combined GPS+Dashcam dismantle-history field in Customer Master. Dismantle history is a separate linked transaction history.

### Vehicle and device
- No Vehicle Master.
- Vehicle ID is required on Operational Tickets and device records, may repeat, and is not unique globally. Same Vehicle ID may exist under different Customers.
- Within one Customer + Vehicle ID, at most one active GPS and one active Dashcam may exist.
- License plate is optional and not an identity key.
- A device can be active under only one Customer at a time.
- Pending Validation records cannot be used for Maintenance or Dismantle until Superuser validates them.
- Dismantle is permitted only for Active devices; it creates a linked Dismantle transaction, changes device status to NONACTIVE and preserves identity/history.
- Maintenance and Dismantle are blocked for PENDING_VALIDATION and NONACTIVE devices.
- Device installation/reinstallation is represented by immutable installation periods; moving a device to another Customer requires Dismantle then a new installation transaction.
- GPS: SN, IMEI, Unit ID and GSM are mandatory and unique by same identity field type.
- Dashcam: IMEI mandatory and unique; SN and GSM optional.
- Identity uniqueness is checked within the same field type, not by comparing unlike values.
- Device Lastcheck = last maintenance date; if never maintained, use installation date.
- Active device has blank Dismantle Date; Nonactive device requires Dismantle Date.
- Dashcam types: JC371, JC400, AI DASH CAM, MINI AI DASH CAM, Other.
- Dashcam Offline requires Unit ID and GSM blank. Nonactive requires GSM blank.
- Dashcam memory card options: 64GB, 128GB, 256GB, 512GB, 1TB, Other. This capacity list is an analyst completion because the remaining owner list was not recoverable; confirm model compatibility during Master Data validation.

## 6. Role permissions — analyst closure

| Action | Technician | Supervisor | Manager | Superuser |
|---|---:|---:|---:|---:|
| Create Ticket | Yes | Yes | Yes | Yes |
| View within assigned scope | Yes | Yes | Yes | Global |
| Claim/execute Ticket | Yes | Yes | No | Yes |
| Dispatch to Technician | No | Yes | No | Yes |
| Verify/return Ticket | No | Selected Supervisor only | No | Emergency reassignment/override only |
| Create Batch | Yes | Yes | View only | Yes |
| Add/remove own eligible Ticket to Batch | PIC/authorized user | Yes | No | Yes |
| Reassign Batch PIC | No | Yes | No | Yes |
| Close Batch | Assigned PIC | Yes | No | Yes |
| Request Ticket cancellation | Yes | Yes | Yes | Yes |
| Execute Ticket cancellation | No | No | No | Yes, reason + audit |
| Official Customer/Location/Device Master edit | No | No | No | Yes |
| Manage users, roles, scopes, settings | No | No | No | Yes |
| View/export standard reports | Own/scope-limited view | Scope-limited | Scope-limited, export | Global |

Additional guards:
- The selected Supervisor must not verify their own Ticket or a Ticket they executed. If no independent Supervisor is available, Superuser must reassign verifier to another Supervisor; no self-approval.
- Manager is a monitoring/reporting role in MVP, not a field execution or verification role.
- Superuser cancellation is the only final cancellation command; all other roles may request with reason.
- Supervisor may release a claimed-but-unstarted Ticket within scope with reason. Releasing active execution owned by another user is Superuser-only, with reason/audit and conflict preservation.
- Superuser is not a routine substitute verifier. An emergency override must identify a different authorized Supervisor where possible and be separately audited.
- Two Superusers remain equal. No Technical Operator role and no shared accounts.

## 7. Account and device policy

**ANALYST DECISION:**
- Superuser creates an account and issues a random, single-use activation code via an approved private channel; expires after 24 hours.
- User sets their own password at first activation. No password derived from NIK, username or employee number. No plaintext password storage or logging.
- No email/WhatsApp automation in MVP; manual invitation delivery avoids an external recurring dependency.
- One active registered device per user. Device replacement requires online Superuser revocation and new registration.
- Offline lease is 24 hours. A revoked device cannot submit new server commands on reconnect. No remote wipe promise: encrypted local data remains inaccessible after key/lease expiry, and any unsynced payload is quarantined for controlled recovery rather than silently discarded.
- Shared-device account switching locks the prior account workspace; no cross-account local data visibility.
- Offline encryption key must be device-bound and protected by platform keystore where available. If the supported browser cannot provide an adequate key-protection path, offline mode is disabled on that device.

## 8. Report templates and period semantics

**ANALYST DECISION:**
- Daily report is generated at 00:00 WITA for the immediately completed previous WITA calendar day.
- Weekly report is generated Monday 00:00 WITA for the immediately completed Monday–Sunday week.
- Monthly report is generated on the first calendar day at 00:00 WITA for the immediately completed previous calendar month.
- At the 00:00 WITA boundary, the system runs one idempotent boundary orchestrator: first process daily Pending transitions; second generate due recurring Report Tickets for the immediately completed period. Report snapshot is taken after Pending transitions so unfinished work is represented as Pending at period close. Each active schedule creates one Report Ticket per Customer + schedule + completed period. Generation is idempotent.
- If the scheduled run is missed, it is not backfilled. Superuser may create a separate manual Report Ticket; the scheduler must not silently catch up.
- Standard templates include: Ticket counts by type/status; Customer and Work Location; Technician/processor; Pending and Revision reasons; repair outcomes/parts; Batch trip summary; completion/verification status. Each report carries period boundaries and generation timestamp in WITA.
- Generated Report Ticket owner is the schedule creator; verifier is the selected Supervisor. Schedule versions are append-only; edits apply to future periods only.

## 9. Backup, retention and recovery

**OWNER — Backup A:**
- Full command-receipt payload retained 30 days.
- Permanent idempotency tombstone retained indefinitely.
- Daily automatic encrypted backup to Google Drive.
- Compaction remains disabled until a backup is successfully restored in an isolated environment and marked RESTORE_VERIFIED.
- A database backup is incomplete without required configuration, audit, receipt/tombstone inventory, attachment metadata and evidence-object inventory.

**ANALYST:**
- Keep five-year operational evidence/audit retention as the planning target.
- Google Drive backup uses a company-controlled account/folder with least-privilege access and encryption before upload.
- Maintain daily backup status, hash manifest and periodic isolated restore drill.
- No automatic destructive retention until company archive capacity and restoration are proven.
- Measured RPO/RTO must be recorded during restore testing; do not invent a target before measurement.

## 10. Remaining technical gates (not decisions)

The following remain objective proof obligations, not questions to the owner:
1. D1 atomicity/concurrency and reference allocation.
2. Full-system daily Rows Read/Rows Written and R2/Workers quota simulation with 30% reserve.
3. R2 private upload, hash verification, retries, orphan cleanup and quota behavior.
4. Android camera, IndexedDB durability, account isolation, encryption/key lifecycle and offline revocation tests on physical devices.
5. Encrypted daily Google Drive backup, isolated full restore, hash reconciliation and measured RPO/RTO.
6. Live identity-provider proof under Rp0 without enabling billing.
7. Complete OpenAPI schema validation, contract tests and API authorization tests.
8. Source-data inventory, mapping, duplicate/exception report and migration dry run.
9. Final cross-document lint, legacy-term scan and traceability coverage.
10. CI pass on the exact final commit.

## 11. Build authorization

These decisions close specification questions. They do not authorize frontend/core implementation, production migration, production deployment, KKH integration or paid services. Build remains HOLD until every technical gate is proven and the owner explicitly authorizes implementation.





## 12. Additional owner Master Data constraints

The following exact rules are OWNER decisions recovered from prior project conversations:
- No Vehicle Master; Master Data includes GPS Master, Dashcam Master and Dismantle linked transaction history.
- Vehicle ID is required but may duplicate. Same Vehicle ID may repeat across Customers; within one Customer + Vehicle ID, at most one active GPS and one active Dashcam.
- License plate is optional and is not the primary identity.
- GPS SN, IMEI, Unit ID and GSM are required and unique by same field type.
- Dashcam IMEI is required/unique across active GPS and Dashcam IMEI records; SN and GSM are optional.
- Dismantle Master uses linked transaction history (accepted option B).
- Customer Code is unique and immutable after creation/use. Customer can have multiple locations; Location Code is unique per Customer.
- PIC1 and phone mandatory; PIC2 optional, but phone is mandatory if PIC2 is supplied.
- Device can be active under one Customer only. Pending Validation is unusable until Superuser validates. Dismantle only from Active and sets Nonactive.
- Maintenance/Dismantle only for Active; Pending Validation and Nonactive cannot be processed.
- Device identity uniqueness is checked by same field type across active GPS and Dashcam records. A dismantled identity may be reused after its active period ends; historical identity remains preserved.

## 13. Backup A compaction precision

Compaction is permitted only when all are true: (1) a daily encrypted Google Drive backup is less than 48 hours old; (2) the backup is marked RESTORE_VERIFIED from an isolated restore; and (3) the verified snapshot is newer than the receipt/detail being compacted. Until then, compaction and destructive deletion remain disabled.



## 14. Authentication provider status

Firebase Authentication Spark remains a candidate identity provider only; it is not configured or approved for production. Validate Email/Password or Google sign-in on Spark without enabling Cloud Billing, Blaze or Identity Platform. Application roles and authorization remain in D1. If the Spark candidate cannot satisfy security and Rp0 constraints, stop and propose an alternative for owner review; do not silently upgrade.

**End of Final Business and Analyst Decisions v1.0**



## 15. Ticket cancellation visibility and deletion

**OWNER DECISION:** A cancelled Ticket remains visible in the authorized Closed/History list with status CANCELLED. It is not physically deleted through the application UI or API. Permanent deletion is a direct database maintenance operation only, outside normal user workflows and subject to approved retention, backup and audit controls.




## 16. Report Ticket request and period fields — analyst decision

Report Ticket requires Customer as its only Customer/operational association; it does not require Vehicle ID or Work Location. The form additionally requires Report Category (Daily, Weekly, Monthly or Ad Hoc), Report Title, Period Start, Period End and selected Supervisor verifier. Requestor display name/contact is optional and defaults to the Ticket creator when omitted. For recurring generation, the requestor is the schedule owner; the creator/owner remains the schedule creator and verifier remains the selected Supervisor. Final PDF output is required before completion.

