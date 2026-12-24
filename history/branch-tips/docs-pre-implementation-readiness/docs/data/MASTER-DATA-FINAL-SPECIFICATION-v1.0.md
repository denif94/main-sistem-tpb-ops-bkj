# Master Data Final Specification v1.0 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-MD-001 |
| Version | 1.0 |
| Status | Consolidated owner rules and analyst completion |
| Authority | PRD v2.0 + Final Business and Analyst Decisions v1.0 |
| Build authorization | Not granted |

## 1. Master Data scope

MVP Master Data consists of Customer, Work Location, GPS Master, Dashcam Master and linked Dismantle transaction history. There is **no Vehicle Master**. Vehicle ID is a business attribute, not a globally unique entity.

Only Superuser may create, validate, edit or deactivate official Master Data. Other roles may submit provisional facts and supporting Ticket evidence. PENDING_VALIDATION records cannot be used for Maintenance or Dismantle.

## 2. Customer Master

| Field | Required | Rule |
|---|---:|---|
| Customer Name | Yes | Display name |
| Customer Code | Yes | Unique; immutable once created/used in transaction |
| Customer Location | Yes | One or more controlled Work Location records |
| PIC1 Name | Yes | Mandatory primary contact |
| PIC1 Phone | Yes | Mandatory |
| PIC2 Name | No | Optional |
| PIC2 Phone | Conditional | Mandatory if PIC2 is supplied |
| Active GPS Unit | Calculated | Count of validated ACTIVE GPS records |
| Active Dashcam Unit | Calculated | Count of validated ACTIVE Dashcam records |

Do not add a combined GPS+Dashcam history field to Customer Master. Device dismantle history is available through the separate linked Dismantle Master/transaction history.

Customer Code is immutable. If a code is entered incorrectly, Superuser performs an audited correction with preserved old value and reference snapshots; normal edit is not allowed. Work Location Code is unique within its Customer. Operational Ticket and Batch use an exact controlled Work Location belonging to the same Customer.

## 3. Vehicle identity policy

- No Vehicle Master.
- Vehicle ID required on Operational Ticket and GPS/Dashcam records.
- Vehicle ID may repeat and is not globally unique.
- Same Vehicle ID may be used by different Customers.
- For one Customer + Vehicle ID, maximum one ACTIVE GPS and one ACTIVE Dashcam.
- License plate is optional and not a unique identity.
- Vehicle ID does not replace GPS/Dashcam identity.

## 4. GPS Master

| Field | Required | Rule |
|---|---:|---|
| Customer | Yes | One active Customer at a time |
| Work Location | Yes | Location where currently installed |
| Vehicle ID | Yes | Free text; may duplicate under other Customers |
| GPS Type | Yes | APM, UECO, U1, A1, Other |
| SN | Yes | Unique by SN field across active GPS and Dashcam records |
| IMEI | Yes | Unique by IMEI field across active GPS and Dashcam records |
| Unit ID | Yes | Unique by Unit ID field across active GPS and Dashcam records |
| GSM | Yes | Unique by GSM field across active GPS and Dashcam records |
| Vehicle Type | Yes | Controlled or Other |
| Features | No | Optional feature selections from the approved device feature catalogue; Other requires explanation |
| Installation Date | Yes | Installation period start |
| Lastcheck | Yes | Last maintenance date; if never maintained, installation date |
| Status | Yes | PENDING_VALIDATION / ACTIVE / NONACTIVE |
| Dismantle Date | Conditional | Blank for ACTIVE; required for NONACTIVE |

GPS has no Online/Offline field. SN, IMEI, Unit ID and GSM are all mandatory and unique by same field type. Same physical device remains one identity record across installation periods.

## 5. Dashcam Master

| Field | Required | Rule |
|---|---:|---|
| Customer | Yes | One active Customer at a time |
| Work Location | Yes | Current installation location |
| Vehicle ID | Yes | Free text; may duplicate under other Customers |
| Dashcam Type | Yes | JC371, JC400, AI DASH CAM, MINI AI DASH CAM, Other |
| IMEI | Yes | Mandatory and unique |
| SN | No | Optional; unique if present |
| GSM | Conditional | Required when Online and Active; blank when Offline or Nonactive |
| Unit ID | Conditional | Required when Online; blank when Offline |
| Connection Status | Yes | ONLINE / OFFLINE |
| Memory Card | Yes | 64GB, 128GB, 256GB, 512GB, 1TB, Other |
| Channel Count | Conditional | Positive integer supported by the Dashcam model; blank if not applicable |
| Vehicle Type | Yes | Controlled or Other |
| Features | No | Optional feature selections from the approved device feature catalogue; Other requires explanation |
| Installation Date | Yes | Installation period start |
| Lastcheck | Yes | Last maintenance date; if never maintained, installation date |
| Status | Yes | PENDING_VALIDATION / ACTIVE / NONACTIVE |
| Dismantle Date | Conditional | Blank for ACTIVE; required for NONACTIVE |

Memory-card capacities beyond 64GB are an analyst-completed option list pending model compatibility verification; unsupported capacities must not be offered in the UI.

## 6. Status and lifecycle rules

- PENDING_VALIDATION: record is provisional and unusable for Maintenance or Dismantle.
- ACTIVE: installed and usable; exactly one active Customer/location/Vehicle association.
- NONACTIVE: dismantled; Dismantle Date required; GSM blank.
- Dismantle is allowed only from ACTIVE and must reference a Dismantle Ticket/transaction.
- Dismantle creates a linked Dismantle Master transaction-history record, changes device status to NONACTIVE, closes the current installation period, and preserves device identity.
- Reinstallation creates a new installation period; it does not overwrite prior installation/dismantle dates.
- Transfer to another Customer requires Dismantle then new installation/validation.
- Maintenance is allowed only for ACTIVE devices.
- Dismantle is not allowed for PENDING_VALIDATION or NONACTIVE devices.
- Active device cannot be assigned to two Customers simultaneously.

## 7. Identity uniqueness and change evidence

Uniqueness is enforced separately for each identity field type across active GPS and Dashcam records: SN with SN, IMEI with IMEI, Unit ID with Unit ID, GSM with GSM. Dismantled identity values may be reused after the active period ends; historical values remain preserved. Never compare an IMEI value against an SN or other unlike field.

When an identity changes:
- retain old and new values in immutable history;
- capture old and new evidence photos;
- require Superuser validation before official Master Data update;
- for Module replacement, record old/new SN and IMEI as applicable;
- for GSM replacement, record old/new GSM;
- for GPS all four identity fields remain mandatory;
- for Dashcam IMEI remains mandatory, SN/GSM remain optional subject to connection/status rules.

## 8. Dismantle Master

Dismantle Master is a linked transaction history, not a duplicated copy of the current device record. Each record includes:
- dismantle transaction ID/reference;
- device type and device ID;
- Customer, Work Location, Vehicle ID snapshot;
- device identity snapshot (SN/IMEI/Unit ID/GSM);
- source Dismantle Ticket;
- dismantle date/time;
- actor and Superuser validation;
- before/after evidence attachment references;
- reason and audit event.

## 9. Derived counts and display

Customer Active GPS Unit and Active Dashcam Unit counts are calculated from validated ACTIVE device records at query time or from transactionally maintained counters with reconciliation. They are not manually editable. Customer Master does not contain combined dismantle history.

## 10. Acceptance tests

- Customer Code uniqueness and immutability.
- PIC1 mandatory; PIC2 optional but name+phone pair complete if supplied.
- Work Location Code unique within Customer.
- No Vehicle Master table or endpoint.
- Vehicle ID may repeat across Customers.
- Same Customer + Vehicle ID allows at most one active GPS and one active Dashcam.
- GPS SN/IMEI/Unit ID/GSM all required and unique by same type.
- Dashcam IMEI required/unique; SN/GSM optional subject to status/connection rules.
- PENDING_VALIDATION cannot be used for Maintenance/Dismantle.
- Dismantle only from ACTIVE; linked transaction record created; status becomes NONACTIVE.
- Lastcheck defaults to installation date if no maintenance exists.
- Active Dismantle Date blank; Nonactive Dismantle Date required.
- Offline Dashcam Unit ID and GSM blank; Nonactive GSM blank.
- Reinstallation creates new period; history remains immutable.
- Active counts reflect validated records only.

**End of Master Data Final Specification v1.0**
