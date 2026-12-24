# PT TPB Operational Ticket Catalogue — MVP

**Status:** Owner-provided operational values, 2026-12-24  
**Scope:** Ticket type options, maintenance/repair outcomes, Pending reasons, Revision reasons, evidence verification, and one-trip Mobilization Batch example.

## 1. Ticket types

| Display label | Stable code | Vehicle ID |
|---|---|---|
| Installation | `INSTALLATION` | Required free text |
| Maintenance (PM) | `MAINTENANCE_PM` | Required free text |
| Maintenance (Unplanned) | `MAINTENANCE_UNPLANNED` | Required free text |
| Dismantle | `DISMANTLE` | Required free text |
| Download Log Data | `DOWNLOAD_LOG_DATA` | Required free text |
| Report | `REPORT` | Not applicable |

For the five operational Ticket types, Customer, Work Location, and non-empty Vehicle ID are required. Vehicle ID is not validated against a Vehicle Master in the initial MVP. Report Ticket requires Customer only; Work Location and Vehicle ID are not applicable.

## 2. Maintenance and repair outcomes

These are controlled outcome selections. The user-provided labels are preserved.

| Display label | Stable code |
|---|---|
| Re-Setting Module | `RE_SETTING_MODULE` |
| Re-Wiring Power | `RE_WIRING_POWER` |
| Re-Position Module | `RE_POSITION_MODULE` |
| Re-Install Module | `RE_INSTALL_MODULE` |
| Refresh GSM | `REFRESH_GSM` |
| Replace Part (Module) | `REPLACE_PART_MODULE` |
| Replace Part (GSM) | `REPLACE_PART_GSM` |
| Replace Part (Power Cable) | `REPLACE_PART_POWER_CABLE` |
| Replace Part (Antenna) | `REPLACE_PART_ANTENNA` |
| Replace Part (Fuse) | `REPLACE_PART_FUSE` |
| Replace Part (Bracket) | `REPLACE_PART_BRACKET` |
| Replace Part (SDCard) | `REPLACE_PART_SDCARD` |

## 3. Pending reasons

| Display label | Stable code |
|---|---|
| No Vehicle (Breakdown) | `NO_VEHICLE_BREAKDOWN` |
| No Vehicle (Operational) | `NO_VEHICLE_OPERATIONAL` |
| No Vehicle (Not on Site) | `NO_VEHICLE_NOT_ON_SITE` |
| Raining | `RAINING` |
| Reschedule by Customer | `RESCHEDULE_BY_CUSTOMER` |
| Reschedule by Supervisor | `RESCHEDULE_BY_SUPERVISOR` |
| Not Bringing Spare parts | `NOT_BRINGING_SPARE_PARTS` |
| Module Error | `MODULE_ERROR` |
| User Health Issues | `USER_HEALTH_ISSUES` |
| Permit Blocked | `PERMIT_BLOCKED` |
| No Pick Up | `NO_PICK_UP` |
| Customer cannot be reached | `CUSTOMER_CANNOT_BE_REACHED` |
| Site Incident | `SITE_INCIDENT` |

## 4. Revision reasons

| Display label | Stable code |
|---|---|
| Wrong Setting | `WRONG_SETTING` |
| Wrong Parts | `WRONG_PARTS` |
| Detail incomplete | `DETAIL_INCOMPLETE` |
| Fake Documentation | `FAKE_DOCUMENTATION` |

## 5. Evidence and verification

- Photo evidence follows the applicable standard work practice.
- The application does not automatically score, classify, or reject photo evidence.
- The authorized verifier reviews the submitted evidence directly.
- No additional predefined Supervisor rejection conditions were supplied.
- If the verifier returns work for correction, the Ticket enters REVISION using one of the controlled Revision reasons above.

## 6. Mobilization Batch example

1. Supervisor A creates multiple operational Tickets for different Vehicle IDs belonging to Customer A and the same Work Location.
2. Technician A claims the eligible Tickets for that Customer/Work Location and selects the subset to include in one Mobilization Batch. Claim and Batch membership remain separate operations.
3. Technician A is the Batch PIC by default when creating the Batch, unless a Supervisor designates another PIC.
4. Customer A picks up Technician A at Point A and transports the Technician to the Customer's Work Location.
5. Technician A works on the available vehicles. Each Ticket is completed independently when its vehicle is available. A Ticket that cannot be completed is placed in PENDING with the applicable reason; it is not falsely marked complete.
6. Customer A transports Technician A back to Point A. The Batch records the actual trip/return and is closed by its PIC or authorized Supervisor when the trip is complete.
7. Closing the Batch does not close, verify, or cancel its Tickets. Any Ticket not completed remains in its own valid status and can be continued on a later trip using a new Batch.

A Batch remains a representation of one physical trip, not a work-order group. A Batch is limited to one Customer and one exact Work Location by default. It can contain multiple Tickets for different Vehicle IDs at that Customer/Work Location.

## 7. Configuration and validation rules

- Stable codes are internal values; UI displays the labels in this document.
- Do not accept arbitrary values for Ticket Type, maintenance/repair outcome, Pending reason, or Revision reason.
- A pending reason is required only while Ticket status is PENDING.
- A Revision reason is required only while Ticket status is REVISION.
- Vehicle ID is required for operational Ticket types and absent for Report.
- New operational options may be added later through a controlled catalogue change; they are not free-text MVP fields.
