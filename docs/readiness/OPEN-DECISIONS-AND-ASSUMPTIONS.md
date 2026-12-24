# Owner Decision Register and Open Assumptions — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-DEC-001 |
| Version | 0.1 |
| Status | Consolidated working register |
| Parent | [Pre-Implementation Readiness](PRE-IMPLEMENTATION-READINESS.md) |
| Rule | Owner decision > current PRD > current approved technical specification > historical document |

This register separates locked business decisions from analyst proposals and unresolved inputs. A technical document must never silently promote an assumption into an owner-approved requirement.

## 1. Locked owner decisions

| ID | Domain | Locked decision |
|---|---|---|
| DEC-001 | Company | Use company name **PT Trisatria Persada Borneo (PT TPB)**. |
| DEC-002 | Scope | Phase 1 prioritizes Master Data and Ticketing; existing KKH remains independent and must not be changed or interrupted. |
| DEC-003 | Cost | Mandatory recurring service cost is Rp0. No paid tier, paid overage, automatic upgrade, or paid fallback without explicit approval. |
| DEC-004 | Architecture | Modular Monolith; no microservices for this stage. |
| DEC-005 | Roles | Exactly Technician, Supervisor, Manager, Superuser. Two Superusers have equal privileges (Primary and Backup operating arrangement). |
| DEC-006 | Terminology | Ticket is the independent work item. Ticket Group and Group Claim are removed. Mobilization Batch means one physical trip. |
| DEC-007 | Operational Ticket | Customer, controlled Work Location, and Vehicle ID are required. Vehicle ID is free text in MVP and is not validated against a Vehicle Master. |
| DEC-008 | Report Ticket | Customer is required. Vehicle ID and Work Location are not required. |
| DEC-009 | Ticket types | Operational types: Installation, Maintenance (PM), Maintenance (Unplanned), Dismantle, Download Log Data. Report is a separate Ticket type. |
| DEC-010 | Queue | Actionable states are REVISION, QUEUED, PENDING. One Filter control, optional Customer filter, 10/page, keyset pagination. No free-text search or status filter. |
| DEC-011 | Queue scope | Backend enforces Work Location authorization. Customer filter cannot widen scope. Report Tickets without Work Location are visible through matching active Customer location scope. |
| DEC-012 | Queue sort | Accepted UI v2: REVISION first, then oldest created time, then stable Ticket ID. No additional priority/overdue sort. |
| DEC-013 | Claim | Claim is online-only, atomic, separate from execution and separate from Batch membership. One active claim/owner per Ticket. |
| DEC-014 | Ownership | First successful eligible claim owns the Ticket. Team membership alone does not authorize another Technician to execute it. |
| DEC-015 | Batch | One physical trip, one Customer and exact Work Location. Batch PIC defaults to creator; Supervisor may designate/reassign. Batch membership is optional. |
| DEC-016 | Batch expansion | After a Ticket claim, same-Customer/same-Work-Location eligible queued Tickets may be suggested. User chooses subset/all; no forced or automatic claim. |
| DEC-017 | Batch lifecycle | OPEN, IN_PROGRESS, RETURNING, CLOSED, CANCELLED. Add Tickets only while OPEN/IN_PROGRESS. Batch close/cancel does not close/cancel/verify member Tickets. |
| DEC-018 | Batch/Pending | Pending or Awaiting Verification does not block physical Batch close when no active execution remains. Claimed but unstarted Tickets must be detached/released/dispositioned before close. Batch is not auto-closed or auto-detached at midnight. |
| DEC-019 | Ticket states | QUEUED, IN_PROGRESS, PENDING, AWAITING_VERIFICATION, REVISION, CLOSED, CANCELLED. No NEW or REJECTED. |
| DEC-020 | Daily Pending | At 00:00 WITA, unfinished claimed/started Tickets automatically become PENDING with reason AUTO_PENDING_DAY_BOUNDARY. Active execution/claim is released. Job is idempotent and audited as SYSTEM. |
| DEC-021 | Work hours | 06:00–18:00 WITA normal work hours; 18:00–00:00 for completion, offline sync and pending handling. |
| DEC-022 | Timezone | Asia/Makassar (WITA) for business dates, periods, scheduling, and deadlines. |
| DEC-023 | References | Ticket `TPB-TKT-YYYY-NNNNNN`; Batch `TPB-BAT-YYYY-NNNNNN`. Official references generated online only. |
| DEC-024 | Offline | Offline use is limited to previously authorized Ticket work. Create, claim, release/transfer, Batch controls, verification, cancellation, settings, and admin recovery are online-only. |
| DEC-025 | Sync | Command batches at most 10; immutable idempotency identity/payload hash/expected version; preserve local payload/evidence until server acknowledgement; conflicts are per Ticket. |
| DEC-026 | Offline lease | Offline authorization lease is 24 hours. |
| DEC-027 | Security | Default-deny server-side authorization. No credential, token, private key, or permanent secret in source control. |
| DEC-028 | Superuser recovery | Superuser manual recovery after 12 hours inactivity requires reason/audit and must preserve unsynced evidence. |
| DEC-029 | Receipt retention | Canonical command receipt details retained 30 days; permanent idempotency tombstones remain. |
| DEC-030 | Backup | Daily external backup to Google Drive or another approved company-controlled destination. Compaction only after a recent (<48h) backup is RESTORE_VERIFIED and snapshot is newer than the receipt. |
| DEC-031 | SLA | No automatic due_at or SLA deadline until policy is explicitly approved. |
| DEC-032 | Evidence | Required standard photos are reviewed directly by verifier. No automatic photo scoring. |
| DEC-033 | Verification | Supervisor is selected at Ticket creation. Approval closes Ticket; return sends it to REVISION. |
| DEC-034 | Revision reasons | Wrong Setting; Wrong Parts; Detail incomplete; Fake Documentation. |
| DEC-035 | Pending reasons | No Vehicle (Breakdown); No Vehicle (Operational); No Vehicle (Not on Site); Raining; Reschedule by Customer; Reschedule by supervisor; Not Bringing Spare parts; Module Error; User Health Issues; permit Blocked; No Pick Up; Customer cannot be reached; Site Incident. |
| DEC-036 | Repair outcomes | Re-Setting Module; Re-Wiring Power; Re-Position Module; Re-Install Module; Refresh GSM; Replace Part (Module); Replace Part (GSM); Replace Part (Power Cable); Replace Part (Antenna); Replace Part (Fuse); Replace Part (Bracket); Replace Part (SDCard). |
| DEC-037 | Reports | Daily/weekly/monthly WITA periods; current period only, no catch-up/backfill; Ticket Creator is owner; selected Supervisor is verifier; schedule versions append-only. |
| DEC-038 | Localization | UI English; user manuals Indonesian; currency IDR; number format 1.250,50. |
| DEC-039 | Competency | Competency Matrix removed from MVP. Do not use it as a claim/recommendation/dispatch eligibility condition. |
| DEC-040 | Device identity | IMEI, SN, Unit ID, GSM uniqueness is checked by same field type, not cross-compared. Reinstallation preserves physical device identity and creates a new installation period. |

## 2. Known role and permission rules to carry forward

- View, Claim, Execute, Verify, and Manage are separate capabilities.
- All four roles may create Tickets online.
- Ticket Creator may edit draft only before submission. After submission, effective PIC or Superuser may edit with reason, version history, and audit.
- Technician cannot verify/close own Ticket.
- Effective Supervisor/PIC verifies and returns to Revision.
- Superuser alone controls settings and official Master Data validation/update.
- Location scope is effective-dated and independent of role.
- Cross-location access must be explicitly granted.
- Superuser force release requires reason and audit; it cannot silently discard unsynced work.
- No shared accounts or shared credentials.

## 3. Historical open-decision log (all business/specification items closed in Section 7)

| ID | Priority | Question / missing decision | Why it matters | Safe interim rule |
|---|---|---|---|---|
| OPEN-001 | RESOLVED | One-time random activation code, 24-hour expiry, forced user-created password; legacy NIK-derived rule prohibited. | Predictable initial passwords and NIK-derived usernames create account takeover and privacy risks. | Do not implement the legacy password rule. Require owner approval of a secure one-time invite/temporary random credential + forced reset design. |
| OPEN-002 | RESOLVED | Queue sort | Resolved 2026-12-24 from accepted UI v2: REVISION first, then oldest created time, then stable Ticket ID. No priority/overdue sort. | Existing Queue API must be checked and aligned before reuse. | Review POC comparator against accepted order. |
| OPEN-003 | RESOLVED | One outbound and one return-arrival photo; no GPS tracking or odometer in MVP. | Affects Batch workflow, privacy, storage quota, and offline requirements. | Do not require GPS/odometer collection without approval. |
| OPEN-004 | High | Which report templates/columns and aggregation rules are required? | “Daily/weekly/monthly” does not define report content or totals. | Generate no production reports until templates are approved. |
| OPEN-005 | RESOLVED | Monday-Sunday; generate Monday 00:00 WITA for the prior completed week. | Affects WITA period boundaries, idempotency keys, and report schedule versions. | Use no assumed week start in implementation. |
| OPEN-006 | RESOLVED | JPEG 960x960/1MB, PDF 5MB, max 20 photos and 5 PDFs per Ticket. | Required for R2 quota, mobile capture, security, and API limits. | Reject unbounded uploads; do not invent final numeric limits. |
| OPEN-007 | RESOLVED AT SPECIFICATION LEVEL | Five-year operational evidence/audit target; no deletion until verified archive. | Affects compliance, storage cost, restore, and deletion. | Preserve records; no automatic destructive expiry until retention is approved. |
| OPEN-008 | POLICY RESOLVED; TECHNICAL GATE OPEN | Backup A uses encrypted daily Google Drive backup; capacity and isolated restore must be proven. | Current backup plan cannot be proven without a real capacity and restore test. | No deletion/compaction of canonical data without RESTORE_VERIFIED backup. |
| OPEN-009 | RESOLVED AT SPECIFICATION LEVEL | Revoke future sync; no remote wipe claim; encrypted offline data expires with lease/key; preserve unsynced payload for recovery. | A revoked user/device may still hold locally cached sensitive work. | Do not claim remote wipe; document residual risk and test revocation at next sync/unlock. |
| OPEN-010 | RESOLVED | One active registered device per user. | Affects session security, field availability, and shared-device isolation. | Keep one active registered device per user as a provisional restriction until confirmed. |
| OPEN-011 | RESOLVED | No SLA, due_at or overdue behavior until formal policy exists. | PIC reminder timeout is not yet defined; no SLA may be invented. | No automatic deadline/escalation. |
| OPEN-012 | RESOLVED | In-app only in MVP; no automated email/WhatsApp. | External delivery introduces provider accounts, cost, privacy, and retry rules. | In-app only in MVP unless owner approves an external channel. |
| OPEN-013 | RESOLVED AT BASELINE; DEVICE GATE OPEN | Android 10+ with current Chrome stable; physical validation required. | Offline IndexedDB, camera, and encryption support vary by device. | Define supported matrix during physical Android validation before pilot. |
| OPEN-014 | RESOLVED | One authoritative PIC; Batch membership does not grant execution rights. | PIC and Ticket execution owner are distinct; membership permissions must not blur ownership. | One PIC is authoritative; no implied execution rights from Batch membership. |
| OPEN-015 | RESOLVED | Any role may request with reason; only Superuser executes cancellation online with reason/audit. | Superuser-only cancellation was present in older drafts; final current role action needs confirmation. | Keep cancellation online-only and Superuser-controlled until approved otherwise. |

## 4. Technical verification items — analyst may resolve with evidence

These are not business questions; the analyst must produce reproducible results and recommend a compliant design.

| ID | Verification | Required evidence |
|---|---|---|
| TECH-001 | D1 transaction atomicity for claim/start/submit/verify/reference allocation | Concurrent tests showing no duplicate active owner, invalid transition, or duplicate reference |
| TECH-002 | Query efficiency and full-system quota | Representative daily read/write simulation with 30% reserve |
| TECH-003 | R2 object authorization and integrity | Private upload/read-back/hash verification, retry, orphan reconciliation |
| TECH-004 | IndexedDB durability and account isolation | Real-browser crash/reload/offline tests and per-account isolation |
| TECH-005 | Offline encryption and recovery | Browser/device-compatible key lifecycle, logout, lease expiry, revocation, recovery tests |
| TECH-006 | Backup and restore | Isolated full restore with database, evidence, index, checksums, and measured RPO/RTO |
| TECH-007 | Reference allocation | Concurrent online allocation; WITA year boundary; no offline official reference |
| TECH-008 | Daily Pending scheduler | WITA midnight boundary, idempotency, claimed-unstarted, in-progress, timezone/DST-independent tests |
| TECH-009 | API authorization | Negative tests for role, location scope, owner, PIC, status, stale version, and disabled feature flags |
| TECH-010 | Rp0 feasibility | Provider plan/limits verified at time of decision; no hidden billing requirement or paid dependency |

## 5. Analyst defaults — not owner decisions

- Keep the system modular monolith.
- Prefer explicit domain commands over generic unrestricted CRUD for stateful Ticket actions.
- Use server-side authorization and database constraints as defense in depth.
- Store canonical timestamps as UTC instants and derive business periods in WITA.
- Use keyset pagination for every operational list.
- Preserve immutable history and use append-only audit/version records for consequential changes.
- Use synthetic data only for all preparation experiments.
- Do not implement unresolved behavior through guessed defaults.

## 6. Decision change process

A change to a locked decision requires a direct owner instruction. Before changing it, document:
1. Existing decision ID and proposed replacement.
2. Business reason and affected workflow.
3. Data/API/security/cost impact.
4. Migration and backward-compatibility impact.
5. Required tests and operational changes.
6. Owner approval and effective version/date.

**End of Owner Decision Register**


## 7. Final decision closure (2026-12-24)

The analyst has closed the prior owner-input questions using conservative defaults where no explicit owner instruction was recoverable. This does not reclassify analyst choices as owner decisions.

See [Final Business and Analyst Decisions v1.0](FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md) for the binding decisions. The previous OPEN items are resolved at specification level as follows:
- OPEN-001 secure activation code + forced password creation; legacy NIK-derived password prohibited.
- OPEN-002 queue sort resolved by owner: REVISION, oldest created, stable Ticket ID.
- OPEN-003 Batch outbound/return photos only; no GPS/odometer.
- OPEN-004 report templates defined in final decision register.
- OPEN-005 week is Monday-Sunday; schedule runs Monday 00:00 WITA for prior week.
- OPEN-006 JPEG/PDF formats and file/count limits defined.
- OPEN-007 five-year operational evidence/audit retention target; no deletion until archive/restore verified.
- OPEN-008 Backup A uses encrypted daily Google Drive backup; capacity/restore remains a technical gate.
- OPEN-009 revoked device cannot sync; encrypted offline data remains inaccessible after lease/key expiry; no remote wipe claim; preserve unsynced evidence for recovery.
- OPEN-010 one active registered device per user.
- OPEN-011 no SLA/deadline/overdue behavior until owner establishes a formal SLA; no due_at.
- OPEN-012 in-app notices only in MVP; no automated email/WhatsApp.
- OPEN-013 support baseline Android 10+ with current Chrome stable; physical-device validation is still mandatory before pilot.
- OPEN-014 one authoritative Batch PIC; no Batch membership-based execution rights.
- OPEN-015 cancellation request may be made by any role with reason; only Superuser executes cancellation online with reason and audit.
Manager permissions, self-verification, Batch PIC/closure and stage/evidence rules are also closed in Final Decisions v1.0.
The remaining items in Section 4 of the final register are technical proof obligations, not questions awaiting user response.



| TECH-011 | Critical | Prove sustainable evidence retention at the approved photo volume within Rp0, including actual company Google Drive/archive capacity. | R2 Free is 10 GB-month and personal Google storage is 15 GB shared; six photos per operational Ticket may exceed these capacities. | No paid storage, no evidence reduction, no automatic deletion; preserve HOLD until measured archive capacity and restore pass. |

