# Canonical Data Dictionary and ERD v2.0 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-DATA-002 |
| Version | 2.0 |
| Status | Logical model draft; not approved DDL |
| Depends on | PRD v2.0; Architecture v2.0; Decision Register |
| Build authorization | Not granted |

## 1. Data design rules

- Use opaque stable internal IDs as primary keys.
- Human-readable references are separate, unique, server-generated business identifiers.
- Use server-generated timestamps; derive business periods in WITA.
- Preserve history for identities, installation periods, claims, executions, memberships, schedule versions and audit.
- Do not duplicate mutable state across parent/child tables unless a measured read optimization requires an atomic consistency design.
- Do not use JSON as a substitute for relational fields that need validation, uniqueness, filtering, authorization, or reporting.
- All foreign keys and cross-entity invariants must be enforced by database constraints where possible and guarded server transactions otherwise.
- This logical dictionary is not permission to deploy DDL or migrate production data.

## 2. Logical entity map

Core relationships:
- Customer 1—N Work Locations.
- Customer 1—N GPS records and 1—N Dashcam records.
- Customer 1—N Tickets.
- Operational Ticket N—1 Work Location; Report Ticket has no Work Location.
- User 1—N location-scope history rows.
- Ticket 1—N claims, executions, events, attachments, verification history.
- Ticket 0—1 active Mobilization Batch membership at a time; membership history is retained.
- Mobilization Batch 1—N membership history and trip events.
- Report Schedule 1—N immutable schedule versions and generated period records.
- Command 1—1 durable receipt/tombstone identity.

No Ticket Group, Group Claim, Group lifecycle, Competency Matrix, or Vehicle Master entity is included in the MVP logical model.

## 3. Entity catalogue

| Entity | Purpose | Key relationships |
|---|---|---|
| customers | Customer identity and current contacts | Parent of Work Locations, GPS/Dashcam, Tickets |
| customer_code_history | Effective-dated Customer Code changes | Customer |
| customer_pic_history | Customer PIC1/PIC2 contact history | Customer |
| work_locations | Controlled Customer work destinations | Customer; scope grants; operational Tickets; Batches |
| users | Application user/profile and role | Claims, executions, events, verifier assignments, scopes |
| user_location_scopes | Effective-dated authorization to Work Locations | User + Work Location |
| gps_devices | GPS Master identity and current status | Customer; installation periods; Ticket evidence |
| dashcam_devices | Dashcam Master identity and current status | Customer; installation periods; Ticket evidence |
| device_installation_periods | Immutable installation/reinstallation history | GPS or Dashcam physical identity |
| device_dismantle_events | Dismantle transaction history | Device + Ticket |
| ticket_types | Controlled Ticket type catalogue | Tickets |
| tickets | Independent work item | Customer; optional Work Location; creator; selected verifier |
| ticket_claims | Claim/dispatch/release ownership history | Ticket; assigned user; acting user |
| ticket_executions | Start/end execution history | Ticket; Technician |
| ticket_events | Append-only Ticket lifecycle history | Ticket; actor; command receipt |
| ticket_work_details | Type-specific structured work data | Ticket |
| ticket_repair_actions | Repair outcome and parts selections | Ticket |
| mobilization_batches | One physical trip | Customer; Work Location; creator; PIC |
| mobilization_ticket_memberships | Optional Ticket-to-trip membership history | Batch + Ticket |
| mobilization_events | Trip milestones, PIC changes, cancellation/close | Batch; actor |
| attachments | Evidence/file metadata and integrity state | One owning entity; uploader |
| command_receipts | Idempotent command results and tombstones | Actor; device; entity |
| sync_cursors | Per-user/device authorized change cursor | User + device |
| report_schedules | Recurring Report Ticket configuration identity | Owner; Customer; selected verifier |
| report_schedule_versions | Append-only configuration snapshots | Schedule |
| report_schedule_periods | One generated/current period per schedule key | Schedule version; generated Ticket |
| audit_events | Security/admin/data-change audit | Actor; target entity |
| backup_runs | Backup and restore verification metadata | System operation |
| system_settings | Superuser-managed controlled settings | Actor/audit |

## 4. Core data dictionary

### 4.1 customers

| Field | Type | Required | Rule |
|---|---|---:|---|
| customer_id | TEXT | Yes | Opaque stable PK |
| customer_code | TEXT | Yes | Current unique code; normalized |
| customer_name | TEXT | Yes | Display name |
| status | TEXT | Yes | ACTIVE / INACTIVE / PENDING_VALIDATION |
| created_at / updated_at | timestamp | Yes | Server-generated |
| version | INTEGER | Yes | Optimistic concurrency |

Customer fields in current UI:
- Customer Name
- Customer Code
- Customer Location(s) through related Work Location rows
- Customer PIC1 Name and Phone (both mandatory)
- Customer PIC2 Name and Phone (optional as a pair; both mandatory if PIC2 is supplied)
- Active GPS Unit count (derived)
- Active Dashcam Unit count (derived)
- Dismantle history is a linked Dismantle transaction history; no combined history field in Customer Master.

Do not store active unit counts as user-editable values. Customer Code is immutable once created/used. An audited correction preserves the previous value; it is not an ordinary edit. PIC changes create customer_pic_history. Historical Ticket snapshots may preserve Customer Name/Code at creation if required for audit display.

### 4.2 work_locations

| Field | Type | Required | Rule |
|---|---|---:|---|
| work_location_id | TEXT | Yes | Opaque stable PK |
| customer_id | TEXT | Yes | FK customers |
| location_code | TEXT | Yes | Unique within Customer |
| location_name | TEXT | Yes | Controlled name |
| address_description | TEXT | No | Optional |
| status | TEXT | Yes | ACTIVE / INACTIVE |
| created_at / updated_at | timestamp | Yes | Server-generated |
| version | INTEGER | Yes | Optimistic concurrency |

Operational Ticket and Mobilization Batch must use a Work Location belonging to the same Customer. Report Ticket does not require Work Location. No free-text Work Location substitutes for a controlled ID in Operational Tickets.

### 4.3 users and user_location_scopes

users:
- user_id (PK)
- auth_subject (unique external identity subject)
- employee_number (optional; unique when present)
- display_name
- role: TECHNICIAN / SUPERVISOR / MANAGER / SUPERUSER
- status: ACTIVE / INACTIVE / SUSPENDED
- profile_photo_ref (optional)
- position_title (optional)
- join_date (optional)
- created_at, updated_at, version

User profile visible to self includes photo, employee number, title, assigned location, join date, and status. Do not store passwords or bearer tokens in this table.

user_location_scopes:
- scope_id (PK)
- user_id (FK)
- work_location_id (FK)
- valid_from
- valid_until (nullable)
- status
- granted_by (FK users)
- reason_code
- created_at

Authorization checks the effective scope at command time. Scope change must retain history. Do not infer cross-location access from role or team membership.

### 4.4 gps_devices

| Field | Type | Rule |
|---|---|---|
| gps_device_id | TEXT | PK |
| customer_id | TEXT | FK Customer |
| status | TEXT | ACTIVE / NONACTIVE / PENDING_VALIDATION |
| gps_type | TEXT | APM / UECO / U1 / A1 / OTHER |
| other_type_name | TEXT nullable | Required only for OTHER |
| vehicle_id | TEXT | Required free-text vehicle identifier |
| gps_unit_id | TEXT nullable | Optional |
| vehicle_type | TEXT nullable | Controlled/manual value per Master Data policy |
| installation_date | date | Required for installed device |
| imei | TEXT | Required and unique within IMEI field |
| serial_number | TEXT | Required and unique within SN field |
| unit_id | TEXT | Required and unique within Unit ID field |
| gsm_number | TEXT | Required and unique within GSM field |
| features | structured value | Approved feature catalogue or bounded structured field |
| lastcheck_date | date | Last maintenance date, else installation date |
| dismantle_date | date nullable | Blank while ACTIVE; required when NONACTIVE |
| created_at / updated_at | timestamp | Server-generated |
| version | INTEGER | Optimistic concurrency |

GPS has no Online/Offline connection status field.

### 4.5 dashcam_devices

| Field | Type | Rule |
|---|---|---|
| dashcam_device_id | TEXT | PK |
| customer_id | TEXT | FK Customer |
| status | TEXT | ACTIVE / NONACTIVE / PENDING_VALIDATION |
| dashcam_type | TEXT | JC371 / JC400 / AI DASH CAM / MINI AI DASH CAM / OTHER |
| other_type_name | TEXT nullable | Required only for OTHER |
| connection_status | TEXT | ONLINE / OFFLINE |
| vehicle_id | TEXT | Required free-text vehicle identifier |
| unit_id | TEXT nullable | Blank when OFFLINE |
| vehicle_type | TEXT nullable | Controlled/manual per policy |
| installation_date | date | Required for installed device |
| imei | TEXT | Required and unique |
| serial_number | TEXT nullable | Optional; unique if present |
| gsm_number | TEXT nullable | Optional; blank when Offline or Nonactive |
| memory_card | TEXT nullable | 64GB and approved capacities, or BY_CUSTOMER; final list to be frozen |
| channel_count | INTEGER nullable | Required if applicable to model |
| features | structured value | Approved feature catalogue or bounded structured field |
| lastcheck_date | date | Last maintenance date, else installation date |
| dismantle_date | date nullable | Blank while ACTIVE; required when NONACTIVE |
| created_at / updated_at | timestamp | Server-generated |
| version | INTEGER | Optimistic concurrency |

Constraints:
- OFFLINE → unit_id and gsm_number are blank.
- NONACTIVE → gsm_number blank and dismantle_date required.
- ACTIVE → dismantle_date blank.
- Exact memory card capacities beyond 64GB require the current owner-approved list before DDL freeze.

### 4.6 device_installation_periods

- installation_period_id (PK)
- device_type (GPS / DASHCAM)
- device_id (FK to the relevant physical device record)
- customer_id
- work_location_id (nullable if device master policy allows; must be resolved)
- vehicle_id
- installation_date
- dismantle_date (nullable while current period is active)
- source_ticket_id
- created_by
- created_at
- period_state

Same physical device reused after dismantle retains the device record and receives a new installation period. Identity uniqueness is enforced by same field type across active GPS and Dashcam records; dismantled identities may be reused after the active period ends, with old values retained in history. IMEI replacement due to a different physical device creates a new device record; old identity remains historical.

### 4.7 ticket_types and tickets

ticket_types:
- ticket_type_id (PK)
- type_code (unique)
- type_name
- category: OPERATIONAL / REPORT
- status

tickets:

| Field | Type | Required | Rule |
|---|---|---:|---|
| ticket_id | TEXT | Yes | Opaque stable PK |
| ticket_ref | TEXT | Online creation | Unique TPB-TKT-YYYY-NNNNNN |
| ticket_type_id | TEXT | Yes | FK ticket_types |
| customer_id | TEXT | Yes | FK customers; required for all current Ticket types |
| work_location_id | TEXT | Conditional | Required for operational; null for Report |
| vehicle_id | TEXT | Conditional | Required free text for operational; null for Report |
| priority | TEXT | Yes | Controlled priority; values to be frozen |
| status | TEXT | Yes | QUEUED / IN_PROGRESS / PENDING / AWAITING_VERIFICATION / REVISION / CLOSED / CANCELLED |
| summary | TEXT | Yes | Short work description |
| created_by | TEXT | Yes | FK users |
| verifier_user_id | TEXT | Yes | Selected Supervisor at creation |
| created_at / updated_at | timestamp | Yes | Server-generated |
| due_at | timestamp | No | Null until approved SLA |
| version | INTEGER | Yes | Increment on canonical mutation |
| pending_reason_code | TEXT | Conditional | Required for PENDING |
| revision_reason_code | TEXT | Conditional | Required for REVISION |
| closed_at / cancelled_at | timestamp | Conditional | Set only by corresponding transition |

Ticket-type constraints:
- Report: Customer required; Work Location and Vehicle ID not required and should be null unless a future explicit field is introduced.
- Operational: Customer, Work Location, Vehicle ID required.
- Operational Vehicle ID is free text; no Vehicle Master entity or validation in MVP.

### 4.8 ticket_claims

- claim_id (PK)
- ticket_id (FK)
- claim_mode (SELF_CLAIM / SUPERVISOR_DISPATCH)
- requested_by (FK users)
- assigned_to (FK users)
- assigned_by (FK users nullable)
- state (ACTIVE / RELEASED / SUPERSEDED)
- created_at / ended_at
- end_reason_code
- version

Invariant: at most one ACTIVE claim per Ticket. Claim does not change Ticket status. Submit Pending/Completion ends active execution and releases claim atomically.

### 4.9 ticket_executions

- execution_id (PK)
- ticket_id (FK)
- technician_id (FK users)
- started_by (FK users)
- started_at
- ended_at nullable
- end_reason_code nullable
- version

Invariant: at most one ACTIVE execution per Ticket. Active execution owner must match active claim assignee. Execution is the active work lock; do not create a separate legacy Processor Lock table.

### 4.10 ticket_work_details and ticket_repair_actions

ticket_work_details:
- work_detail_id (PK)
- ticket_id (FK)
- schema_version
- work_type_specific_fields (structured bounded columns or child tables)
- created_by / created_at
- updated_by / updated_at
- version

ticket_repair_actions:
- repair_action_id (PK)
- ticket_id (FK)
- action_code (one of approved repair outcomes)
- part_code nullable
- quantity nullable
- evidence_attachment_id nullable
- recorded_by
- recorded_at

Approved repair outcomes:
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

The detailed fields for old/new SN/IMEI/GSM, parts, and photos must be frozen in the Stage/Evidence Matrix before DDL freeze.

### 4.11 ticket_events

Append-only:
- ticket_event_id (PK)
- ticket_id (FK)
- event_type
- actor_user_id (FK or SYSTEM actor)
- occurred_at (server time)
- prior_status / new_status
- ticket_version
- command_id
- reason_code nullable
- metadata_json bounded

Do not duplicate an event on idempotent retry. Preserve actor, reason, version and correlation.

### 4.12 mobilization_batches

- batch_id (PK)
- batch_ref unique online reference TPB-BAT-YYYY-NNNNNN
- customer_id (FK)
- work_location_id (FK; same Customer)
- pic_user_id (FK users)
- status (OPEN / IN_PROGRESS / RETURNING / CLOSED / CANCELLED)
- created_by (FK users)
- created_at / updated_at
- started_at / returning_at / closed_at / cancelled_at nullable
- version
- cancellation_reason nullable

A Batch represents one physical trip for one Customer and exact Work Location. Creator is default PIC; Supervisor may designate/reassign PIC with audit. Team assignment is not included until the owner explicitly decides whether it is required.

### 4.13 mobilization_ticket_memberships

- membership_id (PK)
- batch_id (FK)
- ticket_id (FK)
- attached_by
- attached_at
- ended_by nullable
- ended_at nullable
- end_type nullable (DETACHED / BATCH_CLOSED / BATCH_CANCELLED)
- end_reason_code nullable
- version

Invariants:
- At most one active Batch membership per Ticket.
- Customer and exact Work Location must match.
- Add only while Batch OPEN/IN_PROGRESS.
- Membership is independent of claim.
- Batch close/cancel ends active membership but does not mutate Ticket status.
- A Report Ticket cannot join a physical Mobilization Batch.

### 4.14 mobilization_events

- mobilization_event_id (PK)
- batch_id (FK)
- event_type (BATCH_CREATED / STARTED / RETURN_STARTED / CLOSED / CANCELLED / PIC_CHANGED / EXCEPTION)
- actor_user_id (FK)
- occurred_at (server time)
- batch_version
- reason_code nullable
- metadata_json bounded

Trip evidence requirements remain unresolved; do not add GPS/odometer/photo fields by assumption.

### 4.15 attachments

- attachment_id (PK)
- owner_entity_type
- owner_entity_id
- category
- opaque_object_key unique
- content_sha256
- byte_size
- media_type
- uploaded_by
- created_at
- state (LOCAL_PENDING / UPLOADED / VERIFIED / REJECTED)
- metadata_json bounded

D1 stores metadata; private object storage stores bytes. Owner entity authorization is validated by the server. The client retains local bytes until the server confirms object integrity and canonical metadata.

### 4.16 command_receipts and sync_cursors

command_receipts:
- command_id (PK)
- actor_user_id
- device_id
- command_type
- entity_type / entity_id
- payload_hash
- result_code
- result_payload
- committed_at
- detail_expires_at
- permanent idempotency tombstone retained

Receipt detail retention is 30 days; permanent tombstone remains. Never expire detail while an unacknowledged legitimate retry may still occur; reconciliation rules must be designed around this constraint.

sync_cursors:
- cursor_id (PK)
- user_id
- device_id
- scope_key
- opaque_cursor
- updated_at

Cursor advances only after client durably applies changes. Client wall-clock time is not authoritative.

### 4.17 report_schedules, report_schedule_versions, report_schedule_periods

report_schedules:
- schedule_id (PK)
- schedule_name
- customer_id (FK)
- owner_user_id (Ticket Creator/owner)
- verifier_user_id (selected Supervisor)
- frequency (DAILY / WEEKLY / MONTHLY)
- status (ACTIVE / PAUSED / INACTIVE)
- current_version
- created_at / updated_at

report_schedule_versions:
- schedule_version_id (PK)
- schedule_id (FK)
- version_number
- immutable configuration snapshot
- created_by
- created_at
- effective_from

report_schedule_periods:
- period_id (PK)
- schedule_id (FK)
- schedule_version_id (FK)
- period_key (normalized WITA period)
- generated_ticket_id (FK tickets)
- generation_state
- generated_at
- unique(schedule_id, period_key)

Only current-period generation; no catch-up/backfill. Exact fields, report templates, lead time and weekly convention require approval.

### 4.18 audit_events, backup_runs, system_settings

audit_events:
- audit_event_id (PK)
- actor_user_id or SYSTEM actor
- action_code
- entity_type / entity_id
- occurred_at
- prior_version / new_version
- reason_code nullable
- command_id / correlation_id
- source
- bounded metadata

backup_runs:
- backup_run_id (PK)
- backup_type
- snapshot_at
- destination_ref
- checksum/manifest_ref
- state (STARTED / COMPLETED / RESTORE_VERIFIED / FAILED)
- verified_at
- verified_by
- measured_rpo / measured_rto

system_settings:
- setting_key (PK)
- typed setting value
- version
- updated_by Superuser
- updated_at
- reason/audit reference

## 5. Required database invariants

1. Ticket operational type → Work Location and Vehicle ID non-null.
2. Ticket Report type → Customer non-null; Work Location and Vehicle ID not required.
3. Ticket Work Location belongs to same Customer.
4. Batch Work Location belongs to same Customer.
5. Batch/Ticket Customer and exact Work Location match before membership.
6. Report Ticket cannot be attached to a Mobilization Batch.
7. At most one ACTIVE claim per Ticket.
8. At most one ACTIVE execution per Ticket.
9. Active execution Technician matches active claim assignee.
10. At most one active Batch membership per Ticket.
11. Batch can accept membership only in OPEN/IN_PROGRESS.
12. Ticket CLOSED only through authorized verification.
13. Batch close/cancel does not change Ticket status.
14. Stale version cannot overwrite newer canonical state.
15. Same command ID and payload hash is idempotent; different hash is rejected.
16. Official reference uniqueness is global and online allocated.
17. Device identity uniqueness is same-field-type across active GPS and Dashcam records.
18. Active device has blank dismantle date; nonactive device requires dismantle date.
19. Dashcam offline → Unit ID/GSM blank; nonactive → GSM blank.
20. Every consequential mutation has a matching immutable event/audit/receipt.

## 6. ERD freeze checklist

- [ ] Confirm whether device_installation_periods needs separate GPS/Dashcam FK or a normalized physical_devices supertype.
- [ ] Freeze GPS/Dashcam fields and controlled option lists.
- [ ] Freeze Customer PIC history and primary location policy.
- [ ] Freeze role cardinality and identity-provider mapping.
- [ ] Freeze Ticket type schema and work-stage fields.
- [ ] Freeze exact evidence metadata, size/type and retention policy.
- [ ] Freeze report schedule schema and period keys.
- [ ] Freeze audit and receipt retention schema.
- [ ] Validate D1 support for required constraints and transaction patterns.
- [ ] Run schema tests with synthetic data and concurrency cases.
- [ ] Ensure no Competency Matrix or Ticket Group tables remain in the current target model.

**End of Canonical Data Dictionary and ERD v2.0**


## Binding Master Data and Evidence Addendum (2026-12-24)

The [Master Data Final Specification v1.0](MASTER-DATA-FINAL-SPECIFICATION-v1.0.md) is authoritative where this v2.0 draft differs.

Corrections:
1. Remove the Customer field “Combined GPS/Dashcam dismantle history (derived)”. Dismantle history is a linked Dismantle transaction history, not a combined Customer Master field.
2. Customer Code is unique and immutable once used. PIC1 Name/Phone are mandatory. PIC2 is optional; if supplied, both name and phone are mandatory.
3. There is no Vehicle Master. Vehicle ID is required on Operational Tickets and device records, may repeat across Customers, and is not a unique identity. Same Customer + Vehicle ID allows at most one active GPS and one active Dashcam.
4. GPS SN, IMEI, Unit ID and GSM are mandatory and unique within their own field type. Dashcam IMEI is mandatory/unique; SN and GSM optional subject to status rules.
5. GPS types: APM, UECO, U1, A1, Other. Dashcam types: JC371, JC400, AI DASH CAM, MINI AI DASH CAM, Other. Dashcam memory-card options: 64GB, 128GB, 256GB, 512GB, 1TB, Other (analyst completion; verify compatibility before implementation).
6. Pending Validation is not eligible for Maintenance or Dismantle. Dismantle only from Active; creates linked Dismantle transaction; status becomes Nonactive. Lastcheck defaults to installation date if no maintenance exists.
7. Dashcam Offline has blank Unit ID and GSM; Nonactive has blank GSM. Active Dismantle Date is blank; Nonactive Dismantle Date is required.
8. Reinstallation creates a new immutable installation period. Moving to another Customer requires Dismantle then new installation.
9. Add the six-stage work/evidence and attachment rules from [Work Stage/Evidence v1.0](../workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md).
