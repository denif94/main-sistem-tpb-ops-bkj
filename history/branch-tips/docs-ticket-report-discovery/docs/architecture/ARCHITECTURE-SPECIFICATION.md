# Architecture Specification — PT TPB Operational Management System

| Metadata | Value |
|---|---|
| Document ID | PTTPB-ARCH-001 |
| Version | 0.3 |
| Status | Cloudflare ecosystem selected by owner; D1 correctness subject to POC gates |
| Depends on | `/PRD.md` v1.1; `FREE-TIER-COST-CONSTRAINTS.md` v1.0 |
| Scope | Phase 1: Master Data; Ticketing & Monitoring |

## 1. Purpose

Define the logical architecture and technical constraints required to implement the approved Phase 1 product requirements. The owner has selected the Cloudflare ecosystem for this system, consistent with the existing KKH implementation experience. The Phase 1 platform baseline is Cloudflare Pages, Workers, D1, and R2. This is a locked platform-family decision. D1 remains the selected relational database, but its critical transaction patterns, concurrency behavior, capacity, and free-tier suitability must pass the documented POC gates before production use. If a D1 pattern fails, first evaluate a corrected D1-native design; if that is insufficient, prepare an RFC for a Cloudflare-native alternative that preserves Rp0 and all data-integrity rules. Do not silently weaken business rules or move outside the Cloudflare ecosystem.

## 2. Architecture Principles

1. **Transactional correctness first.** Ticket numbering, Processor Locks, status transitions, device identity uniqueness, and Group cancellation require atomic server-side transactions.
2. **Server is authoritative.** Offline clients may record work but cannot authoritatively create/claim/release Tickets or override server cancellation/ownership.
3. **Offline-first field workflow, not offline administration.** Only previously claimed work is available offline.
4. **Modular monolith for MVP.** Keep deployment and operations simple; separate modules by domain boundaries without premature microservices.
5. **Relational source of truth.** Use a relational transactional database with foreign keys, unique constraints, and ACID transactions.
6. **Object storage separated from relational data.** Store photo bytes separately; retain metadata and lifecycle state in the database.
7. **Append-only audit history.** Critical actions and state changes must be traceable.
8. **Least privilege and default deny.** Authorization is enforced by the server on every protected operation.
9. **No destructive application deletion.** Ticket/device/audit history is preserved.
10. **Portable, documented, testable.** Avoid architecture that depends on undocumented manual operations.

## 3. Logical System Context

```mermaid
flowchart LR
  T[Technician / Supervisor / Manager / Superuser] --> PWA[Web App / PWA]
  PWA <-->|HTTPS API| API[Application Backend]
  PWA <-->|Encrypted local queue| LOCAL[Local Offline Store]
  API --> AUTH[Authentication & Authorization]
  API --> CORE[Domain Modules]
  CORE --> DB[(Transactional Relational DB)]
  CORE --> OBJ[(Photo Object Storage)]
  CORE --> AUDIT[Append-only Audit Events]
  LOCAL -->|Idempotent sync| SYNC[Sync & Conflict Service]
  SYNC --> CORE
  CORE --> NOTIF[In-app Notifications]
  CORE --> REPORT[Report / Export Service]
  REPORT --> OBJ
  BACKUP[Backup & Recovery Process] -.-> DB
  BACKUP -.-> OBJ
  KKH[Existing KKH App] -. independent during Phase 1 .- PWA
```

KKH remains a separate live system during Phase 1. No Phase 1 deployment may require replacing, migrating, or interrupting KKH.

## 4. Application Components

### 4.1 Client Application
- Responsive web application/PWA for desktop and mobile.
- English UI; Indonesian user manuals.
- Online authentication and authorization.
- Offline workspace limited to assigned/claimed Tickets downloaded while online.
- Encrypted local persistence with account partitioning.
- Local outbox for progress events and evidence metadata.
- Sync status indicators: Pending Sync, Syncing, Synced, Conflict, Failed.
- Local storage capacity warning and configurable offline Ticket limit.

### 4.2 Backend Modules
1. Identity & Access Management.
2. Customer and Location Master.
3. Device Master and Installation Lifecycle.
4. Ticket and Ticket Group Management.
5. Queue, Claim, Batch, and Processor Lock.
6. Workflow Stage and Evidence Management.
7. Pending, Revision, Verification, and PIC Delegation.
8. Group Mobilization and Lifecycle.
9. Offline Synchronization and Conflict Reconciliation.
10. Notifications.
11. Reports and Exports.
12. Audit, Backup, Retention, and System Configuration.

Modules may share one deployable backend but must not bypass domain services to mutate another module's state.

### 4.3 Data Stores
- **Transactional database:** Cloudflare D1 is the selected authoritative relational store, subject to POC proof for all critical transaction patterns.
- **Object storage:** photo/evidence bytes and archive objects.
- **Local client store:** encrypted temporary offline records, never the authoritative server database.
- **Backup locations:** independent copies for recovery, separated from primary storage.

Google Drive may be used for file storage/archive or backup if validated, but it is not a transactional database and must not implement locks, atomic sequences, or concurrent state transitions.

## 5. Domain Boundaries and Ownership

| Domain | Owns | Must not own |
|---|---|---|
| Identity | Users, role assignment, sessions, effective assignments | Ticket business state |
| Master Data | Customers, Locations, Devices, installation periods, identity history | Ticket Processor Lock |
| Ticketing | Groups, Tickets, work type, official Ticket status | Photo binary storage |
| Work Execution | Stages, progress, repair actions, replacement documentation | User permissions |
| Verification | PIC assignment, delegation, verification decisions | Master device identity edits |
| Sync | Offline event ingestion, idempotency, conflicts | Unilateral override of server decisions |
| Evidence | File metadata, validation, retention, archive state | Ticket status decisions |
| Reporting | Read models and exports | Operational write transactions |
| Audit | Immutable event history | Business workflow decisions |

## 6. Critical Transaction Boundaries

The following operations must be atomic at the database level:

- Allocate immutable internal Ticket and Ticket Group IDs; generate opaque, stable, globally unique human-readable references that are not derived from Customer or Location codes.
- Claim a Group Batch and create corresponding ownership records.
- Start Working and acquire one active Processor Lock for a Ticket.
- Release/transfer Processor Lock and append ownership history.
- Set Pending and release Processor Lock.
- Submit completion after validating required fields/evidence.
- Move Ticket to Awaiting Verification.
- PIC Close or return to Revision.
- Cancel Group: cancel all eligible Tickets as one transaction, preserve Closed Tickets.
- Change device identity while enforcing uniqueness.
- Open/close device Installation Period.
- Approve Customer/Location activation/deactivation.
- Accept an offline event idempotently and record its result.
- Reconcile conflict with explicit old/new versions.

Do not implement these operations as read-then-write sequences without concurrency protection.

## 7. Numbering and Concurrency

### Ticket and Ticket Group References
- Internal ticket_id and ticket_group_id are immutable primary keys.
- Human-readable Ticket Number and Ticket Group Number are opaque, stable, globally unique system-generated references.
- References are not derived from Customer Code, Location Code, Customer identity, Location identity, or year-based sequences.
- References may be issued while Customer/Location data is provisional; later resolution never renumbers the Ticket or Group.
- Allocation must be atomic and concurrency-safe.

## 8. Authorization Architecture

Authorization is evaluated server-side using:
1. System role.
2. Permission/action.
3. Data scope (assigned location, permitted global scope).
4. Entity state and relationship (e.g. effective PIC, current Processor, Superuser-only operation).
5. Effective date and account status.

MVP permission grants are configured by system role. User location/assignment scope is configured separately. Per-user permission overrides are not part of this baseline.

Viewing, claiming, and managing a Ticket Queue are separate permissions. Global visibility does not imply cross-location claim permission.

Offline access is restricted to a local snapshot of records authorized and downloaded while online. Server-side account deactivation/permission revocation takes effect on the next server interaction; local data remains encrypted and cannot sync as an active user without the controlled recovery path.

## 9. Offline Synchronization Design

### 9.1 Event Envelope
Each offline event should contain at minimum:
- `event_id` (UUID, immutable);
- `client_id` and device/session reference;
- `actor_user_id`;
- `ticket_id` and optional Group ID;
- `event_type`;
- `client_created_at`;
- `base_server_version`;
- `payload_version`;
- `payload`;
- evidence references and checksums where relevant.

### 9.2 Processing
1. Authenticate sync request and validate account/device state.
2. Check event ID idempotency.
3. Validate actor's authorization at the relevant time and current server policy.
4. Compare entity version and current status/ownership.
5. Accept safe non-conflicting events.
6. Preserve conflicting event and current server version.
7. Never resurrect a Cancelled Ticket or silently overwrite a new Processor's work.
8. Return event-level outcome and latest server version.
9. Mark local event Synced only after server confirmation.

### 9.3 Conflict Classes
- Duplicate delivery: return previous result; do not reapply.
- Non-conflicting append-only evidence/progress: accept if still authorized and valid.
- Stale status/ownership change: preserve as conflict; server state remains authoritative.
- Cancellation conflict: Cancelled wins; preserve local payload for review.
- Account deactivation conflict: hold for Superuser recovery; do not reactivate account.
- Identity/master-data conflict: do not auto-merge unique identity values; require Superuser decision.

## 10. Evidence and File Lifecycle

- JPEG, maximum 960×960 px and 1 MB.
- Validate size, dimensions, MIME type, and checksum server-side.
- Store private objects; database stores metadata, relationship, uploader, timestamps, and retention state.
- File upload must complete and be verified before completion validation treats evidence as present.
- Preserve original compliant compressed evidence; no requirement to retain uncompressed source.
- Ticket evidence primary retention: one year from Closed/Cancelled date, then archive.
- Archive integrity must be verified before primary deletion.
- Archive failure keeps primary object and raises alert.
- Master Data evidence follows device lifecycle retention.
- Archive index remains searchable.

## 11. Backup and Recovery Architecture

Required baseline:
- Daily full backup.
- Incremental changes every 6 hours.
- Monthly offline backup.
- Two separate storage locations plus periodic offline copy.
- RPO target 12 hours; RTO target 24 hours, both subject to restore testing.
- Restore test every 3 months.
- Backup includes database, configuration, audit, photos, and archives.

Recovery flow: Superuser requests and approves; Superuser executes or directly supervises a technical person. System records requester, approver, accountable Superuser, assisting person's identity (if any), source backup, target, start/end, validation, and outcome. Backup job success is not proof of recoverability.

## 12. Technology Selection Decision — Cloudflare Ecosystem

The owner has selected and locked the Cloudflare ecosystem for this system:
- Cloudflare Pages for static PWA hosting.
- Cloudflare Workers for API/business logic.
- Cloudflare D1 as the selected relational database.
- Cloudflare R2 for private primary photo/object storage.

This decision is consistent with the existing KKH implementation experience. The KKH application remains independent and is not a substitute for PT TPB workload testing.

The platform-family decision is final for the current project baseline. POC gates validate the selected services and implementation patterns; they do not reopen the choice of platform family. D1 must pass critical transaction, concurrency, capacity, and free-tier tests before production use. If a specific D1 pattern fails, first evaluate a corrected D1-native pattern. If D1 cannot meet a mandatory requirement, prepare an RFC for a Cloudflare-native alternative that preserves Rp0, relational integrity, authorization, auditability, and offline behavior. Do not weaken a business rule or move outside the Cloudflare ecosystem without explicit owner approval.

The Rp0 constraint remains mandatory: no paid plan, paid overage, automatic upgrade, or paid fallback may be enabled without explicit owner approval.

## 13. Observability and Operations

- Structured application logs with correlation IDs.
- Audit events separate from diagnostic logs.
- Metrics for API errors, sync backlog, conflict count, lock age, storage use, backup status, and archive failures.
- Alerts to both Superusers for backup failure, archive failure, storage threshold, and unresolved sync conflicts.
- No sensitive credentials or full personal data in diagnostic logs.
- Document deployment, rollback, migration, backup, restore, and incident procedures.

## 14. Architecture Acceptance Criteria

- All critical operations are atomic and concurrency-tested.
- Duplicate Ticket/Group numbers cannot occur under concurrent requests.
- More than one active Processor Lock per Ticket is impossible.
- Device identity uniqueness is enforced by database constraints/transactional service.
- Unauthorized API requests fail server-side.
- Offline event replay is idempotent.
- Stale offline events cannot overwrite server cancellation or new ownership.
- Photos are private and validated before evidence acceptance.
- Backup restoration is demonstrated against a clean environment.
- KKH remains independent and operational.

## 15. Open Technical Design Items

These are implementation questions, not reasons to reopen settled Discovery:
1. Exact eight-stage Group/Ticket allocation.
2. Final local encryption/key lifecycle and device revocation mechanism.
3. Maximum offline Ticket count and local storage threshold.
4. Exact Ticket-to-Device cardinality if a Ticket may cover multiple physical devices.
5. Exact archive retrieval and recovery UI.
6. Load/concurrency targets derived from measured users and usage.

**End of Architecture Specification**


## 16. Owner Decision Update — Rp0 and Cloudflare Baseline

### Mandatory cost policy
- Total recurring service cost must remain Rp0: hosting, API/backend, database, object storage, and required platform components.
- No paid plan, paid overage, automatic upgrade, or billing-enabled fallback may be activated without new explicit owner approval.
- Free-tier request, read, write, CPU per invocation, and storage limits are accepted.
- Monitor quota usage and notify both Superusers before limits are reached. At quota exhaustion, reject/defer only affected operations, preserve existing data, and show recovery guidance. Never route traffic silently to a paid service.

### Selected Cloudflare composition
- Cloudflare Pages for static PWA hosting.
- Cloudflare Workers for API/business logic.
- Cloudflare D1 for relational data, subject to concurrency/atomicity proof tests.
- Cloudflare R2 for private primary photo/object storage.
- Use provider subdomain; purchased custom domain is not required.
- Revalidate official limits and terms immediately before deployment.

Published free limits observed during this update: Workers 100,000 requests/day and 10 ms CPU per invocation; D1 5 million rows read/day, 100,000 rows written/day, and 5 GB total database storage; R2 10 GB-month storage, 1 million Class A operations/month, and 10 million Class B operations/month. These are planning references, not guarantees of future limits.

### Photo archive policy
- R2 is the primary online object store; company-controlled local storage is the long-term archive.
- Complete photo migration must occur at least once every 12 months.
- Migrate earlier when storage reaches the near-quota alert threshold (baseline 80%, configurable downward where lead time requires).
- Archive package includes accepted evidence files, immutable file IDs, Ticket/Group relation, capture/upload timestamps, retention metadata, checksums, and searchable index/manifest.
- Encrypt archive media and backup; restrict access to authorized custodians.
- Verify file count, byte count, and cryptographic checksums after copy. Keep cloud source until verification and independent backup confirmation succeed.
- Only then may primary cloud objects be deleted; retain database metadata and archive locator.
- Archived evidence retrieval is a controlled Superuser operation. Restore selected files to a temporary protected location or approved workstation; log requester, operator, file IDs, purpose, time, and result.
- Archive migration is not deletion or retention expiry. Existing evidence retention rules remain in force.

### Quota response
1. Alert Superusers at 80% of applicable storage quota and show current usage/trend.
2. Trigger early migration before quota exhaustion; do not wait for annual cycle if capacity is nearing full.
3. At hard quota exhaustion, stop affected new uploads/writes safely; never automatically delete existing evidence.
4. Preserve queued work and local offline evidence; show Pending Upload/Storage Capacity status.
5. Resume only after capacity is safely available and integrity checks pass.

---

## 13. Report Ticket and Scheduler Architecture

Normative Report Ticket rules: docs/workflow/REPORT-TICKET-SPECIFICATION.md.

- Extend Ticketing with REPORT as a fifth Ticket Type. Keep Report details and outputs in a Report subdomain linked to common Ticket IDs.
- Ticket Group is a generic homogeneous workflow grouping container; Customer and Location are nullable. Do not create a parallel Report Group or reference allocator.
- Report progress events are START_WORK, DOCUMENTATION, COMPLETE_WORK. Common Ticket state machine, Processor Lock, PIC verification, audit, and idempotency remain authoritative.
- A scheduler evaluates WITA calendar periods and creates queued Report Tickets from immutable schedule versions. A unique schedule-period key prevents duplicates across retries and catch-up.
- Scheduler failure/quota exhaustion must be visible to Superusers; no paid scheduler, email, WhatsApp, or automatic billing fallback.
- Report content generation is outside MVP; the application stores documentation and final file/link references only.
