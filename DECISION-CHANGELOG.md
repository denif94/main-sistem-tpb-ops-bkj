# Decision Change Log — Historical Interpretation

This is a warning map, not a canonical decision register. Verify current wording on branch `main`.

| Topic | Earlier direction in history | Current direction to verify on main |
|---|---|---|
| Work model | Group-centric / Work Packet experiments | Ticket-centric execution; optional Mobilization Batch is a separate physical-trip grouping. |
| Operational stages | Eight mixed stages including pickup/transport | Six Ticket stages; outbound/return mobilization are Batch activities. |
| Report Ticket | Mixed customer, vehicle, and location assumptions | Customer-only association; no Vehicle ID, Work Location or Batch membership; final report metadata/PDF per main. |
| Vehicle data | Vehicle Master / validated vehicle assumptions | No Vehicle Master; free-text Vehicle ID for Operational Tickets. |
| Claim and Batch | Group claim coupled to work and trip membership | Claim, Start Work, and Batch membership are separate. |
| Queue | Older filter, sort, and status proposals | Current queue policy on main only. |
| Daily Pending | Manual or alternative timeout proposals | WITA midnight auto-Pending policy; Awaiting Verification remains unchanged. |
| Report scheduling | Earlier scheduler timing/period assumptions | WITA 00:00 for completed period, after Pending transition; no catch-up/backfill. |
| Authentication | Firebase and device-auth POC | Firebase is only a candidate until explicitly approved/configured on main. |
| Storage/cost | Free-tier quota simulations | Rp0 multi-year evidence storage not proven; production remains HOLD. |

Do not treat this table as an implementation specification. It exists to alert readers to likely historical contradictions.
