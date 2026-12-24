# Migration Import Templates and Validation Rules v1.0 — PT TPB OMS

## 1. Purpose

These CSV templates define the minimum source shape for a future synthetic/dry-run migration. They contain headers only and no PT TPB employee/customer/device data. Do not populate with production data until the source inventory and authorization are confirmed.

Templates:
- `templates/customers.csv`
- `templates/work_locations.csv`
- `templates/gps_devices.csv`
- `templates/dashcam_devices.csv`
- `templates/dismantle_transactions.csv`
- `templates/users.csv`
- `templates/user_location_scopes.csv`
- `templates/report_schedules.csv`

## 2. Import order

1. Customers.
2. Work Locations.
3. Users and role assignments (account activation remains separate; do not import passwords).
4. Effective-dated user/location scopes.
5. GPS Master and Dashcam Master as PENDING_VALIDATION.
6. Dismantle transaction history linked to imported device identities and source references.
7. Report schedules after owner/verifier accounts and Customer records are validated.

## 3. Field normalization

- Trim leading/trailing whitespace; preserve source raw values in a quarantined import report.
- Preserve employee numbers and Customer Codes as strings; never cast identifiers to numbers.
- Normalize phone numbers to E.164 where possible; preserve original value for exception review.
- Normalize dates to ISO 8601 date/time; all business timestamps are interpreted/stored with WITA context and canonical UTC instants.
- Do not auto-correct or fuzzy-merge Customer Codes, IMEI, SN, Unit ID or GSM.
- Identity uniqueness is checked by same field type across active GPS and Dashcam records. Dismantled identity may be reused only after active period is closed; retain historical values.
- Vehicle ID may repeat across Customers; do not deduplicate by Vehicle ID alone.
- Customer Active GPS/Dashcam counts are recalculated from validated active records; source scalar counts are ignored.
- PIC1 Name/Phone mandatory; PIC2 Name/Phone optional as a pair.
- GPS SN/IMEI/Unit ID/GSM mandatory. Dashcam IMEI mandatory; SN/GSM optional subject to connection/status rules.
- Pending Validation devices are not eligible for Maintenance/Dismantle until Superuser validation.
- Dismantle must be linked to an existing device and source Dismantle Ticket/reference; unresolved links are quarantined, not guessed.

## 4. Validation and reconciliation report

Each dry run must output:
- source file and row number;
- raw source values (restricted access);
- normalized candidate values;
- validation rule ID;
- severity: ERROR / WARNING / INFO;
- proposed action;
- reviewer and final disposition.

No silent data correction. ERROR rows are quarantined. WARNING rows require explicit Superuser disposition. Record counts before/after import and checksum/hash of each source file.

## 5. User roster and location scope

The user template contains no password or activation code. Account activation is created separately through the one-time random code process. Location scope must be explicit and effective-dated. Do not infer access from job title, Customer PIC, Batch membership or previous site assignment.

## 6. Migration boundary

Initial migration includes active Customer, Work Location, GPS/Dashcam records, installation periods and linked Dismantle history necessary to preserve device identity. Legacy Ticket history is excluded unless a separately approved source mapping passes quality review. KKH must remain untouched; only an explicitly authorized export may be used, and no direct KKH database connection is allowed.

## 7. Current source inventory status

No actual company Customer/Device/user source files were available in the repository at this audit. Therefore actual row-level source profiling and migration dry run cannot be truthfully marked complete. The templates and mapping rules are complete; source data remains an external operational input.

**End of Migration Import Templates and Validation Rules v1.0**
