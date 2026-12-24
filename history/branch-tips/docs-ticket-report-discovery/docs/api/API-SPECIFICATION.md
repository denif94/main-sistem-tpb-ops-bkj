# API Specification — PT TPB Operational Management System

| Metadata | Value |
|---|---|
| Document ID | PTTPB-API-001 |
| Version | 1.0 |
| Status | Technical implementation baseline |
| Depends on | PRD.md v1.1; Architecture v0.2; Data Dictionary v0.2; Permission Matrix v0.2; State Transaction v0.2; Stage Dictionary v1.0; Free-Tier Cost Constraints v1.0 |
| API style | Versioned HTTPS JSON API |
| Base path | /api/v1 |
| Timezone | Asia/Makassar (WITA) |
| Recurring service cost | Rp0 mandatory |

## 1. Purpose and Normative Rules

This document defines the backend API contract for Phase 1: Master Data and Ticketing & Monitoring. It translates approved product and workflow rules into operations, validation behavior, and transaction boundaries.

Normative terms MUST, MUST NOT, SHOULD, and MAY have their usual requirements meaning.

- The server is authoritative for identity, permissions, official Master Data, Ticket status, ownership, locks, verification, cancellation, and audit.
- Every protected endpoint MUST authenticate the caller and enforce authorization server-side. UI visibility is never authorization.
- Every write MUST validate entity state and data scope again inside the transaction.
- Critical writes MUST be atomic and append audit events in the same transaction.
- Mutations MUST be idempotent where retries can occur. A retry of the same logical action MUST reuse the same idempotency key.
- API MUST never expose password hashes, session secrets, encryption keys, or private object-storage credentials.
- Store timestamps as UTC instants; return ISO 8601. UI displays WITA.
- Human-readable Ticket and Ticket Group references are opaque, immutable, globally unique references. Internal IDs remain authoritative.
- Breaking API changes require a new major version path. Additive optional fields are backward-compatible.

## 2. Transport, Payload, and Common Headers

- HTTPS only; JSON request/response bodies, UTF-8.
- Maximum JSON request body 256 KB by default, excluding separately uploaded photo bytes.
- Photo bytes are not embedded as base64 in Ticket JSON; use short-lived upload authorization.
- Authenticated requests include Authorization Bearer token, X-Request-Id UUID, X-Client-Version, and X-Device-Id.
- State-changing requests include Idempotency-Key UUID.
- Sync events include immutable event_id, base_server_version, and client-created timestamp.
- Responses include request_id; mutations return resulting entity version and audit/event reference where applicable.
- Pagination is 1-based; default page_size 10, maximum 100 unless endpoint is stricter.
- Search is bounded and limited to indexed fields.

## 3. Common Response and Error Contract

Success envelope contains data and meta with request_id, server_time, and entity_version. Error envelope contains error.code, error.message, optional field-level details, and meta.request_id.

HTTP semantics:
- 400 malformed request; 401 unauthenticated/expired session; 403 forbidden; 404 nonexistent or inaccessible entity; 409 state/version/uniqueness conflict; 413 payload too large; 422 business validation failed; 429 quota/rate limit; 500 unexpected server error; 503 temporary service/quota unavailability.
- Stable machine-readable error codes are mandatory. Never return stack traces or database internals.
- Core codes: VALIDATION_FAILED, PERMISSION_DENIED, SCOPE_DENIED, INVALID_STATE_TRANSITION, ENTITY_VERSION_CONFLICT, DUPLICATE_IDENTITY, LOCK_REQUIRED, LOCK_NOT_OWNED, LOCK_ACKNOWLEDGEMENT_MISSING, IDEMPOTENCY_KEY_REUSED, QUOTA_LIMIT_REACHED, PHOTO_REQUIREMENTS_NOT_MET, PROVISIONAL_REFERENCE_UNRESOLVED, GROUP_BATCH_INCOMPLETE, ARCHIVED_FILE_REQUIRES_RESTORE.

## 4. Authentication and Account Endpoints

| Method & path | Purpose | Access |
|---|---|---|
| POST /auth/login | Authenticate and establish one active device session | Active users |
| POST /auth/refresh | Rotate/refresh session | Active session |
| POST /auth/logout | Revoke session; warn if unsynced offline data exists | Current user |
| GET /auth/me | Own profile, role, effective scope, permissions, session state | Authenticated |
| POST /auth/change-password | Change own password | Authenticated |
| GET /auth/sessions | View own session/device status | Authenticated |
| POST /auth/sessions/revoke | Revoke own session; Superuser may revoke another | Conditional |
| GET /admin/users | List accounts | Superuser |
| POST /admin/users | Create account | Superuser |
| GET /admin/users/{user_id} | Read account and assignment history | Superuser |
| PATCH /admin/users/{user_id} | Edit permitted account/assignment fields | Superuser |
| POST /admin/users/{user_id}/deactivate | Effective-dated deactivation and lock release | Superuser |
| POST /admin/users/{user_id}/activate | Activate eligible account | Superuser |
| POST /admin/users/{user_id}/password-reset | Reset password; never reveal existing plaintext | Superuser |
| GET /admin/roles | Read four roles and configured permissions | Superuser |
| PUT /admin/roles/{role_id}/permissions | Replace role permission set atomically | Superuser |
| PUT /admin/users/{user_id}/locations | Set effective-dated location scope | Superuser |

Account rules:
- Four roles only: Technician, Supervisor, Manager, Superuser. No Technical Operator account.
- Individual accounts; one active device session per account.
- Username and initial-password conventions are enforced at setup; initial password change required.
- Secure password hashes only; Superuser cannot read plaintext.
- Primary and Backup Superusers have identical permissions; distinction is operational protocol, not role hierarchy.
- Technical assistance uses an authenticated Superuser account under direct in-person Superuser supervision. Record assisting-person metadata in audit; never share credentials.
- User-specific permission overrides are not included in this API baseline. Role permissions and effective location/data scope are separate.

## 5. Master Data Endpoints

### 5.1 Customer and Location

| Method & path | Purpose |
|---|---|
| GET /master/customers | Search by Name/current or historical Code |
| POST /master/customers/provisional-references | Record unmatched Customer input |
| GET /master/customers/{customer_id} | Read Customer and history |
| POST /master/customers | Create Customer as Pending Validation |
| PATCH /master/customers/{customer_id} | Edit with version check and audit |
| POST /master/customers/{customer_id}/validate | Validate/activate Customer |
| POST /master/customers/{customer_id}/deactivate | Deactivate if no active device remains |
| POST /master/customers/{customer_id}/reactivate | Reactivate eligible Customer |
| GET /master/customers/{customer_id}/locations | List Locations |
| POST /master/customers/{customer_id}/locations | Add Location |
| PATCH /master/locations/{location_id} | Edit Location |
| POST /master/locations/{location_id}/set-primary | Set Primary Location |
| POST /master/locations/{location_id}/deactivation-request | Request deactivation |
| POST /master/locations/{location_id}/approve-deactivation | Approve after devices moved |

Rules:
- Customer Code is unique among current codes; old codes remain searchable as history/aliases.
- Location Code is unique within Customer.
- Exactly one Primary Location per Active Customer.
- At least one Customer PIC; PIC1 name and phone mandatory.
- Unmatched inputs remain provisional and do not create official Master Data automatically.
- Provisional resolution stores raw input, normalized search value, resolution status, resolved entity, resolver, timestamp, and before/after snapshots. Existing Ticket references are never renumbered.

### 5.2 GPS, Dashcam, Identity, Installation, and Dismantle

| Method & path | Purpose |
|---|---|
| GET /master/devices | Search by Customer, Vehicle ID, type, status, IMEI, SN, Unit ID, GSM |
| GET /master/devices/{device_id} | Read device, identity and installation history |
| POST /master/devices/provisional-references | Record unmatched device input tied to Ticket |
| POST /master/gps | Create GPS record under Superuser workflow |
| POST /master/dashcams | Create Dashcam record under Superuser workflow |
| PATCH /master/devices/{device_id} | Update official device data |
| POST /master/devices/{device_id}/validate | Validate Pending Validation device |
| POST /master/devices/{device_id}/install | Create new Installation Period |
| POST /master/devices/{device_id}/dismantle | Dismantle Active device through linked Ticket |
| GET /master/devices/{device_id}/identity-history | Read identity history |
| GET /master/dismantles | Combined GPS/Dashcam dismantle history |

Rules:
- IMEI is mandatory primary business identifier; immutable internal device_id is technical primary key.
- IMEI, SN, Unit ID, GSM are unique by same identity type across Active GPS and Dashcam. Optional identities are NULL when absent, never placeholder strings.
- Pending Validation devices cannot be maintained or dismantled.
- Active device has blank Dismantle Date; Nonactive device requires Dismantle Date.
- Dashcam Offline requires Unit ID and GSM blank. Nonactive Dashcam requires GSM blank.
- Only Superuser may change official Active GPS/Dashcam Master Data.
- Technician installation creates only provisional Ticket, Customer, Installation Date, Vehicle ID data; Superuser enters remaining device data from evidence and validates.
- Dismantle closes an Installation Period; reinstallation reuses the same device record and creates a new period. Replacement that changes IMEI creates a new device record and retains old history.
- Location reassignment without physical dismantle creates Location Assignment History only.

## 6. Ticket and Ticket Group Endpoints

| Method & path | Purpose | Access |
|---|---|---|
| GET /tickets | Queue/search with status, location, work type, customer, processor, PIC filters | Authorized users |
| POST /tickets | Create one Ticket online | Active user with create permission |
| GET /tickets/{ticket_id} | Read Ticket and authorized history | Authorized users |
| PATCH /tickets/{ticket_id} | Edit Draft by Creator; submitted Ticket by effective PIC or Superuser | Conditional |
| POST /tickets/{ticket_id}/submit | Submit Draft to Queued | Creator; online |
| GET /ticket-groups | Search/list Groups | Authorized users |
| POST /ticket-groups | Create Group online | Authorized users |
| GET /ticket-groups/{group_id} | Read Group, Tickets, PIC, stages and lifecycle | Authorized users |
| PATCH /ticket-groups/{group_id} | Edit permitted Group fields/PIC | Conditional |
| POST /ticket-groups/{group_id}/batch-claim | Claim entire Group batch online | User with Claim and scope |
| POST /ticket-groups/{group_id}/batch-release | Release batch online | Current owner / Superuser |
| POST /tickets/{ticket_id}/release | Release individual lock online | Current Processor / Superuser |
| POST /tickets/{ticket_id}/transfer | Transfer ownership online | Superuser |
| POST /tickets/{ticket_id}/pending | Set Pending with reason | Processor / authorized Superuser |
| POST /tickets/{ticket_id}/move-group | Move Pending Ticket to eligible Group | PIC with authority / Superuser |
| POST /tickets/{ticket_id}/cancel | Cancel one Ticket with reason | Superuser |
| POST /ticket-groups/{group_id}/cancel | Atomically cancel eligible Group Tickets | Superuser |
| POST /tickets/{ticket_id}/soft-delete | Hide Ticket from normal views | Superuser |
| POST /ticket-groups/{group_id}/soft-delete | Hide all Group Tickets | Superuser |
| POST /tickets/{ticket_id}/restore | Restore original visibility/status | Superuser |

Rules:
- Exactly one physical device per Ticket. GPS and Dashcam work on the same vehicle require separate Tickets.
- Ticket Group groups related Tickets from one Customer request; it is not the official Customer Work Order.
- One main PIC per Group; Tickets inherit it. Substitute verifier may be Group- or Ticket-specific.
- Draft editable only by Creator. Submitted Ticket editable only by effective PIC or Superuser. Submitted edits require reason, version increment, before/after snapshot, actor and time.
- Ticket/Group references are opaque, stable, globally unique; never derive from Customer/Location codes or renumber after provisional resolution.
- Ticket creation and claiming are online-only.
- Batch Claim is whole Group; no partial claim. Each Ticket Processor Lock must be acquired and acknowledged server-side while online before offline Ticket work.
- Ticket statuses are independently managed within a Group.
- Pending rework requires explicit selection during Batch Claim. Revision returns to processing under approved workflow.
- Closed and Awaiting Verification are read-only to Technician.
- Group cancellation is atomic; Closed and already Cancelled Tickets are excluded. Preserve progress/evidence/history.
- Soft Delete changes visibility only; it does not cancel or permanently delete operational history.

## 7. Stage, Evidence, and Photo Endpoints

| Method & path | Purpose |
|---|---|
| GET /workflow/stage-definitions | Return authoritative eight-stage dictionary |
| POST /ticket-groups/{group_id}/stages | Record Group-level stage |
| POST /tickets/{ticket_id}/stages | Record Ticket-level stage |
| POST /tickets/{ticket_id}/completion-validation | Run completion checklist |
| POST /tickets/{ticket_id}/submit-completion | Submit after validation |
| POST /evidence/upload-authorizations | Request short-lived private upload authorization |
| POST /evidence/{file_id}/complete-upload | Confirm upload, checksum and association |
| GET /evidence/{file_id} | Read authorized metadata/access locator |
| POST /evidence/{file_id}/restore | Restore archived evidence under control |
| GET /evidence/archive-status | Read archive state and indexed metadata |

Rules:
- Stages 1, 2, 7, 8 are Group-level; stages 3, 4, 5, 6 are Ticket-level. Wrong-scope requests are rejected.
- Enforce predecessor, role, ownership, Batch Claim, acknowledged Ticket Lock, entity state, evidence checklist and offline rules server-side.
- Stage events are append-only; corrections create superseding events.
- Every applicable stage requires photo evidence except a Superuser operational exception with mandatory reason and audit.
- Stage 6 means field completion, not PIC verification or closure.
- Automatic completion validation checks work type and replacement actions before Awaiting Verification.
- Photos are JPEG, maximum 960×960 px and 1 MB each; private storage only, no public object URL.
- Superuser photo replacement is additional evidence; original remains preserved.

## 8. PIC Verification and Notifications

| Method & path | Purpose |
|---|---|
| POST /tickets/{ticket_id}/verification/close | PIC closes compliant Ticket |
| POST /tickets/{ticket_id}/verification/revision | PIC returns noncompliant Ticket to Revision |
| PUT /ticket-groups/{group_id}/pic | Change main Group PIC |
| PUT /ticket-groups/{group_id}/delegations | Set/change substitute verifier |
| POST /ticket-groups/{group_id}/delegations/end | End delegation |
| GET /notifications | List own notifications |
| POST /notifications/{notification_id}/read | Mark notification read |
| POST /notifications/{notification_id}/archive | Hide from personal view; retain record |

Rules:
- Only effective PIC/substitute verifier may verify; Superuser may verify own documented work with mandatory reason.
- Verification is per Ticket, never bulk Group close.
- Close requires current submitted version to pass validation and have no prior accepted verification.
- Revision requires reason and rejected stage/evidence checklist.
- Exactly four notification types in MVP: verification reminder, PIC change, Ticket cancellation, Master Data change requiring Superuser attention.
- Verification reminder interval is 24 hours while Awaiting Verification.
- Notifications are persisted/auditable and never replace Ticket status.

## 9. Offline Sync Endpoints

| Method & path | Purpose |
|---|---|
| POST /sync/bootstrap | Download authorized reference data and eligible claimed work |
| POST /sync/lock-confirmations | Confirm server-acknowledged Ticket Locks |
| POST /sync/events | Submit bounded batch of offline events |
| GET /sync/batches/{batch_id} | Read sync outcome per event |
| GET /sync/conflicts | List conflicts within Superuser scope |
| POST /sync/conflicts/{conflict_id}/resolve | Reconcile conflict with reason/audit |
| POST /admin/offline-recovery | Recover deactivated account offline data without reactivation |

Each offline event includes immutable event_id, actor, registered device/session, entity type and immutable ID, event type, payload schema version, client timestamp, base_server_version, payload hash, and evidence references.

Sync processing:
1. Authenticate account/device and validate current account state.
2. Check event ID; duplicate delivery returns prior result.
3. Validate actor, scope, ownership, lock, state and payload.
4. Apply only authorized non-conflicting append-only changes.
5. Preserve conflicting payload/evidence without overwriting server state.
6. Record outcome and audit.
7. Return per-event result and latest server version.

Server cancellation, release, transfer and account deactivation remain authoritative. A stale event cannot resurrect a Cancelled Ticket or overwrite new ownership. Old Processor data remains Offline Pending Data for Superuser reconciliation. Recovery never reactivates a deactivated account.

## 10. Reports and Audit Endpoints

| Method & path | Purpose |
|---|---|
| POST /reports/tickets | Ticket Report XLSX/PDF |
| POST /reports/master-data | Master Data Report |
| POST /reports/dismantles | Dismantle Report |
| POST /reports/maintenance-history | Maintenance History Report |
| GET /audit/events | Search audit events within role/data scope |
| GET /audit/entities/{entity_type}/{entity_id} | Read entity audit timeline |

- Four standard templates only in MVP.
- Filters: Period, Customer, Location, Status, Work Type, Processor, PIC, Device Type, Ticket Number, Ticket Group Number.
- Supervisor export limited to assigned locations; Manager to authorized all-location scope; Superuser all locations. Technician has no baseline export.
- Audit records actor, action, entity, timestamp, location, old/new values, reason, online/offline source, sync and reconciliation metadata.
- Export permission is checked before query and again before artifact retrieval. Temporary exports are private and expire under policy.

## 11. System, Quota, Backup, and Archive Endpoints

| Method & path | Purpose | Access |
|---|---|---|
| GET /system/health | Read service health without sensitive internals | Operational |
| GET /system/quota-status | Read quota metrics and forecast | Superuser |
| GET /system/configuration | Read configuration | Superuser |
| PATCH /system/configuration | Change configuration with audit | Superuser |
| GET /system/backup-status | Read backup job/verification status | Superuser |
| POST /system/backup-restore-requests | Create recovery request | Superuser |
| POST /system/archive-jobs | Initiate/record approved archive migration | Superuser |
| GET /system/archive-jobs/{job_id} | Read archive progress/verification | Superuser |

Constraints:
- Total recurring service cost is Rp0. No endpoint may enable paid upgrade, overage, or fallback automatically.
- Warn both Superusers at baseline 80% quota. At exhaustion, restrict only affected operations safely.
- Archive process verifies file count, bytes, checksums, searchable index, encryption, and independent backup before online primary deletion.
- Retrieval is controlled and logged; restore/retrieval test every three months.
- Backup baseline: daily full, incremental every six hours, monthly offline copy. RPO 12h and RTO 24h are targets subject to testing.

## 12. Concurrency and Transaction Requirements

These operations MUST be atomic server-side:
1. Allocate Ticket/Group internal IDs and human references.
2. Create/submit Ticket and append audit.
3. Batch Claim Group and establish batch ownership.
4. Acquire/release/transfer Ticket Processor Lock.
5. Change Ticket status and append audit.
6. Enforce active device identity uniqueness.
7. Validate/activate Customer, Location, GPS or Dashcam.
8. Move Pending Ticket between Groups and recalculate both lifecycles.
9. Close/Revision verification decision.
10. Cancel Group and eligible Tickets as all-or-nothing.
11. Soft Delete/Restore visibility changes.
12. Resolve sync conflicts and record reconciliation.

Use database constraints as final protection against duplicate identity and active lock. Optimistic entity-version checks are required for edits. Critical lock/status transitions require transaction serialization supported by the selected database.

D1 feasibility is a release gate. Concurrency tests must prove correct simultaneous claim, identity registration, reference allocation, and cancellation. If D1 cannot meet correctness requirements within Rp0, stop release and present alternatives to the owner. Do not weaken guarantees or introduce paid services silently.

## 13. Rate Limits and Free-Tier Degradation

- Apply per-user/device throttles to login, search, sync and upload authorization.
- Bound sync batch size, search results, export size and report execution time.
- At quota pressure, prioritize authentication, existing Ticket reads, safe sync acknowledgement and data integrity.
- Defer noncritical reports, large searches and new photo uploads when required. Never discard accepted evidence or pending local events.
- Return 429 or 503 with retry guidance. Clients use exponential backoff with jitter; no tight retry loops.
- No paid fallback or auto-upgrade.

## 14. Acceptance Criteria

Automated tests must prove:
1. Unauthorized/out-of-scope requests are rejected server-side.
2. Ticket/Group references remain unique under concurrency and never change after provisional resolution.
3. One Ticket maps to exactly one physical device.
4. Draft/submitted edit permissions are enforced.
5. Duplicate active identities are rejected across GPS and Dashcam.
6. Batch Claim and Ticket Lock cannot duplicate under concurrency.
7. Offline work is blocked without server-acknowledged lock.
8. Stage scope/order/ownership/evidence/status match Stage Dictionary.
9. Completion validation blocks incomplete evidence.
10. PIC verifies each Ticket independently; Technician cannot self-close.
11. Group cancellation is atomic and preserves history/evidence.
12. Idempotent sync retries do not duplicate events.
13. Stale offline events cannot resurrect cancellation or overwrite new ownership.
14. Conflicts retain local and server versions for reconciliation.
15. Quota exhaustion never triggers paid services or destructive data loss.
16. Private photos/exports require authorization.
17. Archive integrity and independent backup are verified before online primary deletion.
18. API meets performance/concurrency requirements within Rp0 Cloudflare limits.

## 15. Non-Goals

- This document defines endpoint responsibilities, not framework-specific implementation code. Detailed field schemas must be validated against the Data Dictionary before coding.
- No KKH integration API in Phase 1; KKH remains independent.
- No WhatsApp/email automation in MVP.
- No Technical Operator role/account.
- No application endpoint permanently deletes Ticket, Group, device, or audit history.

**End of API Specification**

---

## 14. Report Ticket API Contract Addendum

Normative Report Ticket rules: docs/workflow/REPORT-TICKET-SPECIFICATION.md.

- POST /tickets accepts work_type=REPORT and report_details. Permission ticket.create.report is granted to all four active roles.
- POST /ticket-groups accepts optional Customer/Location and primary_workflow_type. MVP rejects a Ticket whose type differs from its Group's primary type.
- Report Ticket may omit Customer, Location, Vehicle, Device; it uses common Ticket/Group references and remains online-only.
- Required Report detail fields: report_title, request_source, requestor_name, report_type, period_start, period_end. Optional: requestor_contact, request_evidence_refs, report_description, target_completion_date. PIC is assigned through the common Ticket Group main_pic_user_id and inherited by its Tickets.
- request_source: WHATSAPP, VERBAL, EMAIL. report_type: DAILY, WEEKLY, MONTHLY, CUSTOM.
- Periods: DAILY start=end; WEEKLY Monday–Sunday; MONTHLY full calendar month; CUSTOM explicit valid range. WITA is authoritative.
- Reuse POST /tickets/{ticket_id}/stages with Report codes START_WORK, DOCUMENTATION, COMPLETE_WORK only. Documentation stores notes and evidence.
- Complete Work requires final private file reference or syntax-validated external URL. Output types: XLSX, PDF, DOCX, CSV, IMAGE, LINK. URL validation does not secure or host remote content.
- Automatic validation precedes Awaiting Verification; use common PIC close/revision endpoints.

### Recurring schedule endpoints

| Method & path | Purpose | Access |
|---|---|---|
| GET /report-schedules | List schedules/history | Superuser |
| POST /report-schedules | Create schedule | Superuser |
| GET /report-schedules/{schedule_id} | Read schedule/version history | Superuser |
| PATCH /report-schedules/{schedule_id} | Create immutable configuration version | Superuser |
| POST /report-schedules/{schedule_id}/pause | Pause future generation | Superuser |
| POST /report-schedules/{schedule_id}/activate | Activate/resume | Superuser |
| POST /report-schedules/{schedule_id}/deactivate | Soft-deactivate | Superuser |
| GET /report-schedules/{schedule_id}/runs | Read generation/retry/catch-up history | Superuser |

Schedule includes frequency, selected Daily weekdays (ISO 1–7; default Monday–Friday; at least one), lead time, start/end, requestor snapshot, source, scope, PIC, optional default Processor, and status. Weekly creates one Monday–Sunday Ticket; Monthly one calendar-month Ticket. Scheduler idempotency key is schedule_id + normalized period. Catch-up is bounded and audited. Prior unfinished Ticket does not suppress next period. Schedule edits affect future Tickets only; generated Tickets snapshot the version. No paid scheduler or messaging dependency.

Report Ticket create/process permission is separate from standard export permission. Technician may create/process Report Tickets but remains denied standard exports by default. PIC verification requires separate effective verifier permission.
