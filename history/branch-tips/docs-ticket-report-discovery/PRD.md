# Product Requirements Document (PRD)
# PT TPB Operational Management System

| Metadata | Value |
|---|---|
| Document ID | PTTPB-PRD-001 |
| Version | 1.1 |
| Status | Discovery Closed — PRD Baseline |
| Company | PT Trisatria Persada Borneo (PT TPB) |
| Scope | Phase 1: Master Data; Ticketing & Monitoring |
| UI language | English |
| User manual language | Indonesian |
| Timezone | Asia/Makassar (WITA) |
| Date format | 21 Dec 2026 |
| Time format | 19:30 |
| Number format | 1.250,50 |
| Currency | IDR / Rp |

> This PRD consolidates the product decisions recorded during Discovery. Items explicitly decided by the owner are treated as constraints. Analyst decisions and assumptions are identified separately and must not be misrepresented as explicit owner approvals. This document defines product requirements; it does not approve a final technology stack.

---

## 1. Problem Statement

PT TPB manages GPS and dashcam procurement, installation, maintenance, dismantling, and related customer services across multiple customer locations, including mining and other industrial operating environments. Work requests arrive through customer work orders, device-monitoring systems, WhatsApp, email, and verbal communication.

Operational information is currently distributed across communication channels and separate records. This creates risks in:
- tracking each work item and its responsible Processor;
- coordinating multiple Tickets under one customer request;
- maintaining evidence for each work stage;
- monitoring Pending, Revision, and verification work;
- preserving device identity and installation/dismantle history;
- controlling Customer, Location, and device Master Data;
- supporting field work when network access is unavailable;
- maintaining traceable changes, accountability, and reliable reporting.

The system will establish a controlled operational record for Master Data and Ticketing while keeping the existing KKH application operational and independent during Phase 1.

## 2. Product Objectives

1. Establish validated Customer, Location, GPS, and Dashcam Master Data.
2. Track every vehicle/work item through an individual Ticket.
3. Group related Tickets under one Ticket Group without treating the Group as the customer's official Work Order.
4. Enforce clear Processor ownership, PIC verification, and controlled status transitions.
5. Require structured work documentation and photo evidence.
6. Support offline progress for previously claimed work with safe synchronization.
7. Preserve history, auditability, and data integrity.
8. Provide standard operational reports.
9. Keep the implementation at mandatory Rp0 recurring service cost, maintainable, and suitable for future module expansion.

## 3. Scope

### 3.1 Phase 1 — In Scope

**A. Master Data**
- Customer Master and Customer Code history.
- Customer Locations and Primary Location.
- Customer PIC contacts and contact history.
- GPS Master.
- Dashcam Master.
- Dismantle history.
- Device identity validation and installation periods.
- Provisional references and Superuser validation.
- Dynamic GPS/Dashcam type configuration.

**B. Ticketing & Monitoring**
- Ticket and Ticket Group creation.
- Queue, filters, search, and pagination.
- Batch Claim and per-Ticket Processor Lock.
- Eight work stages and photo documentation.
- Pending and Revision handling.
- PIC verification and substitute verifier.
- Group mobilization and completion lifecycle.
- Cancellation, Soft Delete, restore, and history.
- Offline work and synchronization.
- Notifications.
- Four standard report templates.
- User, role, location access, and audit administration needed by Phase 1.

### 3.2 Out of Scope for Phase 1

The following are future roadmap modules, not Phase 1 delivery commitments:
- KKH replacement or redevelopment;
- SK24J;
- P2H;
- Refuel & Service;
- RKAB & Strategic Program;
- Document Management;
- Organization Structure as a standalone module;
- Medical Record;
- Inspection & Hazard Report;
- PICA;
- Logistics;
- additional integrations such as WhatsApp/email automation.

The existing KKH application remains live and operational. Phase 1 must not replace it or introduce a dependency that disrupts it.

## 4. Users and Roles

### 4.1 System Roles

Exactly four system roles:
1. Technician
2. Supervisor
3. Manager
4. Superuser

Do not introduce Admin or Superadmin as additional role names.

### 4.2 Operational Functions

Functions are distinct from system roles:
- Ticket Creator
- Processor
- PIC
- Substitute Verifier

A user may perform multiple functions. The main PIC may be a Supervisor, Manager, or Superuser. One main PIC is assigned to a Ticket Group and inherited by its Tickets. A substitute verifier may be assigned at Group level or to a specific Ticket.

### 4.3 Initial Account Population

Initial planning baseline:
- 5 Technician accounts
- 3 Supervisor accounts
- 2 Manager accounts
- 2 Superuser accounts

Two Superusers have equal permissions. One is the primary operational account and one is the backup account; neither has a higher privilege level. The backup identity is selected during setup. The system must not create a third Superuser automatically.

### 4.4 Account Requirements

- Individual accounts only; shared accounts are prohibited.
- Username is the last three digits of NIK and must be unique within the organization.
- Initial password is the username repeated twice (example: username 123 → initial password 123123).
- User must change the initial password at first login.
- Store secure password hashes; plaintext passwords must never be viewable, including by Superuser.
- Superuser may reset passwords and view password state.
- One account may have one active device session at a time.
- User may view own profile: photo, NIK, position, assigned location, join date, and account status.
- User may change own password but cannot edit other profile fields.
- Superuser may create, view, edit, activate, deactivate, and reset accounts; assign position/location; configure permissions; and view login/activity history.
- Position/location changes are effective-dated and retain old/new values.
- At effective assignment change, active Tickets held by the employee are automatically released with reason `Automatic Release – Employee Assignment Change`.
- Resigned/inactive employees are deactivated, not deleted. Active Ticket locks are released at effective deactivation; history remains.
- Logout while offline data exists is allowed with a warning/confirmation. Encrypted local data remains.
- If a device is lost or damaged before unsynced data is uploaded, that data may be lost and must be redocumented.
- Multiple accounts may use the same physical device sequentially, but local offline data must be partitioned and encrypted per account. One account cannot view, change, or sync another account's local data.
- Deactivated-account offline data may be restored only through a controlled Superuser recovery process without reactivating the account.

## 5. Business Concepts and Terminology

### 5.1 Ticket
An individual record for one vehicle/work item. Each Ticket has its own number, work type, status, Processor history, evidence, and verification outcome.

### 5.2 Ticket Group
A generic grouping container for related Tickets; not necessarily a Customer request or official Work Order. Customer and Location are optional. A Group contains one primary workflow type only in MVP. A Report Ticket Group may exist without Customer, Location, Vehicle, or Device.

### 5.3 Processor
The user currently responsible for performing work on a Ticket. Only one active Processor Lock may exist per Ticket.

### 5.4 PIC
The main person responsible for verifying Tickets in a Group. All Tickets in a Group inherit the main PIC unless an effective substitute verifier applies.

### 5.5 Master Data vs Provisional Reference
Unmatched Customer, Location, Vehicle, or Device information entered during operations is provisional. It must not silently become official Master Data. Superuser validates and links it to an existing Master record or creates a new one.

## 6. Functional Requirements

## 6.1 Customer Master

Customer fields:
- Customer Name
- Customer Code
- Customer Location(s)
- Customer PIC 1 Name and Phone
- Customer PIC 2 Name and Phone (optional)
- Active GPS Units (calculated)
- Active Dashcam Units (calculated)
- Dismantled GPS and Dashcam History (combined, derived)

Rules:
1. Customer Code is mandatory and unique among current codes.
2. Customer ID is permanent. Code changes create code history; old codes remain searchable.
3. Historical Tickets retain their original Customer/Code snapshots.
4. Customer may have multiple Locations.
5. Location Code is unique within its Customer, not globally.
6. Exactly one Primary Location is required for each Active Customer.
7. A replacement Primary Location must be designated before the old Primary Location is deactivated.
8. At least one Customer PIC is required. PIC1 Name and Phone are mandatory. PIC2 is optional; if PIC2 is entered, its phone is mandatory.
9. A new Customer starts as Pending Validation and cannot be selected as an official Active Customer until validated.
10. Required fields for activation: Customer Name, Customer Code, at least one Location, PIC1 Name, and PIC1 Phone.
11. Manual Customer entry during Ticket creation creates a Provisional Customer Reference. Superuser later links it to an existing Customer or creates a new Customer.
12. Customer autocomplete searches Name or Code. If a complete input has no match, manual entry is allowed as provisional data.
13. Deactivation blocks new Ticket selection but preserves Master Data and history.
14. Customer cannot be deactivated while active devices remain assigned; devices must first be moved or dismantled.
15. Customer may be reactivated or replaced by a new Customer record according to Superuser decision.
16. Customer PIC changes retain name, phone, and effective-period history.
17. Active GPS/Dashcam counts are calculated, not manually edited.

## 6.2 Location Master

- Location Name and Location Code are mandatory.
- Location Code is unique within Customer.
- Address/location description is optional.
- Location movement without physical dismantling creates Location Assignment History; it does not close the device Installation Period.
- A Location may be requested for deactivation, but becomes Nonactive only after all active devices are moved successfully and Superuser approves.
- Devices at an inactive Location must be moved to Primary or another active Location with Superuser approval. No unapproved automatic move is allowed.

## 6.3 Device Master — General Rules

There is no Vehicle Master entity. Vehicle ID is a required attribute on each GPS/Dashcam record and may repeat across records when Customer differs. License Plate is optional.

A physical device may be installed on only one Customer at a time. One Customer + one Vehicle ID may have at most one Active GPS and one Active Dashcam.

Reinstallation or movement to another vehicle/customer requires a Dismantle transaction that closes the old Installation Period, followed by a new installation transaction and Installation Date. Reuse of the same physical device reactivates the same device record and creates a new Installation Period; do not create a duplicate physical identity record.

If IMEI changes due to device/module replacement, the old record becomes Nonactive with Dismantle Date and a new device record is created for the new IMEI. Preserve the old identity and history.

### 6.3.1 Device Identity Uniqueness

Each identity field is unique across all Active GPS and Dashcam devices, compared by the same field type:
- IMEI globally unique across Active GPS and Dashcam.
- SN globally unique across Active GPS and Dashcam.
- Unit ID globally unique across Active GPS and Dashcam.
- GSM globally unique across Active GPS and Dashcam.

Do not compare unlike fields (e.g. IMEI against SN). An identity may be reused only after the old record is Nonactive and has a complete Installation Date–Dismantle Date period.

### 6.3.2 GPS Master

Fields:
- Customer
- Status: Active / Nonactive / Pending Validation
- GPS Type: APM, UECO, U1, A1, Other
- Vehicle ID (mandatory)
- GPS Unit ID
- Vehicle Type
- Installation Date
- IMEI (mandatory primary identity)
- SN (optional)
- GSM Number (optional)
- Features
- Lastcheck
- Dismantle Date

Rules:
- GPS Type options are configurable by Superuser; Other requires a manual type name.
- GPS has no Online/Offline connection field. Active is treated as installed/active; actual connection status is managed outside this application.
- Lastcheck is the last maintenance date from Ticket history, or Installation Date if never maintained.
- Active device has blank Dismantle Date.
- Nonactive device requires Dismantle Date.

### 6.3.3 Dashcam Master

Fields:
- Customer
- Status: Active / Nonactive / Pending Validation
- Dashcam Type: JC371, JC400, AI DASH CAM, MINI AI DASH CAM, Other
- Connection Status: Online / Offline
- Vehicle ID (mandatory)
- Unit ID
- Vehicle Type
- Installation Date
- IMEI (mandatory)
- SN (optional)
- GSM (optional)
- Memory Card: 64GB–1TB or By Customer
- Channel Count
- Features
- Lastcheck
- Dismantle Date

Rules:
- Dashcam Type is configurable by Superuser; Other requires a manual type name.
- Offline → Unit ID and GSM must be blank.
- Nonactive → GSM must be blank.
- Lastcheck is the last maintenance date from Ticket history, or Installation Date if never maintained.
- Active → Dismantle Date blank; Nonactive → Dismantle Date mandatory.

### 6.3.4 Dismantle Master

- Dismantle Master is a transaction/history view linked to GPS/Dashcam records, not a duplicate copy of all device data.
- Device remains in its GPS/Dashcam Master record with Nonactive status.
- Dismantle Date is mandatory.
- Only Active devices may be dismantled.
- Pending Validation and Nonactive devices cannot be dismantled.
- Reused physical devices retain the same device record and have separate Installation Periods.
- Combined dismantle history lists GPS and Dashcam.

## 6.4 Master Data Validation and Updates

1. Technician installation creates a provisional record containing Ticket Number, Customer Name, Installation Date, and Vehicle ID.
2. Remaining device details are entered by Superuser from photo evidence.
3. Installation Ticket closure triggers an in-app notification to Superuser.
4. Superuser validates provisional data before it becomes official Master Data.
5. Superuser may edit provisional data directly. Validation is a separate action.
6. If Superuser replaces a user photo with a clearer one, the original remains retained as supplemental documentation.
7. Direct Superuser device entry may save as Active subject to required validation/audit rules; a new Customer remains Pending Validation until validated.
8. New device installation remains Pending Validation until Superuser validates it. Pending Validation is excluded from Active counts and cannot be used for Maintenance or Dismantle Tickets.
9. Only Superuser may change official Active GPS/Dashcam data.
10. GPS/Dashcam type lists are dynamic configuration. Other requires manual type name.
11. Closed Maintenance with Replacement Parts triggers a Superuser notification for manual Master Data update.
12. Maintenance identity changes (SN/IMEI, Unit ID, GSM) do not update Master Data automatically. Superuser updates from Ticket photo evidence.

## 6.5 Ticket Creation

Ticket sources:
- Customer Work Order
- Device monitoring web system
- WhatsApp
- Email
- Verbal information

Ticket creation is online only.

Work Types:
- Installation
- Maintenance (Preventive or Unplanned)
- Dismantle
- Feature Addition
- Report

Rules:
1. Every vehicle/work item has an individual Ticket.
2. Ticket Group groups Tickets from one Customer request.
3. Group may exist without official Customer Work Order reference.
4. Each Ticket has independent vehicle, status, Processor, progress, evidence, and history.
5. One blocked Ticket does not block other Tickets in the Group.
6. Ticket Number is a stable, globally unique, system-generated reference; it does not encode Customer or Location.
7. Ticket reference uniqueness is global and independent of provisional Customer/Location resolution.
8. Ticket Group Number is a stable, globally unique, system-generated reference; it does not encode Customer or Location.
9. Group reference generation is independent of provisional Customer/Location resolution.
10. All users may create Tickets online.
11. Customer autocomplete searches Customer Name or Code. If no match after complete input, manual provisional entry is allowed.
12. Vehicle ID autocomplete becomes available after Customer selection and is filtered to that Customer. If no match, manual provisional entry is allowed.
13. Manual Customer, Location, Vehicle, and Device entries remain provisional until Superuser validation.
14. Device category options: GPS, Dashcam, Feature Addition, Other/manual. Feature Addition is a Work Type and must not be modelled as a device category in the data model.
15. Planned Date may be blank.
16. Ticket Number is generated automatically.
17. Main PIC is selected from Supervisor, Manager, or Superuser. All Tickets in a Group share one main PIC.
18. Unplanned Maintenance reason options: Offline, Abnormal Data, Device Reposition, Device Settings, Download Log Data, Other. Manual description is required only for Other.

## 6.6 Ticket Queue and Search

Menus:
1. Global Ticket Queue
2. My Assigned Tickets
3. My PIC Tickets

My PIC Tickets is available to Supervisor, Manager, and Superuser and includes Tickets where the user is effective verifier across relevant statuses.

Queue rules:
- Global data scope with Work Location filtering.
- Pagination: 10 records per page.
- Filters: Work Location, Work Type, free-text search.
- Search fields: Ticket Number, Customer, Vehicle ID, License Plate, GPS Unit ID, Dashcam Unit ID.
- Display: device/work type, Vehicle ID, Customer, Device, Unplanned Maintenance damage/reason, and Processor after claim.
- Sort order: Revision first; then oldest Tickets; newest last.
- New Ticket enters Queued status at the bottom of normal priority order. No separate New status.
- Viewing Global Queue does not automatically authorize cross-location claim.
- Superuser configures Global Queue Visibility, Assigned Location Queue, Cross-Location Access, and User Queue Access separately.
- View, Claim, and Manage are separate permissions.

## 6.7 Ticket Statuses

Exactly these operational Ticket statuses:
- Queued
- In Progress
- Pending
- Revision
- Awaiting Verification
- Closed
- Cancelled

There is no New or Rejected status. PIC rejection returns Ticket to Revision.

## 6.8 Claim, Batch Claim, and Processor Ownership

Online-only:
- Ticket creation.
- Claim/Batch Claim.
- Server-side release/transfer.
- System configuration/access management.

At start of shift, users should be online and claim the Tickets they intend to work that day.

Rules:
1. One active Processor per Ticket.
2. Start Working creates a server-side lock.
3. Lock persists through logout, app closure, or network loss.
4. Lock is released on Pending, completion submission, formal release, or transfer.
5. User may release own Ticket online.
6. Superuser may release to queue or transfer directly from Technician A to Technician B.
7. All ownership changes are audited.
8. Batch Claim applies to the whole Group; partial Group Batch Claim is not allowed.
9. Batch includes all Group Tickets, including completed, Pending, Revision, Awaiting Verification, and Closed; each Ticket status remains independent.
10. Pending Tickets require explicit selection for rework during Batch Claim.
11. Revision Tickets automatically return to processing.
12. Awaiting Verification and Closed Tickets remain locked/read-only for Technician.
13. One Processor claims a Batch under queue access rules. Superuser may split selected Tickets to another Technician.
14. If no work has started, entire Batch may be released.
15. If work has started, unfinished Tickets must be set Pending with a reason before Batch release; completed Tickets remain unaffected.
16. User may reclaim the same Group. Closed/Awaiting Verification remain locked; Pending/Revision may be processed according to selection rules.
17. Initial and return mobilization are stored at Group level, not duplicated per Ticket.
18. Ticket work order may be first/middle/last as selected by user.
19. If any Ticket remains unprocessed and has no Pending reason, final Group mobilization is blocked.

## 6.9 Offline Work and Synchronization

Offline is allowed only for already claimed Tickets:
- View claimed Ticket details.
- Progress applicable work stages.
- Capture and save photos.
- Complete work and submit completion locally.
- Set Pending locally with reason.

Offline is not allowed for:
- Create Ticket.
- Claim/Batch Claim.
- Server release/transfer.
- System configuration.

Technical/product requirements:
1. Encrypt local offline storage.
2. Use unique IDs for offline activities and photos.
3. Incremental synchronization.
4. Show Pending Sync / Synced indicators.
5. Never silently overwrite server or local changes.
6. Preserve local data if Superuser releases/transfers a Ticket before the old Processor syncs.
7. Warn when local storage is nearly full and limit the number of offline Tickets.
8. Lost/damaged phone may cause unsynced data loss; work must be redocumented.
9. Logout with offline data is allowed after warning; data remains encrypted.
10. One account active on one device at a time.
11. Different accounts on the same physical device have isolated local data partitions.
12. Server release/transfer while old Processor is offline releases the server lock; old local data remains Offline Pending Data.
13. If old data later syncs, it must not overwrite the new Processor's work. Preserve both versions for reconciliation.
14. Non-conflicting events may merge; real conflicts are preserved and reconciled by Superuser.
15. Server cancellation wins over local stale progress; local data is retained for reconciliation and cannot resurrect the Ticket.
16. Offline Pending becomes official Pending only after successful sync.
17. Offline completion becomes official server completion only after sync and automatic validation.
18. Account deactivation with offline data requires controlled Superuser recovery without reactivating the account.
19. Monthly offline backup; incremental backup every 6 hours; daily full backup.
20. RPO target 12 hours and RTO target 24 hours, subject to successful testing.

## 6.10 Eight Work Stages and Evidence

Eight named stages:
1. Waiting for Pickup
2. Pickup Arrived / Mobilization
3. Arrived at Vehicle Location
4. Start Work
5. Job Documentation
6. Finish Work
7. Return Mobilization
8. Arrived at Pickup Point

Every applicable stage requires photo evidence except the documented Superuser operational documentation exception. Initial and return mobilization are Group-level and must not be duplicated per Ticket. The exact allocation of every stage between Group and Ticket scope is an implementation-design item; preserve all eight business stages.

### Job Documentation
- Installation and Dismantle require photos of Vehicle ID, SN/IMEI, GSM, and Unit ID as applicable.
- Maintenance requires Processor to choose a Repair Action from a configured list.
- If Replacement Parts is selected, Processor selects components, including Module and/or GSM.
- Module selected → old and new SN/IMEI evidence mandatory for the replaced identity.
- GSM selected → old and new GSM number evidence mandatory.
- Both selected → both evidence sets mandatory.
- If no replacement, select No Replacement explicitly.
- Structured choices are preferred; free text is allowed only for Other where offered.

### Automatic Completion Validation
Before Awaiting Verification:
- Validate required fields and evidence based on Work Type.
- Validate selected replacement components and old/new identity evidence.
- Block incomplete submissions and show missing requirements.
- Validation is server-side and uses a dynamic checklist.

## 6.11 Pending and Revision

Pending reasons:
- Vehicle Not Ready
- Device Unavailable
- Weather Condition
- Customer Reschedule
- Access Restriction
- Other

Reason is mandatory; free text only for Other.

Pending behavior:
- Releases Processor Lock and returns Ticket to queue.
- Retains progress and photos.
- In a Group, reason is selected per unfinished Ticket; completed Tickets are unaffected.
- Pending Ticket may be moved to another Group by PIC or Superuser.
- Customer must remain the same; Location and Work Type may differ.
- Ticket Number remains unchanged.
- Destination Group PIC is adopted.
- Preserve old/new Group, old/new PIC, actor, timestamp, and reason.
- If old Group contains only completed Tickets and meets lifecycle rules, recalculate its completion state.
- Pending Ticket is not automatically reprocessed; explicit selection is required.

Revision behavior:
- PIC returns noncompliant work to Revision with mandatory reason and identified rejected stages/evidence.
- Only rejected stages/evidence are reopened; accepted work remains.
- Old evidence and verification history remain.

## 6.12 Group Completion and Verification

Group has two completion milestones:
- Operationally Completed
- Fully Closed

Operationally Completed when all Tickets are operationally completed or Pending, Return Mobilization is complete, and no Ticket is Cancelled. Awaiting Verification may still exist at this point.

Fully Closed only when every Ticket is Closed or Cancelled. A Group consisting entirely of Cancelled Tickets is Fully Closed, not Operationally Completed. Any Cancelled Ticket prevents Operationally Completed.

If a Pending Ticket is selected and starts again, Group becomes active/reopened by derived lifecycle and Return Mobilization must be completed again before it can return to Operationally Completed.

Fully Closed Group is not reopened through normal workflow; only a special audited Superuser administrative correction may change it.

### Verification
- Completed work moves to Awaiting Verification only after automatic validation passes.
- PIC verifies each Ticket individually.
- PIC closes compliant Ticket.
- PIC returns noncompliant Ticket as Revision.
- Technician cannot self-close.
- Main PIC may be Supervisor, Manager, or Superuser.
- Substitute verifier may be Supervisor, Manager, or Superuser.
- Substitute can be delegated per Group; a Ticket-specific substitute may override the Group substitute while the main Group PIC remains unchanged.
- Superuser may verify own documented work with mandatory reason; no second approval is required.
- PIC timeout is configurable by Superuser. Baseline action is reminder/escalation to Superuser, not automatic substitute assignment.
- Preserve original PIC, substitute identity, actor, time, and reason.

## 6.13 Cancellation

Only Superuser may cancel Ticket or Ticket Group.

Cancel Ticket:
- Cancels one Ticket.
- Mandatory reason.
- Records Superuser, time, and reason.
- If In Progress, immediately sets Cancelled, releases lock, removes from active queue, and preserves progress/photos/Processor history.

Cancel Ticket Group:
- Cancels all Tickets in the Group that are not Closed and not already Cancelled.
- Closed Tickets remain Closed.
- One parent Group cancellation event and item-level outcomes are recorded.
- Operation must be atomic.

Closed Tickets view contains Closed and Cancelled records, clearly distinguished. Users with appropriate access may view details/photos/history but cannot edit.

## 6.14 Soft Delete and Restore

- Superuser only.
- Soft Delete Ticket moves it out of normal operational views into Deleted Tickets.
- Preserve Ticket, photos, progress, audit, and history.
- No permanent deletion through the application.
- Direct database access is reserved for maintenance/system updates.
- Soft Delete Group hides all Tickets in the Group.
- Superuser may restore an individual Ticket while the Group remains Soft Deleted; the restored Ticket becomes visible and other Group Tickets remain hidden.
- Restore returns original operational status and history.
- Soft Delete of In Progress requires reason and confirmation and must release Processor Lock first.
- Soft Delete while offline data exists is allowed; local data remains separately preserved for reconciliation.
- Audit actor, time, reason, old/new visibility, Group/Ticket relationship, and restore action.
- Soft Delete is not the same as Cancelled.

## 6.15 Standard Reports and Exports

Exactly four standard data-export templates (not Ticket Types and not Report Ticket work requests):
1. Ticket Report
2. Master Data Report
3. Dismantle Report
4. Maintenance History Report

Filters:
- Period
- Customer
- Location
- Status
- Work Type
- Processor
- PIC
- Device Type
- Ticket Number
- Ticket Group Number

Formats: XLSX and PDF. Standard templates may offer optional columns.

Access:
- Supervisor: assigned locations only.
- Manager: all locations within authorized scope.
- Superuser: all locations.
- Technician: no baseline standard data-export permission. This does not restrict creating or processing a Report Ticket.

## 6.16 Notifications

Exactly four MVP notification types:
1. Ticket verification reminder → PIC.
2. PIC change → old PIC and new PIC.
3. Ticket cancellation → PIC.
4. Master Data change requiring attention → Superuser.

Rules:
- Read/unread state persists until read.
- Read notifications may be archived or hidden from the user's view; underlying record remains in audit/history.
- Verification reminder repeats every 24 hours while Ticket is Awaiting Verification.
- Stop reminders when Ticket leaves Awaiting Verification.
- PIC change on Ticket Group movement notifies old and new PIC.
- Notification records are retained permanently as part of audit/history.
- Notifications do not replace actual Ticket status.
- No email or WhatsApp integration in MVP.

## 6.17 Photo and Evidence Management

- Maximum resolution: 960×960 px.
- Maximum file size: 1 MB.
- JPEG format.
- Live camera capture automatically compresses to limits.
- Gallery uploads follow the same limits.
- Avoid unnecessary compression if already below limits and readable.
- Photo must clearly show Vehicle ID, device number, or part. If unreadable within limits, retake closer/separate photos.
- Preview is recommended.
- If Superuser replaces a technician photo with a clearer photo, retain the original as supplemental documentation.
- Store only the compliant compressed evidence version; uncompressed original need not be retained after compression.
- Ticket photo retention: one year from Ticket Closed; Cancelled follows the same one-year rule from closure/cancellation.
- Reminders before deletion/archive at 90, 30, and 7 days.
- Ticket, audit, and history records are permanent.
- After primary retention, photos move to company-maintained offline archive.
- Archive metadata/index remains searchable in the app; Superuser can recover archived photos through a controlled procedure, with any assisting technical person directly supervised and recorded.
- Delete primary photo only after archive integrity is verified.
- If archive fails, retain primary photo and alert Superuser.
- Master Data photos follow device lifecycle/history requirements and are not automatically deleted while history requires them.
- Drive capacity warning threshold: 80% where Drive is used for storage/archive.
- Monthly offline backup includes photos and archives.
- Do not automatically delete old photos merely to free capacity. Stop new uploads only if capacity is truly insufficient.

## 6.18 Backup, Recovery, and Audit

Backup baseline:
- Daily full backup.
- Incremental changes every 6 hours.
- Monthly offline backup.
- Two separate storage locations and periodic offline copy.
- RPO target 12 hours; RTO target 24 hours, subject to testing.
- Backup includes database, system configuration, audit log, photos, and photo archives.
- Backup failure notifies both Superusers and records failure/time.
- Restore test every 3 months.
- Superuser requests and approves recovery; execution is performed by the Superuser or a directly supervised technical person, with the accountable Superuser recorded.
- Google Drive is storage/backup, not a transactional database. Do not represent it as a transactional DB.
- Backup schedule alone does not prove RPO/RTO; restore tests are required.

Audit log records:
- actor;
- action;
- entity and entity ID;
- timestamp;
- location/scope;
- old/new values;
- reason when required;
- source (online/offline);
- sync and reconciliation metadata.

Audit visibility:
- Supervisor: team/assigned-location activities.
- Manager: activities within authorized scope.
- Superuser: all activities.
- Technician: own relevant Ticket history, not general audit console.

## 7. Non-Functional Requirements

### 7.1 Security
- Server-side authorization for every API action.
- Default-deny permission model and least privilege.
- Secure password hashing and secret management.
- HTTPS for all network traffic.
- Encrypted local offline data.
- Account/session isolation on shared physical devices.
- Audit all privileged and critical changes.
- Immediate server-side effect of permission/account deactivation.
- Offline access limited to previously authorized/downloaded records.
- Private file storage; no public permanent evidence URLs.

### 7.2 Data Integrity
- ACID transactions for critical state changes.
- Unique/atomic Ticket and Group number allocation.
- One active Processor Lock per Ticket.
- One active Batch per Group.
- Unique active device identities by identity type.
- One open Installation Period per device.
- Idempotent offline sync.
- Preserve history; no silent overwrites or destructive deletes.
- Server is authoritative for online status/ownership decisions.

### 7.3 Availability and Offline Resilience
- Online operation is required for create, claim, release/transfer, and configuration.
- Already claimed work can progress offline.
- Sync retries must be safe and idempotent.
- Offline conflicts must be visible and reconcilable.
- RPO/RTO targets remain subject to operational testing.

### 7.4 Performance and Capacity
- Queue pagination: 10 records per page.
- Search and filters must operate on authorized scope.
- Photo limits enforced before persistence.
- Warn when local storage is nearly full.
- Monitor database, object storage, archive, and backup capacity.
- Technology/platform capacity must be tested against expected concurrent users, record growth, photos, and sync bursts before production.

### 7.5 Maintainability and Portability
- Modular architecture and documented interfaces.
- Database migrations and configuration under version control.
- Automated tests for permissions, transitions, uniqueness, and offline sync.
- Exportable database and files.
- Avoid proprietary-only business logic where practical.
- Maintain setup, deployment, backup, recovery, and troubleshooting documentation.

### 7.6 Localization
- UI language: English.
- User manuals: Indonesian, retaining English system/menu labels.
- Timezone display: Asia/Makassar (WITA).
- Date: 21 Dec 2026 format.
- Time: 19:30 format.
- Number: 1.250,50 format.
- Currency: IDR/Rp.

## 8. High-Level User Flows

### 8.1 Customer and Device Master Data
1. Superuser creates or validates Customer and Location.
2. Customer becomes Active only after mandatory fields and Primary Location requirements are met.
3. Technician completes Installation Ticket and captures required evidence.
4. Ticket is submitted and verified/closed.
5. Provisional device record is created.
6. Superuser enters remaining identity details from evidence and validates.
7. Device becomes official Active Master Data.
8. Maintenance identity changes are reviewed and manually applied by Superuser.
9. Dismantle Ticket closes the active Installation Period and creates dismantle history.

### 8.2 Ticket Processing
1. Any authorized user creates Ticket Group online and selects main PIC.
2. User adds one or more individual Tickets.
3. Tickets appear in authorized queue.
4. Processor claims entire Group Batch online.
5. Processor starts each Ticket; server creates per-Ticket lock.
6. Processor records stages, structured job data, and photo evidence online or offline.
7. Processor submits completion or sets Pending.
8. Server validates completion and moves valid work to Awaiting Verification.
9. Effective PIC verifies each Ticket: Close or Revision.
10. Group lifecycle recalculates based on all Ticket states and Return Mobilization.

### 8.3 Offline Sync
1. Processor claims and downloads authorized Ticket while online.
2. Work continues offline; activities and evidence are stored encrypted with unique IDs.
3. On reconnection, client syncs pending events/evidence.
4. Server validates idempotency, authorization, current state, and versions.
5. Non-conflicting events are accepted; conflicts are preserved.
6. Superuser reconciles genuine conflicts.
7. Client marks events Synced only after server confirmation.

## 9. MVP and Release Strategy

Recommended delivery sequence:

### Release 1 — Foundation
- Authentication and account lifecycle.
- Four roles and permission model.
- User/position/location assignments.
- Audit foundation.
- System configuration baseline.

### Release 2 — Master Data
- Customer and Location Master.
- GPS/Dashcam Master.
- Device identity registry and installation periods.
- Dismantle history.
- Provisional validation workflow.

### Release 3 — Ticketing Core
- Ticket Group and Ticket creation.
- Numbering.
- Queue/search/filter.
- Batch Claim and Processor Locks.
- Online stage progress and evidence.
- Pending and Revision.

### Release 4 — Verification and Administration
- PIC delegation and verification.
- Group lifecycle and mobilization.
- Cancellation.
- Soft Delete/Restore.
- Notifications.
- Audit views.

### Release 5 — Offline and Reports
- Encrypted local storage.
- Offline activity queue and sync.
- Conflict reconciliation.
- XLSX/PDF exports.
- Photo archive and backup operations.

### Release 6 — UAT and Production Readiness
- Role-based UAT.
- Concurrency and data integrity tests.
- Offline conflict tests.
- Backup/restore drill.
- Security review.
- Deployment and recovery runbooks.

This release sequence is a planning recommendation, not a commitment to a particular calendar date.

## 10. Acceptance Criteria

The Phase 1 product is acceptable only when the following are demonstrated:

### Master Data
- Customer Code and Location Code uniqueness rules are enforced.
- Active Customer has exactly one Primary Location.
- Customer/Location provisional data cannot be used as official Master Data before validation.
- Active GPS/Dashcam identity fields are unique by same identity type across categories.
- Active device has one open Installation Period; Nonactive device has complete dismantle history.
- Pending Validation devices are excluded from Active counts and cannot be maintained/dismantled.
- Reinstallation creates a new Installation Period without duplicating the physical device record.
- Maintenance identity changes require Superuser action and preserve old/new identity history.

### Ticketing
- Ticket and Group numbers remain unique under concurrent creation.
- Every vehicle/work item has an individual Ticket.
- One blocked Ticket does not block other Tickets in its Group.
- Only one Processor Lock can exist per Ticket.
- Queue ordering and filters match requirements.
- Pending requires a valid reason and releases Processor Lock.
- Revision reopens only rejected items.
- Completion cannot reach Awaiting Verification when mandatory fields/evidence are missing.
- Only effective PIC/substitute can verify.
- Technician cannot self-close.
- Group lifecycle follows the defined Operationally Completed/Fully Closed rules.
- Group cancellation preserves already Closed Tickets and atomically cancels eligible Tickets.
- Soft Delete preserves records and allows audited restoration.

### Offline
- Ticket creation and claim are unavailable offline.
- Claimed Ticket progress/evidence can be saved offline.
- Duplicate sync does not duplicate activities.
- Server cancellation cannot be undone by stale local sync.
- Server release/transfer preserves old local data and prevents overwriting new Processor work.
- Different accounts cannot access one another's local offline data.
- Conflict records can be reviewed and reconciled by Superuser.

### Security and Operations
- Unauthorized location access is blocked server-side.
- Role, user override, location scope, and entity-state checks are enforced.
- All privileged and critical actions are audited.
- Backup restoration is demonstrated successfully.
- KKH remains operational and independent during Phase 1.
- Reports enforce role/location scope and produce XLSX/PDF output.

## 11. Constraints, Risks, and Assumptions

### 11.1 Constraints
- Cost-conscious implementation; mandatory Rp0 recurring service cost, but do not sacrifice transactional integrity or security to remain within a nominal free tier.
- User is a beginner in programming; documentation, reproducible setup, and maintainable workflow are required.
- Cross-LLM handover and repository-based documentation are important.
- Do not start application coding before technical specifications, migration approach, and acceptance tests are reviewed.
- Existing KKH must remain operational.

### 11.2 Risks
- Free-tier limits, pricing, or service policies may change.
- Offline synchronization and conflict handling are technically complex.
- Photo storage and archive volume may grow quickly.
- A weak database choice may compromise locks, uniqueness, or transaction safety.
- Incomplete user/location permissions may expose operational data.
- Incorrect Master Data validation may create duplicate device/customer records.
- Backup schedule without tested recovery may not meet RPO/RTO.

### 11.3 Analyst Decisions / Assumptions (not separate owner approvals)
1. Provisional Customer/Location/Vehicle/Device references are held separately from official Master Data and linked/created by Superuser validation.
2. Internal immutable IDs drive relationships and sequence allocation; visible codes are snapshots for history.
3. Group lifecycle is derived from Ticket states and mobilization rather than relying on a generic manually edited Active status.
4. Batch ownership and per-Ticket Processor Lock are separate concepts.
5. Offline synchronization uses immutable event IDs, idempotency, version checks, and explicit conflict reconciliation.
6. The initial Ticket data model assumes one primary device category/device per Ticket. If actual operations require several physical devices in one Ticket, introduce a Ticket-to-Device link entity before implementation.
7. The exact mapping of all eight work stages to Group/Ticket scope must be completed in detailed workflow design; initial and return mobilization remain Group-level.
8. PIC timeout baseline is reminder/escalation to Superuser; no automatic substitute assignment.
9. A last-active-Superuser protection rule is recommended as an administrative safety control; it must not create an extra account.
10. Technology stack is not approved by this PRD. Architecture selection must validate database transactions, offline storage, security, backup/restore, portability, and total free-tier/overage risk.

## 12. Change Management

- This PRD is the Phase 1 requirements baseline.
- Changes that contradict explicit owner decisions require explicit owner approval.
- Analyst assumptions may be refined during Architecture/Technical Design when evidence shows a safer or more feasible implementation, provided the change does not contradict owner commitments.
- Any approved change must record the requirement, reason, impact on data/workflow/security/cost, approver, and version.
- Do not reopen settled Discovery decisions merely because a later document can phrase them differently.
- Unresolved implementation-design items should be documented and resolved in technical design; they are not permission to restart broad Discovery.

## 13. Required Technical Deliverables Before Coding

1. Architecture Specification.
2. Data Dictionary and ERD.
3. Permission Matrix.
4. State & Transaction Specification.
5. API Contract.
6. Migration and Data Import Plan.
7. Test Strategy and Acceptance Test Cases.
8. Deployment, Backup, Recovery, and Maintenance Plan.
9. Security and Privacy Review.
10. UAT plan and sign-off criteria.

**Development must not begin until the technical design, migration plan, and acceptance tests are prepared and reviewed.**

---

**End of PRD — PT TPB Operational Management System, v1.0**


## 14. Owner Decisions — Architecture Consolidation (v1.1)

This section supersedes inconsistent earlier wording.

1. Total recurring service cost is mandatory Rp0, including hosting, backend, database, object storage, and required services. No paid upgrade or paid overage is permitted without a new explicit owner decision. Free-tier request, read, write, CPU, and storage limits are accepted; affected functions may be restricted when limits are reached, while existing data remains protected.
2. Cloudflare Pages, Workers, D1, and R2 are the preferred stack. Alternatives may be evaluated; retain Cloudflare unless a materially better Rp0 option satisfies transactional, security, offline, and archival requirements.
3. Photos must be migrated to company-controlled local storage at least once every 12 months, and sooner when quota alerts indicate storage is nearing its free limit. Verify checksums, file counts, metadata/index, encryption, access control, and independent backup before deleting primary cloud copies.
4. Ticket and Ticket Group references are opaque, globally unique, system-generated, stable, and independent of Customer/Location validation. Immutable internal IDs are authoritative. Provisional Customer/Location references remain auditable and are linked to official records after Superuser validation.
5. One Ticket represents exactly one physical device. GPS and Dashcam work on the same vehicle require separate Tickets.
6. Draft Ticket may be edited only by its Creator. After submission, only its effective PIC or Superuser may edit. All post-submission edits require reason, version history, and audit.
7. A Ticket must have an acknowledged server-side Processor Lock acquired online before offline work is permitted.
8. Primary and Backup Superuser accounts have identical permissions. Primary is the normal account; Backup is used only when Primary is unavailable or to assist Primary. No Technical Operator role/account exists. Technical persons access under direct in-person Superuser supervision; the accountable Superuser records the person's identity, purpose, time, and change reference.
9. IMEI is the mandatory primary business identifier for GPS and Dashcam. Immutable internal device_id remains the technical database primary key. SN, GSM, and Unit ID are optional; if populated, each must be unique by identity type across active GPS and Dashcam records.
10. Stage scope and execution rules are defined in docs/workflow/STAGE-DICTIONARY.md.

---

## 6.16 Report Ticket — Discovery Baseline

Normative Report Ticket rules: docs/workflow/REPORT-TICKET-SPECIFICATION.md.

- Report is the fifth Ticket Type, separate from the four standard data-export templates in Section 6.15.
- Technician, Supervisor, Manager, and Superuser may create Report Tickets online.
- Request Source: WhatsApp, Verbal, Email. Requestor Name is required manual snapshot; Contact and Request Evidence are optional.
- Report Type: Daily, Weekly, Monthly, Custom. Period is explicit; Custom requires start/end and Description/Scope.
- Customer, Location, Vehicle, Device are optional.
- Report progress: Start Work → Documentation → Complete Work. Common Ticket Status/ownership lifecycle remains unchanged.
- Completion requires at least one final output file or link and automatic validation before PIC verification.
- Output types: XLSX, PDF, DOCX, CSV, image, external link. Link is a reference, not content secured by the application.
- Report Ticket may be created singly or in a Report-only Batch using common Ticket Group.
- Recurring schedules: Daily, Weekly, Monthly. Daily selects one or more weekdays, default Monday–Friday; any subset or all seven days allowed. Weekly/Monthly generate one Ticket per calendar period.
- Schedule generation is idempotent per Schedule ID + Reporting Period; configuration is versioned and each issued Ticket retains a snapshot.
- In-app notifications only. Automated WhatsApp/email sending and automatic report-content generation are out of scope.
