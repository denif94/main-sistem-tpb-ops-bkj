# Data Migration and Initial Data Preparation Plan v2.0 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-MIG-002 |
| Version | 2.0 |
| Status | Planning baseline; source inventory and mapping not approved |
| Depends on | PRD v2.0; Data Dictionary v2.0; Security Threat Model |
| Build authorization | Not granted |

## 1. Scope and exclusions

This plan covers preparation for initial Customer, Work Location, GPS/Dashcam and user data loading, if the owner later approves it.

Explicit exclusions:
- Do not migrate, modify, connect, or replace the existing KKH application.
- Do not use KKH production databases or exports in POC.
- Do not assume any particular spreadsheet, Drive file, database or legacy dataset is the approved source.
- Do not import employee/customer/device personal or operational data until source, purpose, authorization, minimization and access are approved.

## 2. Source inventory required

Before any migration, create a source register with:
- source name and owner;
- system/file type and exact version/date;
- record categories and estimated row counts;
- data classification and personal/sensitive fields;
- authoritative fields and known duplicates;
- date/timezone semantics;
- source access method and access approval;
- extraction checksum and immutable raw snapshot location;
- retention and deletion rules;
- responsible data steward.

No source dataset is assumed by this plan. User authority to use PT TPB data does not remove the need to protect credentials, tokens, personal information and restricted records.

## 3. Data categories and target mapping

| Source category | Target entity | Required validation |
|---|---|---|
| Customer master | customers | unique Customer Code; name; status; PIC contact completeness |
| Customer code history | customer_code_history | effective date; no overlapping current code |
| Customer contacts | customer_pic_history | PIC1 name/phone; PIC2 optional pair completeness |
| Site/location list | work_locations | Customer ownership; unique code within Customer; active state |
| GPS list | gps_devices | IMEI required; same-type identity uniqueness; status/date consistency |
| Dashcam list | dashcam_devices | IMEI required; connection/status constraints; memory card option |
| Installation history | device_installation_periods | chronological periods; no overlapping active period |
| Dismantle history | device_dismantle_events | device relation; dismantle date; source evidence |
| Employee roster | users | approved identity mapping; role; status; effective location scope |
| Legacy Ticket records | tickets/events | Not in initial migration scope unless separately approved and mapped |

## 4. Mapping rules

- Preserve source record ID as a migration reference, not as the target primary key unless explicitly approved.
- Generate new opaque target IDs.
- Never fabricate missing IMEI, SN, GSM, Vehicle ID or installation dates.
- Preserve original source values and normalized values for fields where correction/normalization is necessary.
- Customer Code changes must preserve code history.
- GPS and Dashcam identity comparisons are same-field-type only.
- A physical device reused after dismantle retains identity and has multiple installation periods.
- If a device identity is ambiguous or duplicate, place it in an exception queue; do not auto-merge.
- Unknown Customer/Location links remain unresolved; do not create guessed Master Data.
- No Report Ticket should receive a dummy Vehicle ID or Work Location.
- No Operational Ticket may be imported without Customer, controlled Work Location and Vehicle ID; place incomplete records in an exception file.

## 5. Data quality and reconciliation

Required checks:
- row counts by entity and status;
- duplicate Customer Code;
- duplicate IMEI/SN/Unit ID/GSM by same field type;
- invalid Customer/Location relationships;
- invalid active/nonactive dates;
- overlapping installation periods;
- missing required PIC1 contact;
- GPS/Dashcam status consistency;
- orphaned dismantle/install events;
- invalid dates or ambiguous timezone;
- encoding and whitespace normalization;
- duplicate source rows and conflicting versions.

Every rejected or unresolved record receives:
- source row identifier;
- reason code;
- original source values;
- suggested resolution (not automatic);
- responsible data steward;
- disposition and approval.

## 6. Migration execution stages

1. Inventory and approve source.
2. Freeze an immutable raw snapshot and checksum.
3. Profile data and produce quality report.
4. Create explicit source-to-target mapping.
5. Normalize into staging tables/files without touching canonical target.
6. Run validation and exception report.
7. Obtain Superuser/data-owner approval.
8. Dry-run into isolated environment.
9. Reconcile counts, identities, relationships and history.
10. Test application workflows against migrated synthetic/masked sample.
11. Obtain owner go/no-go approval.
12. Perform controlled import only after production environment is approved and backed up.
13. Reconcile production counts and checksums.
14. Record import ID, operator, source checksum, target migration version and outcome.

## 7. Rollback and correction

- Preserve the pre-import snapshot.
- Use idempotent migration IDs.
- Prefer a tested reverse mapping or forward correction; do not delete unrelated records.
- Never overwrite the only raw source snapshot.
- If identity conflicts arise, stop the affected entity import.
- All corrections after activation require versioned audit and owner approval where business facts change.

## 8. Acceptance criteria

- Every source is approved and versioned.
- Every mapped field has a documented transformation.
- No missing critical identity is fabricated.
- All validation exceptions are resolved or explicitly excluded.
- Counts and checksums reconcile.
- Restore point exists and has been verified.
- No KKH dependency or change is introduced.
- Owner approves the import scope and go/no-go.

**End of Data Migration and Initial Data Preparation Plan v2.0**


## Final Migration Policy Addendum (2026-12-24)

- No Vehicle Master migration or creation.
- Import Customer, controlled Work Location, GPS Master, Dashcam Master and linked Dismantle history only after source inventory, authorization and profiling.
- Customer Code is immutable; duplicate/ambiguous codes are quarantined, never auto-merged.
- Device identities are normalized by same field type; do not compare unlike identifiers.
- Vehicle ID may repeat across Customers; enforce at most one active GPS and one active Dashcam for the same Customer + Vehicle ID.
- GPS requires SN/IMEI/Unit ID/GSM; Dashcam requires IMEI, with SN/GSM optional under status rules.
- Pending Validation rows are provisional and cannot support Maintenance/Dismantle until Superuser validation.
- Dismantle history is imported as linked transactions; installation periods remain separate and immutable.
- Customer active device counts are recalculated from validated ACTIVE device rows; never trust imported count totals.
- Initial migration scope is active Customer/Location/device records plus history required to preserve identity, installation and dismantle audit. Legacy Ticket history is excluded unless a separate quality-reviewed mapping is approved.


## Import Template Pack (2026-12-24)

Use [IMPORT-TEMPLATES-AND-VALIDATION-v1.0.md](IMPORT-TEMPLATES-AND-VALIDATION-v1.0.md) and the header-only CSV files under `templates/`. The templates contain no company data. Source profiling and dry run remain pending because no actual Customer/Device/user source files were present in the repository during the final audit.
