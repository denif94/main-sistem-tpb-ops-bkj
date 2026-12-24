# Use-Case Catalogue v0.1 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-UC-001 |
| Version | 0.1 |
| Status | Initial catalogue; role/cancellation and stage details remain open |
| Depends on | PRD v2.0; Decision Register; UI/UX Specification |
| Build authorization | Not granted |

## 1. Actors

- **Technician:** creates Tickets, claims/executes authorized work, records field progress/evidence, submits Pending or Completion.
- **Supervisor:** creates/claims/dispatches authorized work, acts as selected verifier, manages authorized Batch PIC actions.
- **Manager:** creates/views/processes within approved role/scope; verify/export capabilities require final approval.
- **Superuser:** global administration, official Master Data validation, settings, audit, recovery and controlled overrides.
- **System Scheduler:** daily WITA Pending job and recurring Report Ticket period generation.
- **External Customer Contact:** source/requestor only; not an authenticated application role.

## 2. Use-case list

| ID | Use case | Primary actor | Online/offline | Result |
|---|---|---|---|---|
| UC-001 | Sign in and establish session | All users | Online | Authenticated app session |
| UC-002 | View own profile | All users | Online/local cache as approved | Own profile displayed |
| UC-003 | Create Operational Ticket | All roles | Online | QUEUED Ticket |
| UC-004 | Create Report Ticket | All roles | Online | QUEUED Report Ticket |
| UC-005 | View Ticket Queue | All roles | Online | Scoped actionable Ticket list |
| UC-006 | Claim Ticket | Technician/Supervisor/Manager/Superuser per policy | Online | One active claim |
| UC-007 | Dispatch Ticket to Technician | Supervisor; Superuser override | Online | Active claim assigned to named Technician |
| UC-008 | Create Mobilization Batch | Authorized role | Online | OPEN physical trip |
| UC-009 | View same-Customer/location suggestions | Claim owner | Online | Optional candidate list |
| UC-010 | Add Ticket to Batch | Authorized PIC/Supervisor | Online | Active membership |
| UC-011 | Start Mobilization | Authorized PIC/Supervisor | Online | Batch IN_PROGRESS |
| UC-012 | Start Ticket execution | Active claim owner | Online | Ticket IN_PROGRESS and execution ACTIVE |
| UC-013 | Record field progress/evidence | Active execution owner | Online/offline within lease | Durable work packet/evidence |
| UC-014 | Submit Ticket Pending | Active execution owner | Offline draft; canonical sync per contract | PENDING; claim/execution released |
| UC-015 | Submit Ticket Completion | Active execution owner | Offline draft; canonical sync per contract | AWAITING_VERIFICATION |
| UC-016 | Verify Ticket | Selected Supervisor/PIC | Online | CLOSED |
| UC-017 | Return Ticket to Revision | Selected Supervisor/PIC | Online | REVISION with reason |
| UC-018 | Automatic WITA day-boundary Pending | System Scheduler | Scheduled server-side | Unfinished claimed/started Ticket becomes PENDING |
| UC-019 | Start Batch return | Authorized PIC/Supervisor | Online | Batch RETURNING |
| UC-020 | Close Mobilization Batch | Authorized PIC/Supervisor | Online | Batch CLOSED; Ticket statuses unchanged |
| UC-021 | Cancel Ticket or Batch | Authorized role TBD | Online | Cancelled entity with reason and audit |
| UC-022 | Validate provisional Customer/device data | Superuser | Online | Official Master Data accepted |
| UC-023 | Update official Master Data | Superuser | Online | Versioned Master Data update |
| UC-024 | Create/edit recurring Report schedule | Superuser | Online | Immutable schedule version |
| UC-025 | Generate current-period Report Ticket | System Scheduler | Scheduled server-side | One idempotent Ticket per schedule-period |
| UC-026 | Synchronize offline work | User/device | Online | Accepted/rejected/conflict outcome per Ticket |
| UC-027 | Resolve sync conflict | Superuser or authorized reviewer | Online | Audited disposition; local evidence preserved |
| UC-028 | Revoke registered device | Superuser | Online | Device cannot submit future server mutations |
| UC-029 | View audit/backup status | Superuser | Online | Operational status displayed |
| UC-030 | Restore from backup | Superuser accountable; technical assistance supervised | Controlled recovery | Verified isolated restore and go/no-go |

## 3. Critical use-case flows

### UC-003 — Create Operational Ticket

Preconditions:
- Actor is active and authenticated.
- Actor has create permission and scope for selected Work Location.
- Customer and Work Location are active and related.

Main flow:
1. Actor chooses Operational Ticket.
2. Selects Customer.
3. Selects Work Location filtered to Customer.
4. Selects one operational type: Installation, Maintenance (PM), Maintenance (Unplanned), Dismantle, Download Log Data.
5. Enters free-text Vehicle ID.
6. Enters summary, priority and required type-specific data.
7. Selects Supervisor/verifier.
8. Submits online.
9. Server validates all constraints and allocates official Ticket reference.
10. Ticket is created QUEUED with audit and receipt.

Alternates:
- Missing Customer/Location/Vehicle ID → reject with field-level error.
- Location belongs to another Customer → reject.
- Duplicate command retry → return original Ticket/receipt.
- Network fails before acknowledgement → client retries same command ID; do not create a second Ticket.

### UC-004 — Create Report Ticket

1. Actor chooses Report Ticket.
2. Selects Customer.
3. Enters report title, period/scope and request details.
4. Selects Supervisor/verifier.
5. Submits online.
6. Server validates Customer and Report-specific fields.
7. Ticket is created QUEUED.

Critical negative rule: Vehicle ID and Work Location are not mandatory and must not be fabricated or inferred. Report Ticket cannot join a physical Mobilization Batch.

### UC-005 — View Ticket Queue

1. Client requests Queue with optional Customer filter and cursor.
2. Server derives actor role, active account, device and location scopes.
3. Server returns only REVISION, QUEUED and PENDING Tickets visible to the actor.
4. Server applies deterministic order and fixed page size 10.
5. Client displays Report Tickets with no Work Location without treating null as an error.
6. Next page uses opaque keyset cursor.

No search/status filter or client-side scope widening is allowed.

### UC-006 — Claim Ticket

1. Actor selects eligible Ticket.
2. Client submits online claim command with idempotency identity and expected version.
3. Server validates role, scope, status, active device and absence of another active claim.
4. Server atomically creates ACTIVE claim and event/receipt.
5. Ticket status remains unchanged.
6. Client displays assigned owner.
7. If another actor wins the race, return ALREADY_CLAIMED and refresh.

### UC-012/013 — Start and progress work

1. Active claim owner starts Ticket online.
2. Server creates ACTIVE execution and changes Ticket to IN_PROGRESS atomically.
3. Client loads/uses previously authorized work packet.
4. Actor records structured work progress and required photos.
5. Offline actions append durable local events/evidence only; no claim/Batch control mutation.
6. Client shows READY_TO_SYNC until server acknowledgement.
7. Sync revalidates ownership, status, lease, expected version and idempotency.
8. Conflict preserves local payload/evidence.

### UC-014/015/016/017 — Pending, completion and verification

Pending:
1. Execution owner selects controlled Pending reason and required evidence.
2. Client creates durable command/outbox record.
3. Server accepts command, changes Ticket to PENDING, ends execution and releases claim atomically.
4. Ticket becomes claimable again.

Completion:
1. Execution owner completes required checklist/evidence.
2. Submits Completion.
3. Server changes Ticket to AWAITING_VERIFICATION, ends execution and releases claim atomically.
4. Selected Supervisor receives/reads verification task.

Verification:
1. Selected Supervisor reviews evidence directly.
2. Approve → CLOSED.
3. Return → REVISION with one controlled reason.
4. No REJECTED status; no automatic photo scoring.

### UC-018 — Automatic WITA day-boundary Pending

1. Scheduler runs at 00:00 Asia/Makassar.
2. Finds IN_PROGRESS Tickets with active execution/claim and QUEUED Tickets with active unstarted claim.
3. Each eligible Ticket becomes PENDING with AUTO_PENDING_DAY_BOUNDARY.
4. Active execution ends and claim releases.
5. System event/receipt is written exactly once.
6. Batch membership is unchanged; Batch remains open for PIC/Supervisor closure.
7. Re-running scheduler produces no duplicate events or state changes.

### UC-020 — Close Mobilization Batch

1. PIC/Supervisor initiates close from RETURNING.
2. Server checks physical return confirmation.
3. Server confirms no member Ticket has active execution.
4. Every claimed-but-unstarted Ticket has explicit disposition.
5. Server atomically closes Batch and ends active membership rows.
6. Member Ticket statuses remain unchanged.
7. A subsequent physical visit uses a new Batch.

## 4. Error and exception use cases

| Error | Required client behavior |
|---|---|
| FORBIDDEN / SCOPE_DENIED | Do not retry blindly; explain access denied without exposing private data |
| ALREADY_CLAIMED | Refresh Ticket owner/status |
| STALE_VERSION | Preserve local work; show conflict resolution |
| IDEMPOTENCY_KEY_REUSED | Stop retry; treat as client integrity defect |
| OFFLINE_LEASE_EXPIRED | Read-only local view until reauthorization |
| QUOTA_DEFERRED | Preserve local data; defer safely; notify user |
| ATTACHMENT_INTEGRITY_FAILED | Retain local Blob and retry/review |
| DEVICE_REVOKED | Block new server mutation; preserve local data for controlled handling |
| INVALID_STATE_TRANSITION | Refresh canonical state and show valid next action |

## 5. Unresolved flows

The following flows cannot be fully frozen until owner decisions are made:
- queue urgent/overdue tie-break;
- exact stage names/order and photo checklist;
- Batch trip evidence and origin/return model;
- cancellation roles and approval;
- Manager verification and Batch permissions;
- secure account provisioning;
- report templates and weekly period;
- attachment limits and retention;
- device revocation and offline key behavior.

**End of Use-Case Catalogue v0.1**
