# UI/UX Specification and Screen Inventory v0.1 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-UX-001 |
| Version | 0.1 |
| Status | Wireframe-level specification; user review required |
| Depends on | PRD v2.0; Permission Matrix v2.0; API Contract v1.0 |
| UI language | English |
| Build authorization | Not granted; this is not frontend code |

## 1. UX principles

- Mobile-first for field Technicians; responsive desktop layouts for Supervisor, Manager and Superuser.
- English labels in the application. User manuals and training material are Indonesian.
- Do not expose controls the current role/state cannot use, but enforce all permissions server-side.
- Make Ticket status, claim ownership, execution state, Batch membership and sync state visually distinct.
- Avoid making local/offline actions look server-accepted.
- Keep evidence capture close to the stage/task that requires it.
- Use short controlled selections for common operational inputs; free text only where specified.
- Do not add Ticket Group, Group Claim, Competency Matrix, Vehicle Master lookup, or free-text queue search.

## 2. Proposed primary navigation

| Navigation item | Purpose | Visibility |
|---|---|---|
| Dashboard | Personal work summary and operational alerts | All roles, scoped |
| Ticket Queue | Actionable Tickets: REVISION, QUEUED, PENDING | All roles, scoped |
| My Work | Tickets claimed/assigned to current user and work in progress | All roles |
| My PIC Tickets | Tickets where current user is selected/effective verifier | Supervisor; Manager only if Verify permission is approved; Superuser |
| Mobilization Batches | Physical trip list and active Batch details | Roles with Batch permission |
| Master Data | Customer, GPS, Dashcam, dismantle history | Read by scope; official write Superuser only |
| Reports | Recurring report schedules and authorized exports | Role/scope dependent |
| Administration | Users, scopes, settings, audit, backup/recovery | Superuser only |
| My Profile | Own profile and password/session controls | All roles |

Global navigation must not imply global data scope. The server decides which records are returned.

## 3. Screen inventory

### 3.1 Authentication and first-use
- Sign In
- Session expired / device revoked
- First-use credential change or secure invite acceptance (final provisioning design unresolved)
- Register device / explain active device policy
- Offline lease warning and unlock
- Logout with unsynced-data warning

### 3.2 Dashboard
- My claimed Tickets by status.
- Tickets needing sync, conflict review, or evidence upload.
- My active Mobilization Batch and Batch PIC.
- Pending/Revision counts within scope.
- PIC verification tasks for authorized verifiers.
- System notices (quota/backup issues shown only to Superuser).
- No unbounded global counts; use bounded/precomputed metrics.

### 3.3 Ticket Queue
- Single Filter control.
- Filter contents: optional Customer only.
- Fixed page size 10; keyset next/previous behavior.
- No search field, status filter, or sort selector.
- Each row/card displays Ticket reference, type, Customer, Work Location where applicable, Vehicle ID where applicable, priority, status, created date, selected Supervisor, and current claim/owner summary where authorized.
- Revision items first, then oldest Ticket age, then stable Ticket ID (accepted UI v2 direction).
- Report Tickets without Work Location show a neutral “No work location” label, not an error.
- Claim action only when server says actor is eligible; handle race result by refreshing state without losing user context.

### 3.4 Create Ticket
Two explicit paths: **Operational Ticket** and **Report Ticket**. Do not show a single generic form that makes invalid fields mandatory.

Operational form:
- Customer (required).
- Work Location (required; options filtered by selected Customer).
- Ticket Type: Installation / Maintenance (PM) / Maintenance (Unplanned) / Dismantle / Download Log Data.
- Vehicle ID (required free text; no Vehicle Master autocomplete/validation in MVP).
- Priority (controlled; final options to be frozen).
- Summary/description.
- Supervisor/verifier (required, selected from eligible Supervisor list).
- Type-specific fields only when needed.
- Submit is online-only; show clear offline-disabled state.

Report form:
- Customer (required).
- Report title (required).
- Reporting category/period.
- Request source/requestor snapshot and scope fields as approved.
- Summary/description.
- Supervisor/verifier (required).
- No required Vehicle ID.
- No required Work Location.
- No hidden validation for Vehicle or Location.

### 3.5 Ticket Detail
Proposed sections/tabs:
1. Overview: reference, Customer, Work Location (if any), Vehicle ID (if any), type, priority, status, creator, selected Supervisor.
2. Ownership: claim history, current assigned Technician, execution state.
3. Work Progress: approved stage/checklist sequence and local/server state.
4. Evidence: required photos/documents with capture time, uploader, integrity/acknowledgement state.
5. Pending/Revision: controlled reason and history.
6. Verification: Supervisor decision, reason, timestamps.
7. Activity: append-only event history.
8. Batch: current/previous physical trip membership, if any.

Controls appear only for valid role, relationship, status and online/offline conditions. Do not let a client-side status dropdown mutate canonical Ticket state.

### 3.6 My Work
- Claimed/assigned Tickets grouped by state.
- IN_PROGRESS separated from claimed-but-not-started.
- Start Work action only for current active claim owner.
- Offline progress allowed only for previously authorized Ticket and valid 24-hour lease.
- Pending and Completion are explicit submission actions with confirmation and evidence completeness summary.
- READY_TO_SYNC shown as local pending, not server acceptance.

### 3.7 Mobilization Batch
- Batch list: OPEN, IN_PROGRESS, RETURNING, CLOSED, CANCELLED.
- Create Batch: Customer, exact Work Location, PIC defaults to creator; Supervisor designation/reassignment as authorized.
- Batch detail: trip state, PIC, Customer, Work Location, attached Tickets, claim/execution state per Ticket, event history.
- Add Ticket only OPEN/IN_PROGRESS.
- Suggested Tickets after first claim: same Customer and exact Work Location; user selects none/some/all.
- No forced claim or automatic membership.
- Return action moves Batch to RETURNING and disables add.
- Close requires no active execution and explicit disposition of claimed-but-unstarted Tickets.
- Closing Batch must not change member Ticket statuses.
- Report Ticket is never suggested for or attached to physical Batch.

### 3.8 Master Data
Customer list/detail:
- Customer Name, Customer Code, PIC1/PIC2, Work Locations.
- Active GPS count and Dashcam count are derived.
- Combined dismantle history is read-only derived view.
- Customer code/PIC history is accessible to authorized users.

GPS list/detail:
- Customer, status, GPS type, Vehicle ID, Unit ID, Vehicle Type, Installation Date, IMEI, SN, GSM, Features, Lastcheck, Dismantle Date.
- No GPS Online/Offline control.

Dashcam list/detail:
- Customer, status, Dashcam type, connection status, Vehicle ID, Unit ID, Vehicle Type, Installation Date, IMEI, SN, GSM, Memory Card, Channel Count, Features, Lastcheck, Dismantle Date.
- Offline disables/clears Unit ID and GSM as specified.
- Nonactive disables/clears GSM and requires Dismantle Date.

Only Superuser can validate/edit official Master Data. Operational users submit provisional facts/evidence through Ticket workflow.

### 3.9 Reports
- Schedule list: Daily/Weekly/Monthly, Active/Paused/Inactive, current version, next current-period run.
- Schedule detail: immutable version history and generated period records.
- Report Ticket work output and verification use common Ticket detail.
- Standard exports separate from Report Ticket work.
- Do not display a “catch up missed periods” control; current decision is no backfill.

### 3.10 Administration
Superuser-only:
- Users and role/status.
- Effective-dated Work Location scope.
- Registered devices and revocation.
- Controlled type/options and system settings.
- Audit search.
- Backup/restore status and recovery workflow.
- Feature flags.
- No secret/token display.

### 3.11 Profile
Self-view fields: photo, employee number, title, assigned location, join date, status. User may change own password through the approved identity-provider flow. User cannot edit role, title, assignment location or account status.

## 4. Important UI state patterns

| State | Required presentation |
|---|---|
| Online and authorized | Normal action with current server state |
| Offline but authorized | Offline banner; only previously authorized work actions enabled |
| Offline lease expired | Read-only local view; no new offline work mutation until reauthorization |
| READY_TO_SYNC | Explicit “Ready to sync”; not “Submitted” or “Saved to server” |
| SYNCING | Progress state; prevent duplicate user submission but preserve retry identity |
| SYNC_FAILED | Error and retry; local data retained |
| CONFLICT_REVIEW | Explain server conflict; preserve local evidence; no silent overwrite |
| SERVER_ACKNOWLEDGED | Confirm canonical server acceptance and returned status/version |
| Quota deferred | Explain operation deferred; do not imply data loss or paid upgrade |
| Feature disabled | Explain unavailable action; do not expose technical stack detail |

## 5. Form and validation behavior

- Required fields are marked consistently.
- Customer selection controls Work Location options.
- Operational and Report forms have separate schemas.
- Vehicle ID is a free-text field for Operational Tickets only.
- Report Ticket has no required Vehicle ID or Work Location.
- Show server validation errors next to relevant fields and preserve all non-sensitive user input.
- Confirm destructive/privileged actions with a reason field and clear impact.
- Prevent double-submit with idempotent command identity, not only a disabled button.
- Use WITA display for business dates/times; number formatting follows 1.250,50 and IDR.

## 6. Accessibility and responsive requirements

- Touch targets suitable for field use.
- High-contrast status labels; status never communicated by color alone.
- Keyboard navigable desktop flows.
- Labels and error messages programmatically associated with fields.
- Do not rely on hover-only controls.
- Layout adapts to narrow Android screens without horizontal scrolling for primary workflows.
- Evidence capture/upload remains usable with intermittent network.

Exact browser/Android support matrix, minimum viewport, and performance budgets remain to be specified before build authorization.

## 7. Text wireframe examples

### Ticket Queue — mobile

    [PT TPB]                         [Profile]
    Ticket Queue
    [Filter: Customer ▼]
    ------------------------------------------------
    TPB-TKT-2026-000123       [REVISION]
    Customer A · Site Workshop
    Vehicle: LV-002
    Created: 24 Dec 2026
    [Open Ticket]
    ------------------------------------------------
    TPB-TKT-2026-000124       [URGENT]
    Customer B · Pit Area
    Vehicle: DT-014
    Created: 24 Dec 2026
    [Open Ticket]
    ------------------------------------------------
    [Load next 10]

### Operational Ticket — create

    Create Ticket
    Type: Operational
    Customer*          [Select Customer]
    Work Location*     [Select Location]
    Ticket Type*       [Select Type]
    Vehicle ID*        [Enter Vehicle ID]
    Priority*          [Select Priority]
    Summary*           [Enter work summary]
    Supervisor*        [Select Supervisor]
    [Create Ticket]  (online only)

### Report Ticket — create

    Create Ticket
    Type: Report
    Customer*          [Select Customer]
    Report Title*      [Enter title]
    Report Category*   [Daily / Weekly / Monthly / Custom]
    Reporting Period*  [Select period]
    Request Details    [Enter details]
    Supervisor*        [Select Supervisor]
    [Create Ticket]  (online only)

## 8. UX approval checklist

- [ ] Navigation labels and role visibility approved.
- [ ] Dashboard metrics and privacy scope approved.
- [ ] Operational vs Report creation paths approved.
- [ ] Queue card fields and comparator approved.
- [ ] Ticket Detail sections and evidence interaction approved.
- [ ] Claim/start/pending/completion/verification flows approved.
- [ ] Batch create/add/return/close flows approved.
- [ ] Master Data list/detail fields approved.
- [ ] Offline/conflict/error patterns approved.
- [ ] Responsive Android and desktop wireframes reviewed.
- [ ] English terminology glossary approved.
- [ ] Accessibility and device support matrix approved.

**End of UI/UX Specification v0.1**


## Binding UX Decision Addendum (2026-12-24)

- Ticket Queue remains search-free, with Customer filter only, page size 10, and REVISION → oldest created → Ticket ID ordering.
- Ticket Detail progress uses the six ordered stages in [Work Stage/Evidence v1.0](../workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md). Each operational stage presents a photo capture control and its structured checklist. Report Ticket presents source/document upload and final PDF output instead of field-photo requirements.
- Batch screen presents two physical activities only: Outbound Mobilization and Return Mobilization. It requests one photo at each activity; no GPS/odometer controls.
- Customer Master fields and GPS/Dashcam forms follow [Master Data Final Specification v1.0](../data/MASTER-DATA-FINAL-SPECIFICATION-v1.0.md). Do not display a combined dismantle-history field in Customer Master.
- Role actions: Manager is monitoring/reporting only; no Claim/Execute/Verify. Ticket cancellation is requested by other roles and executed by Superuser only. Selected Supervisor cannot self-verify.
- First-use account flow uses a one-time random activation code and forced password creation; no predictable NIK-derived credential.
- Offline lease is 24 hours; revoked/offline state must not claim remote wipe. Unsynced evidence stays recoverable.



## Binding Closed/History List Addendum

The Closed/History list includes both CLOSED and CANCELLED Tickets, visibly distinguished by their canonical status. CANCELLED is not shown as successful completion. No hard-delete button/action is presented in the UI.

