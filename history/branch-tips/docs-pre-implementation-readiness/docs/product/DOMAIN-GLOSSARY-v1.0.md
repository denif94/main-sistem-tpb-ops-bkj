# Domain Glossary v1.0 — PT TPB OMS

| Term | Definition |
|---|---|
| Customer | Contracting/service customer record; parent of controlled Work Locations. |
| Customer Code | Unique immutable customer identifier. |
| Work Location | Controlled operating destination belonging to exactly one Customer. |
| Vehicle ID | Free-text vehicle identifier; not a Vehicle Master key and may repeat across Customers. |
| GPS Master | Authoritative GPS device identity/status record. |
| Dashcam Master | Authoritative dashcam device identity/status record. |
| Dismantle Master | Linked dismantle transaction history; not a duplicated device master. |
| Installation Period | Immutable interval during which a physical device is installed at a Customer/Location/Vehicle. |
| Pending Validation | Provisional device record not eligible for Maintenance/Dismantle until Superuser validation. |
| Ticket | Independent operational or report work item with its own lifecycle and evidence. |
| Operational Ticket | Installation, Maintenance (PM), Maintenance (Unplanned), Dismantle or Download Log Data. Requires Customer, Work Location and Vehicle ID. |
| Report Ticket | Request to prepare/deliver a report; requires Customer only and cannot join Batch. |
| Claim | Online atomic reservation of a Ticket by one eligible user; does not change Ticket status. |
| Execution | Work ownership created by Start after Claim. |
| Mobilization Batch | One physical trip for one Customer and exact Work Location; membership is optional. |
| Batch PIC | One accountable person for physical trip activities and closure. Does not inherit Ticket execution ownership. |
| Ticket Stage | One of six ordered individual work stages. |
| Batch Activity | Outbound or return physical mobilization, separate from Ticket stages. |
| Pending | Work deferred; no active claim/execution. |
| Revision | Ticket returned by verifier for correction. |
| Awaiting Verification | Work submitted and waiting for selected Supervisor; unaffected by midnight Pending. |
| Ready to Sync | Local client state only; not a canonical server Ticket status. |
| Idempotency Tombstone | Permanent minimal record preventing reuse of a command identity after full receipt payload expiry. |
| WITA | Asia/Makassar business timezone. |
| Backup A | 30-day full command receipt payload, permanent idempotency tombstone, daily encrypted Google Drive backup, compaction only after RESTORE_VERIFIED. |

**End of Domain Glossary v1.0**
