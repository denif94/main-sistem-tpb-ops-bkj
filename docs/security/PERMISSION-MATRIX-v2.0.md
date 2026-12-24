# Permission Matrix v2.0 — PT TPB Operations Management System

| Field | Value |
|---|---|
| Document ID | PTTPB-SEC-PERM-002 |
| Version | 2.0 |
| Status | Draft; owner approval required for marked conditional actions |
| Depends on | PRD v2.0; Decision Register |
| Build authorization | Not granted |

## 1. Authorization model

Authorization is evaluated server-side using separate dimensions:
1. Account state and valid session.
2. Registered active device/session.
3. Role capability.
4. Effective-dated Work Location scope.
5. Entity relationship (Ticket Creator, active claim owner, selected/effective verifier, Batch PIC).
6. Current entity state and expected version.
7. Online/offline policy.
8. Required reason, evidence, or approval.

Default deny. UI hiding is not authorization. Role does not automatically grant global data access. Superuser has global scope but privileged actions remain audited.

Legend:
- **A** = allowed, within scope and state constraints.
- **C** = conditional; the condition is specified in the row or remains an explicit owner decision.
- **—** = denied by current baseline.
- **TBD** = must be resolved before permission matrix freeze; do not implement by guessing.

## 2. Role capability matrix

| Capability | Technician | Supervisor | Manager | Superuser |
|---|---:|---:|---:|---:|
| View own profile | A | A | A | A |
| Change own password | A | A | A | A |
| Create Ticket online | A | A | A | A |
| View Ticket within scope | A | A | A | A |
| Claim eligible Ticket | A | A | A | A |
| Start/execute own claimed Ticket | A | A | A | A |
| Progress previously authorized Ticket offline | C | C | C | C |
| Submit Pending | C | C | C | C |
| Submit Completion | C | C | C | C |
| Verify/close as selected Supervisor/PIC | — | C | TBD | C |
| Return Ticket to Revision as selected Supervisor/PIC | — | C | TBD | C |
| Create/manage Mobilization Batch | TBD | C | TBD | C |
| Act as Batch PIC | C | C | C | C |
| Designate/reassign Batch PIC | — | C | TBD | C |
| Cancel Ticket (final command) | — | — | — | A, reason + audit |
| Cancel Batch | TBD | C | TBD | C |
| Release own claim before execution | C | C | C | A |
| Release/transfer another user's claim | — | TBD | TBD | A |
| Force release active execution | — | — | — | A, reason + audit + conflict preservation |
| View authorized Customer/Location | C | C | C | A |
| Submit provisional Customer/device facts | C | C | C | A |
| Validate/edit official Customer/Location/device Master | — | — | — | A |
| Configure Customer/device types | — | — | — | A |
| View standard operational reports | TBD | C | C | A |
| Export standard reports | — | C | C | A |
| Manage users/roles/location scopes | — | — | — | A |
| Manage system settings | — | — | — | A |
| Approve recovery and data correction | — | — | — | A |
| Access full audit log | — | C | C | A |

## 3. Data scope matrix

| Data | Technician | Supervisor | Manager | Superuser |
|---|---|---|---|---|
| Own profile | Own | Own | Own | Own |
| Ticket Queue | Effective authorized locations | Effective authorized locations | Configured authorized scope | Global |
| My assigned/claimed Tickets | Own claim/assignment | Own claim/assignment | Own claim/assignment | Global |
| My PIC Tickets | — | Tickets where selected/effective verifier | Tickets where selected/effective verifier, if Verify permission granted | All relevant Tickets |
| Customer/Location Master | Authorized scope | Authorized scope | Authorized scope | Global |
| GPS/Dashcam Master | Authorized scope/read | Authorized scope/read | Authorized scope/read | Global/read-write |
| Batch | Authorized scope and relation | Authorized scope and PIC/role relation | Authorized scope | Global |
| Audit | Own relevant events | Authorized location events | Authorized scope | Global |

Viewing a global queue or a Batch does not automatically grant Claim, Execute, Verify, or Manage rights.

## 4. Ticket action guards

| Action | Mandatory guard |
|---|---|
| Create operational Ticket | Active user; authorized location; Customer and controlled Work Location match; free-text Vehicle ID supplied |
| Create Report Ticket | Active user; Customer required; no Vehicle ID/Work Location requirement |
| Claim | Online; actionable status; active account/device; scope; no other active claim; atomic version check |
| Dispatch | Supervisor-authorized; named Technician active and scoped; no active claim; reason/audit |
| Start | Active claim belongs to same Technician; no active execution; status QUEUED/PENDING/REVISION |
| Progress offline | Ticket previously authorized online; lease valid; local data account-isolated; no claim/Batch control mutation |
| Submit Pending | Active execution owner; controlled reason; required evidence; idempotent command |
| Submit Completion | Active execution owner; evidence/checklist complete; idempotent command |
| Verify | Selected/effective Supervisor/PIC; authorized scope; AWAITING_VERIFICATION; online; expected version |
| Return Revision | Same as Verify; controlled reason required |
| Cancel | Online; role/approval policy TBD; reason mandatory; active claim/execution disposed atomically |
| Superuser force release | Superuser; reason; audit; preserve unsynced payload as conflict |

## 5. Master Data guards

- Technician, Supervisor, and Manager may submit provisional facts/evidence only within authorized operational scope.
- Only Superuser may validate or edit official Customer, Work Location, GPS, Dashcam, identity, and installation-period records.
- A provisional installation must not be counted as an active validated device.
- Active/nonactive identity uniqueness is enforced server-side and in database constraints.
- Dismantle/reinstallation must preserve physical identity and installation history.
- Official Master Data mutation requires version check, reason where applicable, and audit.

## 6. Mobilization Batch guards

- Create/add/start/return/close/cancel are online-only.
- One Batch is one Customer and exact Work Location.
- One PIC is accountable; Batch PIC does not automatically own member Ticket execution.
- Adding a Ticket requires matching Customer and Work Location and Batch state OPEN/IN_PROGRESS.
- No additions after RETURNING.
- Membership does not authorize another Technician to execute a claimed Ticket.
- Batch close/cancel does not mutate Ticket status.
- Claimed but unstarted Ticket requires explicit disposition before Batch close.
- PIC reassignment is Supervisor-authorized and audited.
- Cancellation is Superuser-executed only; other roles may submit a cancellation request with reason. Final cancellation reason and audit are mandatory.

## 7. Offline permissions

Offline allowed only for previously authorized Ticket work:
- read bounded assigned work packet;
- record structured progress/findings/checklists;
- capture required evidence;
- prepare Pending/completion submissions in durable outbox.

Offline denied:
- create Ticket;
- claim/dispatch/release/transfer;
- create/change Batch or membership;
- verify/close/revise;
- cancel;
- edit official Master Data;
- change user/role/scope/settings;
- Superuser recovery.

On sync, server revalidates current account/device, scope, ownership, status, expected version and idempotency. Conflict preserves local evidence. The 24-hour authorization lease is not a promise of remote wipe or proof that a revoked device has erased local data.

## 8. Superuser and technical assistance

- Exactly two Superuser accounts planned, equal permissions.
- Primary/Backup is an operational availability convention only.
- No Technical Operator role/account.
- Any supervised technical assistance must be directly accompanied by a Superuser; the accountable authenticated actor remains the Superuser.
- Record real assisting-person identity, purpose, start/end, affected components, commit/change reference and outcome as supplemental audit metadata.
- Never share credentials or permit unsupervised Superuser access.

## 9. Audit requirements

Audit at minimum:
- account, role, session and device changes;
- location-scope grants/revocations;
- Ticket create/edit/claim/dispatch/start/release/pending/submit/verify/revision/cancel;
- Batch create/PIC change/membership/start/return/close/cancel;
- Master Data validation and identity changes;
- attachment upload/verification/deletion/archive/retrieval;
- report schedule changes/generation/export;
- Superuser recovery/force release;
- backup/restore and configuration changes.

Audit fields: event ID, authenticated actor, optional supervised-person metadata, action, entity, server timestamp, prior/new version/state, reason, source, command/correlation ID, device ID where relevant. Do not log secrets or full sensitive attachment payloads.

## 10. Historical open permissions (superseded by final decision addendum)

- Manager verification authority is denied; Manager is monitoring/reporting only.
- Whether Manager may create/manage Batch or designate PIC.
- Cancellation is Superuser-executed only; requests from other roles do not change Ticket status.
- Supervisor may release a claimed-but-unstarted Ticket within scope with reason.
- Batch PIC or Supervisor may close; Superuser may override with reason/audit.
- Whether self-verification is prohibited for Supervisor/Manager/Superuser beyond Technician restriction.
- Exact export permissions by report type and role.

Until these are approved, use the safer restrictive behavior: deny the unresolved action and route to Superuser, without silently granting broader access.

**End of Permission Matrix v2.0**


## Binding Final Permission Addendum (2026-12-24)

This section supersedes all TBD/conditional rows above:
- All four roles may create Tickets online and view records within their assigned scope.
- Technician, Supervisor and Superuser may claim/execute; Manager is monitoring/reporting only and cannot claim or execute.
- Supervisor dispatches Tickets to named Technicians. Technician cannot verify.
- Only the selected independent Supervisor verifies/returns a Ticket. Manager cannot verify. Superuser may reassign the verifier to another Supervisor or perform a documented emergency override; no self-verification.
- Technician/Supervisor/Manager may request cancellation with reason. Only Superuser executes cancellation online with reason and audit.
- Technician, Supervisor and Superuser may create a Batch. Manager is view-only. Batch creator is default PIC. Supervisor/Superuser may reassign PIC. PIC or Supervisor closes; Superuser may override with reason/audit.
- Supervisor may release a claimed-but-unstarted Ticket within scope with reason. Releasing another user's active execution is Superuser-only and must preserve unsynced evidence as a conflict.
- Official Customer, Work Location, GPS, Dashcam, Dismantle Master, user, role, scope and settings changes are Superuser-only.
- Manager may view scoped dashboards and standard reports and export standard reports within assigned scope; no privileged Master Data or system settings.
- Self-verification is prohibited for every role.
These are analyst decisions closing prior permission gaps. See [Final Decisions v1.0](../readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md).
