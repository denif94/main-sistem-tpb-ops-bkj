# Permission Matrix — PT TPB Operational Management System

| Metadata | Value |
|---|---|
| Document ID | PTTPB-PERM-001 |
| Version | 0.2 |
| Status | Authorization baseline |
| Depends on | `/PRD.md`, Architecture Specification |

## 1. Authorization Rules

- Default deny: no permission exists unless explicitly granted.
- Enforce every permission server-side; hiding a UI control is not authorization.
- Separate **Role Permission**, **Data Scope**, **Assignment Permission**, and **Entity-State Rule**.
- View, Claim, and Manage are separate actions.
- A user's role does not automatically grant access to all locations.
- Superuser has all application permissions and full data scope.
- Technician has no baseline report export permission.
- Account status and effective dates override all role grants.
- Offline use is limited to authorized records downloaded while online.
- Critical permission, assignment, and account changes are audited.

Legend: **A** = allowed within data scope; **C** = conditional on entity relationship/state; **—** = not allowed by baseline. Superuser permissions are always subject to audit and safety constraints.

## 2. Role Capability Matrix

| Capability | Technician | Supervisor | Manager | Superuser |
|---|---:|---:|---:|---:|
| View own profile | A | A | A | A |
| Change own password | A | A | A | A |
| Create Ticket online (all Ticket Types, including Report) | A | A | A | A |
| Create Report Ticket | A | A | A | A |
| View authorized Ticket queue | A | A | A | A |
| Claim authorized Ticket Group | C | C | C | A |
| Start/execute assigned Ticket | C | C | C | A |
| Progress claimed Ticket offline | C | C | C | C |
| Set Ticket Pending | C | C | C | A |
| Submit work for verification | C | C | C | A |
| View My PIC Tickets | — | C | C | C |
| Verify/Close Ticket as PIC | — | C | C | C |
| Assign substitute verifier | — | C | C | A |
| Release own Ticket lock | C | C | C | A |
| Release/transfer another user's Ticket | — | — | — | A |
| Cancel Ticket / Group | — | — | — | A |
| Soft Delete / Restore Ticket or Group | — | — | — | A |
| View Master Data | C | C | C | A |
| Create provisional installation record | C | C | C | A |
| Validate Customer/Location | — | — | — | A |
| Validate/modify official GPS/Dashcam Master | — | — | — | A |
| Approve device Location reassignment | — | — | — | A |
| View operational audit | C | C | C | A |
| Export standard reports | — | C | C | A |
| Manage users/accounts | — | — | — | A |
| Configure roles/permissions | — | — | — | A |
| Configure system options | — | — | — | A |
| Manage backup/recovery approvals | — | — | — | A |

## 3. Data Scope Matrix

| Data Scope | Technician | Supervisor | Manager | Superuser |
|---|---|---|---|---|
| Own profile | Own | Own | Own | Own |
| Assigned Tickets | Assigned/claimed | Authorized locations | Authorized scope | All |
| Global queue visibility | Configurable | Configurable | Configurable | All |
| Cross-location claim | Explicit grant only | Explicit grant only | Explicit grant only | All |
| Master Data read | Authorized location | Assigned locations | Authorized scope | All |
| Master Data write | Provisional operational input only | Provisional operational input only | Provisional operational input only | Official validation/update |
| PIC worklist | — | Tickets where effective verifier | Tickets where effective verifier | All assigned/effective |
| Audit activities | Own relevant activity | Assigned team/location | Authorized scope | All |
| Exports | None | Assigned locations | Authorized scope | All |

Superuser configures:
- Global Queue Visibility.
- Assigned Location Queue.
- Cross-Location Access.
- User Queue Access.
- User-to-Location access with effective dates.

Viewing a Global Queue never implies permission to claim or manage every displayed Ticket.

## 4. Ticket Action Matrix

| Action | Technician | Supervisor | Manager | Superuser |
|---|---|---|---|---|
| Create Ticket/Group online | A | A | A | A |
| Edit draft before processing | C | C | C | A |
| View Ticket | C | C | C | A |
| Claim Group Batch | C | C | C | A |
| Start Working | C | C | C | A |
| Add stage evidence | C | C | C | A |
| Submit completion | C | C | C | A |
| Set Pending with reason | C | C | C | A |
| Reprocess Pending | C, explicit selection | C, explicit selection | C, explicit selection | A |
| Reprocess Revision | C | C | C | A |
| Verify as effective PIC | — | C | C | C |
| Close as PIC | — | C | C | C |
| Return Revision | — | C | C | C |
| Transfer Pending Ticket to Group | — | C as PIC | C as PIC | A |
| Change Group PIC | — | C if authorized | C if authorized | A |
| Cancel Ticket/Group | — | — | — | A |
| Soft Delete/Restore | — | — | — | A |

Conditional checks:
- Processor actions require current valid lock, or Superuser intervention.
- PIC actions require effective verifier assignment.
- Group transfer requires same Customer and an eligible Pending Ticket.
- Technician cannot close a Ticket, including work performed by themselves.
- Superuser self-verification is allowed only with mandatory reason and audit.
- Closed and Awaiting Verification Tickets are read-only to Technician.
- Pending rework requires explicit selection during Batch Claim.

## 5. Master Data Action Matrix

| Action | Technician | Supervisor | Manager | Superuser |
|---|---|---|---|---|
| View authorized Customer/Location | C | C | C | A |
| Enter provisional Customer reference | A | A | A | A |
| Enter provisional Vehicle/Device reference | A | A | A | A |
| Submit installation evidence | C | C | C | A |
| Create provisional device record from Ticket | C | C | C | A |
| Validate Customer | — | — | — | A |
| Activate/deactivate Customer | — | — | — | A |
| Change Customer Code/PIC | — | — | — | A |
| Manage Location/Primary Location | — | — | — | A |
| Validate device | — | — | — | A |
| Edit official Active GPS/Dashcam | — | — | — | A |
| Dismantle device through Ticket | C | C | C | A |
| Approve Location reassignment | — | — | — | A |
| Configure device types | — | — | — | A |

A Technician/Supervisor/Manager may submit evidence and provisional facts but cannot directly mutate official device identity or validated Customer Master Data.

## 6. Account and Administration Matrix

| Action | Technician | Supervisor | Manager | Superuser |
|---|---|---|---|---|
| View own account/profile | A | A | A | A |
| Change own password | A | A | A | A |
| View other users' profile | — | Limited operational identity only | Limited operational identity only | A |
| Create/edit/deactivate accounts | — | — | — | A |
| Reset another user's password | — | — | — | A |
| Assign position/location | — | — | — | A |
| Manage role assignments | — | — | — | A |
| Configure permission matrix | — | — | — | A |
| View login/activity history | — | — | — | A |
| Configure notification timeout | — | — | — | A |
| Configure system settings | — | — | — | A |
| Request/approve recovery | — | — | — | A |
| Execute recovery | — | — | — | Technical operator under approved procedure |

Two Superuser accounts have equal privileges. Superusers can manage each other's accounts; all actions are audited. A separate safeguard preventing accidental removal of all active Superusers is recommended for implementation and must be explicitly agreed before it is enforced.

## 7. Export Matrix

| Report | Technician | Supervisor | Manager | Superuser |
|---|---|---|---|---|
| Standard Ticket Data Export | — | Assigned locations | Authorized scope | All |
| Master Data Report | — | Assigned locations | Authorized scope | All |
| Dismantle Report | — | Assigned locations | Authorized scope | All |
| Maintenance History Report | — | Assigned locations | Authorized scope | All |

Formats: XLSX and PDF. Every export must apply the same server-side scope filters as on-screen access. Export event, filters, actor, and time must be audited.

## 8. Notification Access

- Users may view only notifications addressed to their account.
- PIC verification reminder → effective PIC.
- PIC change → old and new PIC.
- Ticket cancellation → PIC.
- Master Data attention notification → Superuser.
- Read/archive/hide operations affect personal visibility only; they do not delete the underlying notification/audit record.

## 9. Offline Authorization

1. Online server authorization is required before a Ticket is downloaded for offline work.
2. Offline client may access only previously authorized Ticket data.
3. Offline client may add stage events/evidence and local Pending/completion submissions.
4. Offline client cannot create or claim Tickets, release/transfer ownership, change permissions, or edit official Master Data.
5. On sync, server revalidates account, event, entity version, and current server state.
6. Server cancellation and current ownership cannot be overridden by stale client state.
7. Deactivated account data is held for controlled Superuser recovery; no account reactivation is required.
8. Local data is partitioned/encrypted by account on shared devices.

## 10. Permission Evaluation Order

Evaluate in this order; any denial stops the request:
1. Is the account Active?
2. Is the session valid and not revoked?
3. Is the requested permission granted by role or approved user override?
4. Is the action within the user's effective location/data scope?
5. Does the user satisfy the relationship rule (current Processor, effective PIC, Superuser)?
6. Does the entity's current status permit the action?
7. Is the request online-only or offline-permitted?
8. Is any required reason/evidence/approval present?

## 11. Audit Requirements

Audit at minimum:
- account creation/change/deactivation/reset;
- role and permission changes;
- location assignment changes;
- claim, start, release, transfer;
- Pending, Revision, verification, closure;
- cancellation, Soft Delete, restore;
- Master Data validation and identity changes;
- PIC/delegate changes;
- export generation;
- offline sync and conflict reconciliation;
- backup/recovery operations.

Audit fields: actor, action, entity, timestamp, location, old/new values, reason, source, sync event/correlation ID.

## 12. Implementation Defaults and Remaining Configuration

1. MVP permission grants are configured by system role with default deny. Per-user permission overrides are excluded from this baseline; effective user location/assignment scope is configured separately.
2. Exact assigned-location scope for each initial user is configured by Superuser during account setup and retained as effective-dated history.
3. Closed by owner: Draft Ticket is editable only by its Creator; after submission only effective PIC or Superuser may edit.
4. Group PIC changes are restricted to Superuser in the MVP unless an explicit role permission is configured later; every change records reason and old/new PIC.
5. Closed by owner: no Technical Operator application role or account exists. Any assisting technical person must work under direct in-person Superuser supervision and be recorded in audit metadata.
6. At least one active Superuser account must remain. The system blocks deactivation of the last active Superuser unless a second eligible Superuser is activated in the same controlled operation.

**End of Permission Matrix**


## 13. Owner Decision Update — Superuser and Supervised Technical Access

- Exactly two Superuser accounts are provisioned initially: Primary and Backup. Both have identical permissions and can manage each other.
- Primary is the normal operational account. Backup is used only when Primary is genuinely unavailable/unreachable or when assisting Primary. This is an operating protocol, not a permission difference.
- No Technical Operator role or account is created.
- A technical person who develops, maintains, or changes the system accesses the application using a Superuser account while directly accompanied in person by a Superuser. The accountable Superuser remains responsible for the session and records the technical person's real identity, purpose, start/end time, affected components, change/commit reference, and outcome in the audit/change record.
- Do not share credentials or permit an unsupervised session. The authenticated actor remains the Superuser account holder; supervised-person details are supplemental audit metadata, not a separate authenticated account.
- Before submission, only the Ticket Creator may edit a draft. After submission, only the effective PIC or Superuser may edit. All post-submission edits require reason and audit/version history.

---

## 9. Report Ticket Permission Addendum

Normative Report Ticket rules: docs/workflow/REPORT-TICKET-SPECIFICATION.md.

| Capability | Technician | Supervisor | Manager | Superuser |
|---|---:|---:|---:|---:|
| Create Report Ticket online | A | A | A | A |
| Process Report Ticket within authorized scope | C | C | C | A |
| View Report Ticket within authorized scope | A | A | A | A |
| PIC verification when assigned effective PIC permission | —* | C | C | A |
| Manage recurring Report schedules | — | — | — | A |
| Cancel Report Ticket with reason | — | — | — | A |
| Export standard operational data reports | — | C | C | A |

*Technician may verify only if a separately granted PIC/verify permission is configured; creation does not grant verification. Processing remains subject to claim, ownership, data scope, and entity-state controls. Requestor is a manual external contact snapshot, not an application account.
