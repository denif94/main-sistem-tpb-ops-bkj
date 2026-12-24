# Data Dictionary and ERD — PT TPB Operational Management System

| Metadata | Value |
|---|---|
| Document ID | PTTPB-DATA-001 |
| Version | 0.2 |
| Status | Logical data model baseline |
| Depends on | `/PRD.md`, Architecture Specification |
| Scope | Phase 1 |

## 1. Modelling Conventions

- All entities use immutable UUID/ULID primary keys unless a sequence key is explicitly required.
- Use `created_at`, `created_by`, `updated_at`, and `updated_by` where applicable.
- Store timestamps in UTC; render using Asia/Makassar (WITA).
- Store visible codes and historical snapshots separately from immutable IDs.
- Use foreign keys and database constraints for referential integrity.
- Use soft-delete/visibility fields only where explicitly required; never hard-delete operational history through the application.
- Money is not a Phase 1 core field; if later introduced, use fixed precision and IDR.
- Enumerations that Superuser may configure should use lookup/configuration tables rather than hard-coded application-only enums.

## 2. Entity Relationship Overview

```mermaid
erDiagram
  USERS ||--o{ USER_ASSIGNMENT_HISTORY : has
  USERS ||--o{ USER_DEVICE_SESSIONS : opens
  ROLES ||--o{ USER_ROLE_ASSIGNMENTS : assigned
  USERS ||--o{ USER_ROLE_ASSIGNMENTS : receives
  CUSTOMERS ||--o{ CUSTOMER_CODE_HISTORY : has
  CUSTOMERS ||--|{ CUSTOMER_LOCATIONS : contains
  CUSTOMERS ||--o{ CUSTOMER_CONTACT_HISTORY : has
  CUSTOMERS ||--o{ DEVICES : owns
  CUSTOMER_LOCATIONS ||--o{ DEVICE_LOCATION_ASSIGNMENTS : hosts
  DEVICES ||--o{ DEVICE_INSTALLATION_PERIODS : installed_in
  DEVICES ||--o{ DEVICE_IDENTITY_HISTORY : identity_changes
  DEVICES ||--o{ DISMANTLE_TRANSACTIONS : dismantled_by
  GPS_DEVICE_DETAILS ||--|| DEVICES : subtype
  DASHCAM_DEVICE_DETAILS ||--|| DEVICES : subtype
  TICKET_GROUPS ||--|{ TICKETS : contains
  TICKET_GROUPS ||--o{ GROUP_MOBILIZATION : records
  TICKETS ||--o{ TICKET_PROCESSOR_HISTORY : assigned
  TICKETS ||--o{ TICKET_STAGE_EVENTS : progresses
  TICKETS ||--o{ TICKET_EVIDENCE : has
  TICKETS ||--o{ TICKET_VERIFICATIONS : verified
  TICKETS ||--o{ TICKET_PENDING_HISTORY : pending
  TICKETS ||--o{ TICKET_REVISION_HISTORY : revised
  TICKETS ||--o{ TICKET_REPLACEMENT_ITEMS : documents
  USERS ||--o{ TICKET_PROCESSOR_HISTORY : processes
  USERS ||--o{ PIC_DELEGATIONS : delegates
  USERS ||--o{ TICKET_VERIFICATIONS : verifies
  TICKETS ||--o{ PROVISIONAL_REFERENCES : references
  USERS ||--o{ AUDIT_EVENTS : acts
  USERS ||--o{ NOTIFICATIONS : receives
  OFFLINE_SYNC_BATCHES ||--o{ OFFLINE_EVENTS : contains
  OFFLINE_EVENTS ||--o{ SYNC_CONFLICTS : may_create
  STORED_FILES ||--o{ TICKET_EVIDENCE : referenced_by
```

## 3. Identity and Access Entities

### 3.1 `users`
| Field | Type | Rules |
|---|---|---|
| user_id | UUID PK | Immutable |
| nik | VARCHAR | Required; protected personal data |
| username | VARCHAR(3) | Required; unique; last 3 digits of NIK |
| full_name | VARCHAR | Required |
| photo_file_id | UUID FK nullable | Private file reference |
| position_id | UUID FK | Current position |
| join_date | DATE | Required |
| account_status | ENUM | Active, Inactive |
| initial_password_change_required | BOOLEAN | True until changed |
| password_hash | VARCHAR | Never expose via API |
| created_at / updated_at | TIMESTAMP | Audit timestamps |

### 3.2 `roles`, `permissions`, `user_role_assignments`, `role_permissions`
- `roles(role_id, role_code, role_name, is_system_role, active)`; system roles exactly Technician, Supervisor, Manager, Superuser.
- `permissions(permission_id, permission_code, description, module, action)`; examples: ticket.create, ticket.view, ticket.claim, ticket.manage, ticket.verify, master.customer.validate, master.device.update, account.manage, report.export.
- `role_permissions(role_id, permission_id, effect)`; default deny.
- `user_role_assignments(assignment_id, user_id, role_id, effective_from, effective_to, assigned_by)`.
- Permission grants are configured through role_permissions with default deny. Per-user permission override records are not part of the MVP baseline. Effective-dated user location/assignment scope is stored separately in user_assignment_history.

### 3.3 `user_assignment_history`
Fields: `assignment_history_id PK, user_id FK, position_id FK, location_id FK nullable, effective_from, effective_to, changed_by FK, reason, created_at`. Preserve every old/new assignment period.

### 3.4 Sessions
- `user_device_sessions(session_id PK, user_id FK, device_id, session_status, created_at, last_seen_at, revoked_at)`.
- Enforce at most one active session per user.
- `login_history(login_id PK, user_id FK, event_type, event_at, device_id, source_ip_hash nullable, outcome)`.

## 4. Customer and Location Entities

### 4.1 `customers`
Fields:
- `customer_id PK`
- `customer_name` required
- `current_customer_code` required and unique among current codes
- `status`: Pending Validation, Active, Inactive
- `primary_location_id FK nullable until validated`
- `created_at/by, validated_at/by, updated_at/by`

Constraints:
- Active Customer must have one valid Primary Location.
- Customer Code changes do not mutate historical Ticket snapshots.
- Customer active GPS/Dashcam counts are derived, not stored as editable values.

### 4.2 `customer_code_history`
`customer_code_history_id PK, customer_id FK, customer_code, valid_from, valid_to, is_current, changed_by`. Unique current code; historical code remains searchable.

### 4.3 `customer_locations`
`location_id PK, customer_id FK, location_code, location_name, address_description nullable, status, is_primary, effective_from, effective_to`.
- Unique `(customer_id, location_code)`.
- Exactly one Primary Location for each Active Customer.
- Location Code is not globally unique.

### 4.4 `customer_contact_history`
`contact_history_id PK, customer_id FK, pic1_name, pic1_phone, pic2_name nullable, pic2_phone nullable, valid_from, valid_to, changed_by`.
- PIC1 name/phone required.
- PIC2 phone required when PIC2 name is present.

## 5. Device Entities

### 5.1 `devices` — Shared Device Identity
Fields:
- `device_id PK`
- `device_category`: GPS, DASHCAM
- `customer_id FK`
- `status`: Active, Nonactive, Pending Validation
- `vehicle_id` required
- `vehicle_type`
- `installation_date` or current installation period reference
- `lastcheck_date` derived from latest maintenance Ticket, else installation date
- `dismantle_date` nullable; blank for Active, mandatory for Nonactive
- `created_at/by, validated_at/by, updated_at/by`

### 5.2 `gps_device_details`
`device_id PK/FK, gps_type, unit_id, imei required, serial_number nullable, gsm_number nullable, features`.
GPS type options: APM, UECO, U1, A1, Other. Other requires custom type label. No online/offline field.

### 5.3 `dashcam_device_details`
`device_id PK/FK, dashcam_type, connection_status, unit_id nullable, imei required, serial_number nullable, gsm_number nullable, memory_card, channel_count, features`.
- Types: JC371, JC400, AI DASH CAM, MINI AI DASH CAM, Other.
- Offline requires Unit ID and GSM blank.
- Nonactive requires GSM blank.
- Memory Card options: 64GB–1TB or By Customer.

### 5.4 `device_identity_registry`
`identity_id PK, device_id FK, identity_type, identity_value, valid_from, valid_to, is_current, recorded_by`.
- Identity types: IMEI, SN, UNIT_ID, GSM.
- Unique active identity by `(identity_type, normalized_identity_value)` across GPS and Dashcam.
- Do not compare unlike identity types.
- Identity can be reused only after previous device is Nonactive and identity period is closed.
- Database implementation must handle nullable/optional identities and concurrent writes.

### 5.5 `device_installation_periods`
`installation_period_id PK, device_id FK, customer_id FK, location_id FK, vehicle_id, installation_date, dismantle_date nullable, opened_by, closed_by nullable, status`.
- One open period per physical device.
- Reinstallation creates a new period on same device record.
- Customer/vehicle movement requires prior Dismantle closure.
- Location-only movement may create a Location Assignment event without closing installation period.

### 5.6 `device_location_assignment_history`
`location_assignment_id PK, device_id FK, old_location_id FK, new_location_id FK, effective_at, approved_by FK, reason`.

### 5.7 `dismantle_transactions`
`dismantle_id PK, device_id FK, installation_period_id FK, ticket_id FK, dismantle_date, customer_id_snapshot, vehicle_id_snapshot, performed_by, created_at`.
Only Active device with an open Installation Period can be dismantled. Dismantle closes the period and sets device Nonactive.

## 6. Ticketing Entities

### 6.1 `ticket_groups`
Fields:
- `ticket_group_id PK`
- `ticket_group_number` unique
- `customer_id FK nullable`
- `customer_code_snapshot nullable`
- `location_id FK nullable`
- `location_code_snapshot nullable`
- `primary_workflow_type` required; one homogeneous workflow type per Group in MVP
- `customer_wo_reference nullable`
- `main_pic_user_id FK`
- `group_lifecycle_state`: Active, Operationally Completed, Fully Closed
- `soft_deleted_at/by nullable`
- `created_at/by`

### 6.2 `tickets`
Fields:
- `ticket_id PK`
- `ticket_number` unique
- `ticket_group_id FK`
- `customer_id FK nullable until provisional resolution`
- `customer_name_snapshot`
- `location_id FK nullable until provisional resolution`
- `location_code_snapshot`
- `vehicle_id` and `vehicle_id_snapshot`
- `license_plate nullable`
- `work_type`: Installation, Maintenance, Dismantle, Feature Addition, Report
- `maintenance_type nullable`: Preventive, Unplanned
- `unplanned_reason nullable`
- `device_category nullable`: GPS, Dashcam, Other (Feature Addition is not a device category)
- `device_id FK nullable`
- `planned_date nullable`
- `ticket_status`: Queued, In Progress, Pending, Revision, Awaiting Verification, Closed, Cancelled
- `current_processor_user_id FK nullable` (projection; lock table authoritative)
- `current_server_version`
- `closed_at nullable`
- `cancelled_at/by/reason nullable`
- `soft_deleted_at/by nullable`
- `created_at/by, updated_at/by`

### 6.3 `ticket_number_sequences` and `group_number_sequences`
- Ticket reference is opaque, globally unique, system-generated, and independent of provisional Customer/Location; internal immutable ticket_id is authoritative.
- Group reference is opaque, globally unique, system-generated, and independent of provisional Customer/Location; internal immutable ticket_group_id is authoritative.
- Never use a client-generated number as authoritative.
- Sequence changes and Ticket/Group insertion must be in one transaction.

### 6.4 `ticket_processor_history` and `ticket_locks`
- `ticket_processor_history(history_id PK, ticket_id FK, processor_user_id FK, action, from_user_id nullable, to_user_id nullable, reason, actor_user_id, occurred_at, source)`.
- `ticket_locks(lock_id PK, ticket_id FK unique active, processor_user_id FK, acquired_at, released_at nullable, lock_status)`.
- Enforce at most one active lock per Ticket.
- Batch Claim is represented separately from per-Ticket work locks.

### 6.5 `ticket_batches` and `ticket_batch_items`
- `ticket_batches(batch_id PK, ticket_group_id FK, claimed_by FK, claimed_at, released_at, status)`.
- `ticket_batch_items(batch_item_id PK, batch_id FK, ticket_id FK, selected_for_rework, item_state)`.
- One active batch ownership per Group.
- Batch membership may include Closed/Awaiting Verification for visibility, but those Tickets remain read-only and cannot be restarted by Technician.

## 7. Workflow and Evidence Entities

### 7.1 `workflow_stage_definitions`
`stage_id PK, stage_code, stage_name, scope_level, sequence_no, evidence_required, active`.
Eight stages are configured from PRD. Initial and return mobilization are Group-level. Exact allocation of remaining stage scopes must be finalized before schema migration.

### 7.2 `ticket_stage_events`
`stage_event_id PK, ticket_id FK nullable, ticket_group_id FK nullable, stage_id FK, actor_user_id FK, occurred_at_client, received_at_server, source, event_id UUID unique, stage_status, notes`.
Exactly one of Ticket or Group reference is populated according to stage scope. Client event ID is idempotency key.

### 7.3 `group_mobilization`
`mobilization_id PK, ticket_group_id FK, mobilization_type (INITIAL/RETURN), stage_state, recorded_by, recorded_at`.
Group-level evidence references are stored separately.

### 7.4 `ticket_job_documentation`
`job_documentation_id PK, ticket_id FK, repair_action_id FK nullable, replacement_selected, no_replacement_selected, notes`.
- Require explicit No Replacement or Replacement Parts outcome for Maintenance.
- Repair Action must come from configured list except Other.

### 7.5 `repair_actions`
`repair_action_id PK, action_code, label, active, sort_order`.

### 7.6 `ticket_replacement_items`
`replacement_item_id PK, ticket_id FK, component_type (MODULE/GSM/OTHER), old_identity_value, new_identity_value, evidence requirements, recorded_by`.
- Module requires old/new SN or IMEI evidence as applicable.
- GSM requires old/new GSM evidence.
- Keep identity values as evidence/history; Superuser separately applies approved changes to Master Data.

### 7.7 `stored_files`
`file_id PK, storage_key, mime_type, size_bytes, width, height, checksum, uploaded_by, uploaded_at, retention_until, archive_status, archive_key nullable, visibility`.
- JPEG; <=1 MB; <=960×960.
- Private object storage.
- No public permanent evidence URL.

### 7.8 `ticket_evidence`
`ticket_evidence_id PK, ticket_id FK nullable, ticket_group_id FK nullable, stage_event_id FK nullable, file_id FK, evidence_type, label, captured_at_client, uploaded_at_server, source, supersedes_evidence_id nullable`.
A Superuser replacement photo is an additional evidence record; preserve original reference.

## 8. Pending, Revision, Verification, and Delegation

- `ticket_pending_history(pending_id PK, ticket_id FK, reason_code, other_description nullable, set_by, set_at, resumed_at nullable)`.
- `ticket_revision_history(revision_id PK, ticket_id FK, verifier_user_id, reason, created_at, resolved_at nullable)`.
- `ticket_revision_items(revision_item_id PK, revision_id FK, stage_id FK nullable, evidence_id FK nullable, requirement_code, resolution_status)`.
- `ticket_verifications(verification_id PK, ticket_id FK, verifier_user_id FK, decision (CLOSE/REVISION), reason, decided_at, is_self_verification)`.
- `pic_delegations(delegation_id PK, ticket_group_id FK, main_pic_user_id FK, substitute_user_id FK, effective_from, effective_to nullable, ended_at nullable, changed_by, reason)`.
- `ticket_verifier_assignments(assignment_id PK, ticket_id FK, substitute_user_id FK, effective_from, effective_to nullable, changed_by, reason)`.
Preserve original main PIC and all delegation history.

## 9. Provisional References and Group Movement

- `provisional_references(provisional_id PK, entity_type, raw_value, normalized_value, ticket_id FK nullable, ticket_group_id FK nullable, resolution_status, resolved_entity_id nullable, resolved_by nullable, resolved_at nullable)`.
- `ticket_group_transfer_history(transfer_id PK, ticket_id FK, old_group_id FK, new_group_id FK, old_pic_user_id FK, new_pic_user_id FK, actor_user_id FK, reason, occurred_at)`.
Ticket transfer constraints: Customer remains same; Location and Work Type may differ; Ticket Number unchanged; destination Group PIC applies; old/new Group and PIC are audited.

## 10. Cancellation, Visibility, Notifications, Audit

- `ticket_cancellation_events(cancellation_id PK, ticket_id FK, actor_user_id FK, reason, occurred_at)`.
- `group_cancellation_events(group_cancellation_id PK, ticket_group_id FK, actor_user_id FK, reason, occurred_at)`.
- `group_cancellation_items(item_id PK, group_cancellation_id FK, ticket_id FK, previous_status, outcome)`.
- `entity_visibility_events(visibility_event_id PK, entity_type, entity_id, action (SOFT_DELETE/RESTORE), actor_user_id, reason, occurred_at)`.
- `notifications(notification_id PK, recipient_user_id FK, notification_type, entity_type, entity_id, created_at, read_at nullable, archived_at nullable)`.
- `audit_events(audit_id PK, actor_user_id nullable, action, entity_type, entity_id, old_values JSON, new_values JSON, reason nullable, source, occurred_at, correlation_id, sync_event_id nullable)`.
Audit records are append-only.

## 11. Offline Sync and Conflict Entities

- `offline_sync_batches(sync_batch_id PK, user_id FK, device_id, started_at, completed_at nullable, result)`.
- `offline_events(event_id UUID PK, sync_batch_id FK, actor_user_id FK, entity_type, entity_id, event_type, client_created_at, received_at, base_server_version, payload JSON, payload_hash, processing_status, result_code)`.
- `sync_conflicts(conflict_id PK, event_id FK, entity_type, entity_id, server_version, client_version, conflict_type, resolution_status, resolved_by nullable, resolution_reason nullable, resolved_at nullable)`.
Use event ID uniqueness to guarantee idempotency. Preserve both conflicting versions until reconciliation.

## 12. Backup, Retention, and Configuration

- `photo_archive_jobs(archive_job_id PK, period_start, period_end, status, started_at, completed_at, integrity_verified_at nullable, error nullable)`.
- `photo_archive_items(archive_item_id PK, archive_job_id FK, file_id FK, source_key, archive_key, checksum, verification_status)`.
- `backup_jobs(backup_job_id PK, backup_type, started_at, completed_at, status, storage_location, checksum, error nullable)`.
- `backup_recovery_requests(recovery_id PK, requested_by, approved_by, executed_by, source_backup_id, target_description, status, started_at, completed_at, validation_result)`.
- `backup_restore_tests(test_id PK, tested_at, operator_id, backup_id, result, findings)`.
- `system_configurations(config_id PK, config_key unique, config_value JSON, effective_from, updated_by, updated_at)`.
- `system_config_history(config_history_id PK, config_id FK, old_value JSON, new_value JSON, changed_by, changed_at, reason)`.
- `user_location_access(access_id PK, user_id FK, location_id FK, access_type, effective_from, effective_to nullable, granted_by)`.

## 13. Derived Data — Do Not Store as Editable Counters

- Active GPS Units = count of validated Active GPS devices for Customer.
- Active Dashcam Units = count of validated Active Dashcam devices for Customer.
- Dismantled history = joined view of Dismantle Transactions and device identity/installation history.
- Lastcheck = latest qualifying maintenance Ticket date; otherwise current Installation Date.
- Group lifecycle = derived from Ticket statuses and Group return mobilization.
- Current Processor = active Ticket Lock projection.
- Effective verifier = main PIC + applicable Group/Ticket delegation.

## 14. Database Constraints and Indexes

Required:
- Unique current Customer Code.
- Unique `(customer_id, location_code)`.
- One Primary Location per Active Customer.
- Unique Ticket Number.
- Unique Ticket reference.
- Unique Group Number.
- Unique Group reference.
- One active Processor Lock per Ticket.
- One active Batch per Group.
- One open Installation Period per Device.
- Unique active identity by `(identity_type, normalized_identity_value)`.
- Valid device status/dismantle date combinations.
- Dashcam Offline implies Unit ID and GSM null.
- Dashcam Nonactive implies GSM null.
- Pending reason required.
- Revision reason required.
- Cancellation reason required.
- Soft Delete In Progress requires lock release.
- Audit and offline event IDs unique.

Recommended indexes:
- Ticket queue by status, location, created_at.
- Ticket search by number, customer snapshot, vehicle ID, plate, GPS/Dashcam ID.
- Tickets by Group and Processor.
- Devices by Customer, Vehicle ID, status, IMEI, SN, Unit ID, GSM.
- Provisional references by resolution status and normalized value.
- Offline events by sync batch, actor, processing status.
- Audit by entity/time and actor/time.
- Evidence by Ticket/Group and retention state.

## 15. Cardinality Decisions and Explicit Open Items

**Locked:** one Ticket per vehicle/work item; one main PIC per Group; one active Processor per Ticket; one physical device installed on one Customer at a time; one open installation period per device.

**Open before physical schema migration:**
1. Closed by owner: one Ticket targets exactly one physical device. Different device categories on the same vehicle require separate Tickets.
2. Closed: use the authoritative Group/Ticket scope in `docs/workflow/STAGE-DICTIONARY.md`.
3. Closed: Ticket Group may be created with provisional Customer/Location references; opaque stable Group reference is issued independently of validation.
4. Confirm precise type and allowed values for Features, Vehicle Type, Channel Count, Memory Card range, and configurable Repair Actions.
5. Decide whether identity values are normalized case-insensitively and how phone/GSM formatting is canonicalized.

**End of Data Dictionary and ERD**


## 16. Owner Decision Update — Reference IDs, Device Identity, and Photo Archive

### Ticket and Group references
- ticket_id and ticket_group_id are immutable internal primary keys.
- Human-readable Ticket and Group references are opaque, globally unique, system-generated, and stable after issuance.
- Reference generation must not depend on validated Customer Code or Location Code.
- A Ticket/Group may be created while Customer and/or Location references remain provisional.
- Keep provisional raw input, normalized search value, resolution status, resolved entity, resolver, timestamp, and before/after snapshots. Never silently replace original provisional input.
- After resolution, link to official Customer/Location IDs while preserving provisional input and audit history. No renumbering is required.

### Device cardinality and identity
- Exactly one physical device per Ticket. Different device categories on the same vehicle require separate Tickets, even when grouped under one Customer request.
- device_id remains the immutable technical database primary key.
- IMEI is mandatory and is the primary business identifier for both GPS and Dashcam.
- Preserve the previously approved uniqueness rule: IMEI, SN, GSM, and Unit ID are each unique by same identity type across all Active GPS and Dashcam devices. SN/GSM/Unit ID are optional; blank/N/A is stored as NULL, not a literal identity value.
- Identity history remains temporal. Reuse is allowed only after the prior device record is Nonactive and its identity period is closed, subject to same-type active uniqueness.
- A changed IMEI creates a new device identity record when the physical device/module is replaced; retain the old record and history.

### Draft Ticket editing
- Before submission: only Ticket Creator may edit the draft.
- After submission: only effective PIC or Superuser may edit Ticket fields.
- Submitted edits require reason, version increment, before/after values, actor, timestamp, and audit event. Editing must not bypass status transitions, Processor Lock, evidence validation, or immutable historical snapshots.

---

## 16. Report Ticket and Recurring Schedule Entities

Normative Report Ticket rules: docs/workflow/REPORT-TICKET-SPECIFICATION.md.

- ticket_groups.primary_workflow_type constrains all member Tickets to one workflow type in MVP. Customer/Location references and snapshots are nullable.
- tickets.work_type adds REPORT. Report Ticket may have null Customer, Location, Vehicle, Device, and device category.
- report_ticket_details(ticket_id PK/FK, report_title, request_source, requestor_name, requestor_contact nullable, request_evidence_refs JSON nullable, report_type, period_start, period_end, report_description nullable, request_date, target_completion_date nullable, creator_user_id FK, schedule_id FK nullable, schedule_version_id FK nullable, schedule_snapshot JSON nullable).
- Request Source: WHATSAPP, VERBAL, EMAIL. Report Type: DAILY, WEEKLY, MONTHLY, CUSTOM. Requestor is a manual snapshot, not Customer PIC FK or app account. PIC is not duplicated in this detail table: use the common Ticket Group main_pic_user_id and effective delegation.
- Period: DAILY start=end; WEEKLY Monday–Sunday; MONTHLY full calendar month; CUSTOM explicit range. Use WITA; description required for CUSTOM.
- report_progress_events(progress_event_id PK, ticket_id FK, stage_code, notes, actor_user_id FK, occurred_at, source, event_id UUID unique); stage_code only START_WORK, DOCUMENTATION, COMPLETE_WORK.
- report_outputs(output_id PK, ticket_id FK, output_type, file_id FK nullable, external_url nullable, is_final, uploaded_by, created_at, checksum nullable). Exactly one of file_id/external_url is populated; final output required before completion.
- report_schedules(schedule_id PK, schedule_name, current_version_id FK, status, created_by, created_at, updated_at).
- report_schedule_versions(schedule_version_id PK, schedule_id FK, version_no, report_type, title_template, frequency, lead_time_days, start_date, end_date nullable, requestor_name, requestor_contact nullable, request_source, report_scope JSON, pic_user_id FK, default_processor_user_id FK nullable, weekdays JSON nullable, created_by, created_at, change_reason).
- report_schedule_runs(run_id PK, schedule_id FK, schedule_version_id FK, period_start, period_end, generation_key UNIQUE, run_status, attempt_count, generated_ticket_id FK nullable, started_at, completed_at nullable, error_code nullable, catchup_flag).
- Daily weekdays are non-empty ISO integers 1–7; default [1,2,3,4,5]. Weekly/Monthly weekdays are null. Unique generation_key derives from schedule_id + normalized period.
- Generated Tickets snapshot schedule version/config. Edits never mutate issued Tickets. Pause/deactivation preserves versions, runs, and Tickets. Catch-up is bounded/idempotent.
- All four roles may create Report Tickets. Standard export permission is separate. Schedule/reference allocation must be atomic or safely idempotent.
