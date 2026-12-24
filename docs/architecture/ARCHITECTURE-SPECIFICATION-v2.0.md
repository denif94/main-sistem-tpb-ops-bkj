# Architecture Specification v2.0 — PT TPB Operations Management System

| Field | Value |
|---|---|
| Document ID | PTTPB-ARCH-002 |
| Version | 2.0 |
| Status | Architecture baseline draft; owner review and technical proof required |
| Depends on | PRD v2.0; Owner Decision Register |
| Build authorization | Not granted |

## 1. Architecture objective

Design a low-cost, maintainable operational system for PT TPB with strict server-side authority, reliable Ticket lifecycle, optional physical-trip grouping, controlled Master Data, and safe offline work. Architecture must not force premature frontend or core implementation.

## 2. Architecture principles

1. **Modular Monolith:** one deployable application boundary with explicit internal modules; no microservices.
2. **Ticket-centric:** Ticket is the independent work item. Ticket Group/Group Claim are prohibited.
3. **Trip-centric mobilization:** Mobilization Batch is a physical trip and does not own Ticket lifecycle.
4. **Server-authoritative:** client UI and local storage never decide canonical state, ownership, permissions, verification, or official references.
5. **Offline bounded:** only previously authorized Ticket work can be progressed offline.
6. **Default deny:** every protected command checks active identity, device/session, role, effective scope, relationship, entity state, expected version, and online/offline policy.
7. **Evidence preservation:** never discard local or server evidence before verified acknowledgement and backup policy permit it.
8. **Rp0:** no paid recurring service, overage, auto-upgrade, or paid fallback without explicit owner approval.
9. **Synthetic POC data:** no real employee, customer, device, or KKH data in experiments.
10. **Auditability:** consequential state changes are versioned and audited.

## 3. Logical system context

External actors:
- Technician, Supervisor, Manager, Superuser.
- Customer contacts as external request sources only.
- Existing KKH application, which remains separate and independent.
- Identity provider candidate (Firebase Authentication Spark, not yet configured).
- Company-controlled backup/archive destination.

The application must not depend on KKH for Phase 1. Any later integration requires a separate interface contract, data ownership definition, security review, and owner approval.

## 4. Owner-accepted target deployment shape

| Layer | Selected target | Responsibility | Status |
|---|---|---|---|
| Client | Cloudflare Pages-hosted responsive PWA / browser app | UI, bounded authorized cache, IndexedDB outbox, camera/file capture | Selected target platform; no frontend yet |
| Edge/API | Cloudflare Workers | Authentication validation, authorization, domain commands, bounded reads, sync | Selected target platform; no production Worker |
| Relational store | Cloudflare D1 | Canonical Customer/Location/Device/Ticket/Batch/claim/execution/audit/receipt state | Selected target platform; transaction semantics must be proven before build |
| Object store | Private Cloudflare R2 | Photos and documents; opaque object keys; integrity verification | Selected target platform; quota and lifecycle proof required |
| Local client store | IndexedDB | Authorized work packets, local drafts, evidence blobs, outbox, sync cursor | Prototype only; browser/device validation required |
| Identity | Firebase Auth Spark or another free identity provider | Authentication only; app authorization remains server-side | Not selected/configured |
| Source control/CI | GitHub | Versioned specs, review, local-only test automation | In use |
| Archive/backup | Company-controlled storage/Drive or approved alternative | Independent backup, long-term photo archive, restore evidence | Destination/capacity not yet proven |

Cloudflare Pages, Workers, D1 and R2 are the owner-accepted target technology. This does not authorize production resource creation or deployment. D1 transaction/concurrency semantics, free-tier capacity, R2 lifecycle and restore behavior must be proven before application build and production use. No billing account may be enabled as a fallback without explicit owner approval.

## 5. Internal module boundaries

| Module | Owns | Must not own |
|---|---|---|
| Identity & Account | User identity mapping, role, status, session/device registration, effective assignment | Business Ticket state |
| Authorization | Role capability, location scope, relationship and state guards | UI-only access decisions |
| Master Data | Customer, Work Location, GPS, Dashcam, identity and installation history | Ticket execution ownership |
| Ticketing | Ticket create, queue, claim, execution, Pending, completion, verification, Revision, cancellation | Physical Batch lifecycle |
| Mobilization | Physical trip, PIC, Batch status, membership, trip events | Ticket status/verification |
| Evidence | Attachment metadata, upload authorization, hash, verification, retention | Permanent client credentials |
| Offline Sync | Work packets, command receipts, conflicts, cursors, acknowledgement | Direct override of canonical state |
| Reporting | Recurring schedules, report periods, snapshots, export requests | Ticket status transitions outside Ticketing |
| Audit & Administration | Append-only event records, settings, recovery approvals, audit queries | Unlogged privileged mutations |
| Operations | Quota meters, backup/restore evidence, incidents, deployment controls | Business decisions |

Modules may share one database, but writes must pass through the owning domain command/service. Avoid generic CRUD endpoints that can bypass invariants.

## 6. Domain ownership and transaction boundaries

- Ticketing owns Ticket status, claim history, execution history, verification outcome, cancellation, and Ticket version.
- Mobilization owns Batch status, PIC assignment, trip events, and membership history. Closing/cancelling a Batch does not mutate Ticket status.
- Master Data owns validated Customer/Location/GPS/Dashcam records and device installation periods.
- Evidence owns upload/verification lifecycle and object integrity metadata.
- Reporting owns schedule versions and period generation idempotency, while Ticket creation remains a Ticketing command.
- Authorization reads account and scope state within the same command boundary as the protected mutation.
- Audit and command receipt must commit atomically with the corresponding canonical mutation where supported.

A command may touch multiple tables only when those writes form one business transaction. Multi-Ticket operations return independent per-Ticket outcomes; one failure must not discard unrelated accepted work.

## 7. Canonical Ticket model

Ticket has:
- stable internal ID and online-generated official reference;
- type and source;
- Customer relation;
- Work Location relation for operational Tickets only;
- free-text Vehicle ID for operational Tickets only;
- priority, status, summary and structured type-specific details;
- creator and selected Supervisor/verifier;
- created/updated/closed/cancelled timestamps;
- nullable due_at until an approved SLA policy exists;
- optimistic version;
- independent claim, execution, work packet, evidence, verification, event and audit histories.

Report Ticket requires Customer only. Operational Ticket requires Customer, controlled Work Location and free-text Vehicle ID. No Vehicle Master validation is part of MVP.

## 8. Claim and execution design

- Claim is an online-only atomic reservation.
- One active claim per Ticket.
- Claim does not change Ticket status.
- Start creates an execution record and moves Ticket to IN_PROGRESS.
- Active execution is the canonical work lock; no separate legacy Processor Lock model.
- Submit Pending and Submit Completion end execution and release claim atomically.
- Rework from Pending or Revision requires a new authorized claim and Start.
- Team membership alone never grants execution rights to another user's claim.
- Superuser force release requires reason, audit, and local unsynced-data conflict preservation.
- No automatic claim expiry except the explicit WITA day-boundary Pending rule.

## 9. Mobilization design

- One Batch is one physical trip for one Customer and exact Work Location.
- Batch PIC defaults to creator; Supervisor may designate/reassign with audit.
- Ticket claim and Batch membership are separate.
- Suggested Tickets are optional, same Customer and exact Work Location, and revalidated server-side at selection.
- A Batch may accept membership while OPEN or IN_PROGRESS, never after RETURNING.
- Batch close/cancel ends membership history but leaves Ticket status unchanged.
- Claimed but unstarted Tickets require explicit disposition before Batch close.
- A Ticket requiring another trip joins a new Batch.
- Competency Matrix is removed; do not implement competency-based candidate gating.

## 10. Data architecture

Canonical ERD and data dictionary v2 must define:
- primary keys, foreign keys, uniqueness, nullable fields and check constraints;
- effective-dated user location scopes;
- Customer and Work Location history;
- physical device identity and installation periods;
- Ticket, claim, execution and event history;
- Mobilization Batch, membership and trip event history;
- attachments and object metadata;
- command receipts, idempotency tombstones and sync cursors;
- report schedule versions and generated periods;
- audit events, backup runs and restore verification records.

Do not maintain two competing authoritative data dictionaries. One canonical document and one canonical schema draft must be identified.

## 11. API architecture

Use authenticated domain commands for mutations and bounded query endpoints for reads. Every command must define:
- authenticated actor/device context;
- request schema and version;
- entity ID and expected version where applicable;
- idempotency key and canonical payload hash;
- authorization and scope guards;
- atomic write set;
- success response and stable error catalogue;
- audit event and receipt;
- offline policy and retry behavior.

Do not expose unrestricted status/owner field updates. Use keyset pagination for operational lists. No unbounded queue counts or full-company replication to devices.

## 12. Offline architecture

IndexedDB stores only bounded data previously authorized online:
- assigned Ticket work packet;
- structured findings and checklists;
- draft stage events;
- evidence blobs;
- durable command outbox;
- sync cursor.

Online-only actions include Ticket creation, claim/dispatch/release/transfer, Batch controls, verification, cancellation, settings, official Master Data changes, and administrative recovery.

Each command carries immutable command identity, payload hash and expected version. Same ID/same payload returns original result; same ID/different payload is rejected. Stale state creates a per-Ticket conflict and preserves local evidence. Local data is retained until server acknowledgement is confirmed.

Offline authorization lease is 24 hours. Exact behavior at expiry, device revocation, logout, shared-device handover and recovery must be finalized in the security/offline design.

## 13. Security architecture

- Identity provider authenticates the person; D1/application store remains authority for roles, status and scope.
- Default deny on every protected endpoint.
- Server-side checks include active account, valid session, registered active device, role capability, effective Work Location scope, relationship (claim owner/effective PIC), entity status, expected version and online/offline policy.
- No secret in source control, frontend bundle, plaintext IndexedDB metadata, or logs.
- Short-lived scoped upload authorization; clients cannot select arbitrary R2 object keys.
- Device registration ID is not hardware attestation or proof-of-possession.
- Privileged recovery, forced release, Master Data changes and permission changes require reason and audit.
- Two Superusers have equal privilege. Do not create hidden privilege tiers.

## 14. Time, identifiers and scheduling

- Business timezone: Asia/Makassar.
- Store server-generated instants consistently; derive business date/period in WITA.
- Official references allocated online only:
  - `TPB-TKT-YYYY-NNNNNN`
  - `TPB-BAT-YYYY-NNNNNN`
- At 00:00 WITA, unfinished claimed/started Tickets transition to PENDING with system reason; claim/execution is released. Batch remains open until PIC/Supervisor closes it.
- Recurring schedules generate only current period; no catch-up/backfill. Exact period templates and week convention must be approved.
- due_at is nullable until an SLA policy exists.

## 15. Cost, quota and degradation

- Rp0 recurring service cost is mandatory.
- Internal whole-system D1 reserve target in the current planning baseline is no more than 3.5M rows read/day and 70K rows written/day (30% reserve against cited free-tier limits); these are planning thresholds, not proven capacity.
- R2, Workers and identity-provider limits must be verified at the time of selection/deployment.
- On quota pressure: preserve data, defer noncritical reports/uploads, notify Superusers, and restrict new work safely. Never silently upgrade or delete data.
- Whole-system simulations must include all modules, indexes, audit, receipts, sync, attachment metadata and expected usage, not only one endpoint.

## 16. Observability and operations

The architecture must provide:
- structured request/command correlation IDs;
- safe error logs without secrets or sensitive payloads;
- queue and sync backlog monitoring;
- upload failure and object-integrity monitoring;
- quota usage and threshold alerts;
- daily backup status and restore-verification status;
- idempotency/conflict and claim anomaly monitoring;
- documented incident severity, containment, recovery and communication.

## 17. Architecture decisions still open

- Final identity provider and secure account provisioning.
- Canonical data model and exact ownership of all historical records.
- Queue order is Revision first, then oldest created time, then stable Ticket ID (accepted UI v2).
- Batch trip evidence and participant/visibility model.
- Attachment size/type/retention constraints.
- Offline revocation and key recovery behavior.
- Archive destination/capacity/key custody.
- Report template and weekly-period semantics.
- Provider feasibility and Rp0 quota headroom.

## 18. Architecture acceptance criteria

Architecture v2 is accepted only when:
1. No Group-centric or Competency Matrix dependency remains.
2. Every domain has one authoritative owner.
3. Every command's transaction boundary and concurrency guard is defined.
4. Ticket and Batch lifecycles are independent and fully specified.
5. Report and Operational Ticket schemas are distinct and correct.
6. Security, offline, evidence and recovery paths are testable.
7. Rp0 capacity has reproducible whole-system evidence.
8. Canonical ERD/API contracts and traceability are approved.
9. The final architecture consistency audit passes.

**End of Architecture Specification v2.0**


## Binding Architecture Addendum (2026-12-24)

The final domain and workflow rules are in [Final Decisions v1.0](../readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md), [Master Data Final Specification v1.0](../data/MASTER-DATA-FINAL-SPECIFICATION-v1.0.md) and [Work Stage/Evidence v1.0](../workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md). These supersede the open bullet list in Section 17 where covered.

Architecture invariants:
- No Vehicle Master; Vehicle ID may repeat and is not globally unique.
- Customer Master has no combined dismantle-history field; dismantle is a linked transaction history.
- Six Ticket work stages and two Batch physical mobilization activities are distinct.
- Operational evidence is stage-photo based; Report evidence is document/source based.
- Batch trip evidence is outbound/return photo only; no GPS/odometer collection.
- Manager is monitoring/reporting only; no claim, execution or verification.
- Ticket cancellation is Superuser-executed only; requests from other roles are separate non-terminal records.
- Daily/weekly/monthly report generation at 00:00 WITA covers the just-completed period; no backfill.
- Backup A applies: encrypted daily Google Drive backup, 30-day full receipt payload, permanent idempotency tombstone; compaction disabled until isolated restore is RESTORE_VERIFIED.



## Rp0 Capacity Addendum (2026-12-24)

The [Rp0 Provider and Evidence Capacity Baseline](../technical/RP0-PROVIDER-CAPACITY-BASELINE-2026-12-24.md) records current public limits. Important corrections:
- D1 Free is 500 MB per database and 5 GB total account storage; daily limits are 5M rows read and 100K rows written.
- Workers Free is 100K requests/day and 10 ms CPU per HTTP invocation.
- R2 Standard free allowance is 10 GB-month, 1M Class A and 10M Class B operations/month.
- A six-photo operational Ticket creates a storage-growth risk: at 50–100 operational Tickets/day and 1 MB/photo, estimated new evidence is 9–18 GB per 30 days.
The architecture cannot claim Rp0 long-term evidence retention until actual company archive capacity and whole-system quota tests prove sustainability. Do not reduce required evidence or enable paid services to hide this constraint.

