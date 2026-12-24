# Report Ticket Specification v2.0 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-REPORT-002 |
| Version | 2.0 |
| Status | Consolidated specification; final form and schedule addenda are binding |
| Depends on | PRD v2.0; State Machine v2.0; Decision Register |
| Build authorization | Not granted |

## 1. Purpose and domain boundary

A Report Ticket is a Ticket type representing a request to prepare or deliver a report. It uses the common Ticket lifecycle, ownership, evidence, verification and audit model. It is not a Ticket Group and is not a Mobilization Batch.

A Report Ticket is not automatically an export job. The Ticket tracks the requested work, responsible Processor, documentation, final output evidence and Supervisor verification. Standard system exports remain a separate Reporting module capability.

## 2. Required and excluded fields

| Field | Rule |
|---|---|
| Ticket Type | Fixed REPORT |
| Customer | Required; active Customer |
| Vehicle ID | Not required; do not make it mandatory |
| Work Location | Not required; do not make it mandatory |
| Report Title | Required |
| Report Category | Daily / Weekly / Monthly / Ad Hoc |
| Reporting Period | Required and normalized in WITA |
| Request Source | Controlled list; final values to be confirmed from request channels |
| Requestor Name | Optional; defaults to creator/schedule owner when blank |
| Requestor Contact | Optional |
| Request Description / Scope | Required enough to define deliverable; exact field constraints in API schema |
| Ticket Creator | Authenticated user |
| Selected Supervisor | Required at creation as verifier, per common Ticket rule |
| Processor | Assigned through normal claim/dispatch process |
| Final Output | Final PDF output required before completion; supporting source files may be attached under the global evidence policy |

A Report Ticket without Vehicle ID or Work Location is valid. No hidden validation may infer or demand these fields.

## 3. Relationship to Mobilization Batch

A Report Ticket does not represent field travel to a vehicle or physical Work Location. It must not be added to a Mobilization Batch. The system must not create a dummy Work Location or dummy Vehicle ID to satisfy a Batch or Operational Ticket constraint.

If a future report task genuinely requires field mobilization, create a separate Operational Ticket for the physical field work and link it to the Report Ticket through an explicitly designed relation; do not overload Report Ticket fields.

## 4. Common Ticket lifecycle

- Create online → QUEUED.
- Claim online → status remains QUEUED.
- Start → IN_PROGRESS.
- Pending → PENDING; active execution/claim ends.
- Submit final output → AWAITING_VERIFICATION.
- Selected Supervisor approves → CLOSED.
- Selected Supervisor returns → REVISION with controlled reason.
- Revision work requires new claim and Start.
- Cancellation follows the common online authorization and reason policy.

The 00:00 WITA automatic Pending job applies to unfinished claimed/started Report Tickets as well as Operational Tickets unless a later owner decision explicitly excludes them. The job does not change AWAITING_VERIFICATION.

## 5. Report progress and evidence

Report work progress uses the common Ticket work-packet/evidence framework. The exact number/names of progress stages and required intermediate evidence must be defined in the current Stage/Evidence Matrix; the old eight-stage Group workflow is not automatically inherited.

Minimum completion rule:
- a final deliverable must be attached or referenced;
- evidence metadata includes file/reference identity, creator, timestamps, integrity data, and Ticket relation;
- original submitted evidence is retained when a corrected version is added;
- completion cannot be accepted solely because a free-text note says “done”.

Permitted output formats and maximum size remain unresolved. External links are references only; the system does not guarantee remote availability or access rights.

## 6. Reporting periods and recurring schedules

Business period boundaries use Asia/Makassar (WITA).

Candidate period types:
- Daily: one WITA calendar date.
- Weekly: Monday through Sunday; recurring generation runs Monday 00:00 WITA for the immediately completed prior week.
- Monthly: one WITA calendar month.
- Custom: explicit start/end dates where manually requested; recurring Custom schedules are not part of MVP unless approved.

Recurring schedule rules already decided:
- frequencies: Daily, Weekly, Monthly;
- generate only the current period;
- no catch-up/backfill of missed periods;
- Ticket Creator is owner;
- Supervisor selected in schedule/Ticket configuration is verifier;
- schedule versions are append-only;
- generation is idempotent by schedule + normalized period;
- edits affect future generated Tickets only;
- generated Tickets are not automatically claimed, started, completed, or closed.

Binding schedule semantics and standard report contents are defined in the Binding Report Schedule Addendum below. No custom recurring schedule is part of MVP; Ad Hoc is a manual Report Ticket category.

## 7. Permissions and data scope

- All four active roles may create a Report Ticket online, subject to Customer visibility/scope.
- Processing requires a valid claim/assignment and normal Ticket execution rules.
- Verification requires the selected/effective Supervisor permission.
- Report visibility is based on Customer scope because Work Location may be null.
- No Report Ticket access is granted by a fake Work Location.
- Standard export permission is separate from Report Ticket creation/processing.

Final role permissions are closed in Permission Matrix v2.0 and its Final Permission Addendum: Manager is view/monitor/report-export only; Manager cannot verify or cancel. Only Superuser executes cancellation.

## 8. Report Ticket data integrity

- Customer is a required foreign key; no Vehicle ID/Work Location requirement.
- Report period is stored in normalized WITA dates, not inferred from title.
- Generated recurring Tickets snapshot the schedule ID and immutable schedule version.
- A later schedule edit must not mutate an already generated Ticket.
- Duplicate scheduler retry must return the same generated Ticket/receipt.
- One failed period generation must not silently create duplicate Tickets or consume a reference without a successful canonical create.
- Report Ticket remains independent from physical Batch membership.

## 9. Acceptance criteria

1. Report Ticket can be created with Customer and without Vehicle ID or Work Location.
2. API rejects a missing Customer.
3. API does not demand or auto-create Vehicle ID/Work Location for Report.
4. Report Ticket cannot be added to Mobilization Batch.
5. Report Ticket follows the common Ticket status lifecycle and selected Supervisor verification.
6. Pending at WITA midnight applies consistently to unfinished Report Tickets.
7. Completion without final deliverable is rejected.
8. Evidence is immutable/versioned and retained until server acknowledgement and retention rules permit lifecycle action.
9. Recurring schedules use WITA and create only current periods; no backfill.
10. Schedule versions are append-only and generated Ticket snapshots remain stable.
11. Retry is idempotent by schedule + normalized period.
12. Customer-scope authorization works even when Work Location is null.
13. All create, update, generate, verify, revision, cancel and export actions are audited.

**End of Report Ticket Specification v2.0**


## Binding Report Schedule Addendum (2026-12-24)

The exact schedule and report template defaults are now defined:
- Daily schedule runs at 00:00 WITA and creates a Report Ticket for the immediately completed previous WITA calendar day. The boundary orchestrator applies daily Pending transitions first, then generates the report snapshot.
- Weekly schedule runs Monday 00:00 WITA for the immediately completed Monday-Sunday week.
- Monthly schedule runs on the first calendar day at 00:00 WITA for the immediately completed previous calendar month.
- One generated Report Ticket per active schedule + Customer + normalized completed period; generation is idempotent. Snapshot is taken after the Pending boundary transition so unfinished work is represented as Pending at period close.
- A missed run is not backfilled. Superuser may create a separate manual Report Ticket.
- Standard report contents: Ticket counts by type/status; Customer/Work Location; Technician/processor; Pending/Revision reasons; repair outcomes/parts; Batch trip summary; completion/verification status. All period boundaries and generation timestamps use WITA.
- Generated Ticket owner is the schedule creator; verifier is the selected Supervisor. Schedule versions are append-only; changes affect future periods only.
- Report Ticket work uses six progress stages as a control framework, but evidence is source/document-based rather than six field photos. Final PDF/output is mandatory.
See [Final Decisions v1.0](../readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md).



## Final Report Ticket Form Contract

Required fields:
- Customer.
- Report Category: Daily, Weekly, Monthly or Ad Hoc.
- Report Title.
- Period Start and Period End (WITA business dates).
- Selected Supervisor verifier.

Optional:
- Requestor display name and contact; defaults to Ticket creator if blank.
- Request details/context.
- Supporting source files.

Report Ticket must not require Vehicle ID or Work Location and cannot join a Mobilization Batch. For recurring generation, requestor/owner is the schedule owner. Final PDF output is mandatory before completion. Requestor and verifier are separate identities.



## Consistency correction notice (2026-12-24)

Where earlier paragraphs retain candidate values, the binding rules are: Category Daily/Weekly/Monthly/Ad Hoc; requestor fields optional and default to creator/schedule owner; Customer, Report Title, Period Start/End and selected independent Supervisor required; Vehicle ID and Work Location not required; no Batch membership; final PDF required before completion. Manager cannot verify; only Superuser executes cancellation. Do not implement older Custom recurring or Group workflow rules.
