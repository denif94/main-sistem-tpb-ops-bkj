# User Acceptance Test Scripts v1.0 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-UAT-001 |
| Version | 1.0 |
| Status | Script specification; execution pending |
| Data | Synthetic only until separately approved |

## UAT-TECH-01 — Technician operational Ticket
1. Sign in as active Technician with one assigned Work Location.
2. Create Installation Ticket with Customer, exact Work Location, Vehicle ID and selected Supervisor.
3. Confirm Ticket enters QUEUED and appears in scoped queue.
4. Claim online; verify Ticket remains QUEUED and claim owner is recorded.
5. Start; verify IN_PROGRESS and active execution owner.
6. Complete all six stages in order with structured checklist and required JPEG evidence.
7. Simulate offline progress; reload browser; verify evidence remains available only to the same account.
8. Reconnect and sync; verify server acknowledgement and no duplicate events.
9. Submit completion; verify AWAITING_VERIFICATION and claim/execution released.
10. Verify Technician cannot approve the Ticket.

Pass criteria: no out-of-scope access, no stage skipping, no evidence loss, no duplicate sync, no self-verification.

## UAT-SUP-01 — Supervisor dispatch, Batch and verification
1. Sign in as Supervisor with assigned Customer/Location scope.
2. Create a Ticket and dispatch it to a named Technician.
3. Create a Mobilization Batch for the same Customer and exact Work Location.
4. Add selected eligible Tickets; verify suggestions are optional and no Ticket is auto-claimed.
5. Record Outbound Mobilization photo and start Batch.
6. Confirm Batch membership does not change Ticket claim/execution ownership.
7. Record Return Mobilization photo; close Batch after no active execution and claimed-unstarted disposition.
8. Verify Batch close does not close or cancel member Tickets.
9. Open a completed Ticket assigned to this Supervisor; review evidence directly.
10. Approve or return to Revision with a controlled reason.

Pass criteria: one PIC, correct Batch lifecycle, no Ticket status mutation on Batch close, verifier independence and audit.

## UAT-MGR-01 — Manager monitoring/reporting
1. Sign in as Manager with configured scope.
2. View dashboard and scoped operational reports.
3. Export an authorized standard report.
4. Attempt Claim, Start, Verify and official Master Data edit.

Pass criteria: monitoring/reporting works within scope; Claim/Start/Verify/Master Data mutation are denied.

## UAT-SU-01 — Superuser administration and recovery
1. Sign in as Superuser.
2. Create a user and issue a random one-time activation code.
3. Activate account with user-created password; verify code cannot be reused and expires after 24 hours.
4. Assign role and effective Work Location scope.
5. Validate provisional Customer/Device data and review duplicate identity exceptions.
6. Revoke a registered device and register replacement.
7. Perform a reasoned force-release test in synthetic environment; verify audit and unsynced evidence conflict preservation.
8. Review backup status and RESTORE_VERIFIED record.
9. Confirm no setting enables paid billing or changes KKH.

Pass criteria: privileged actions audited; no shared credentials; scope/device controls work; no production data touched.

## UAT-RPT-01 — Report Ticket and recurring periods
1. Create Report Ticket with Customer only; leave Vehicle ID and Work Location absent.
2. Add requestor details and report scope/period.
3. Process through six report-control stages using source/document evidence.
4. Attach final PDF and submit completion.
5. Selected Supervisor verifies.
6. Simulate Daily, Weekly and Monthly scheduler at 00:00 WITA.
7. Confirm periods are previous day, previous Monday-Sunday, and previous month.
8. Repeat scheduler invocation; verify no duplicate Ticket.
9. Simulate missed run; verify no catch-up/backfill.

Pass criteria: Customer-only Report Ticket valid, no Batch membership, final PDF required, periods and idempotency correct.

**Execution record template:** Test ID, tester, role, synthetic dataset ID, exact commit SHA, device/browser, steps, expected, actual, evidence link, defects, pass/fail, date/time WITA.



### Report Ticket form details

For UAT-RPT-01, confirm Report Category, Report Title, Period Start/End and selected Supervisor are required. Leave Requestor display name/contact blank and verify it defaults to creator/schedule owner. Confirm the selected verifier is a different authorized Supervisor.

