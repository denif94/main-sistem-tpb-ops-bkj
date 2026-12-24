> **OWNER POLICY OVERRIDE — 2026-12-24.** Implement in this order: WITA time service and daily auto-PENDING; online-only Ticket/Batch reference allocation; Report recurring scheduler at 00:00 WITA with every-day Daily frequency and skip-missed/no-catch-up; receipt 30-day compaction only after encrypted daily Google Drive backup and restore verification. Remove Competency Matrix and in-app safety workflows from MVP. Do not enable production compaction, migration, or deployment until gates pass.

> **HISTORICAL / SUPERSEDED DOCUMENT — RECONCILIATION REQUIRED.** This document predates the current Ticket-centric redesign and may contain Ticket Group, Group Claim, Processor Lock, or Group-level workflow assumptions. It is retained for traceability and may be reused only after each section is reconciled with the [Consolidated Engineering Baseline v1.0](../architecture/PT-TPB-CONSOLIDATED-BASELINE-v1.0.md). It is not current implementation authority or production approval.

# Implementation Plan — PT TPB Operational Management System

| Metadata | Value |
|---|---|
| Document ID | PTTPB-IMPL-001 |
| Version | 1.0 |
| Status | Approved planning baseline; execution subject to proof-of-concept gates |
| Baseline | PRD v1.1 and technical documents listed in Final Consistency Audit v1.0 |
| Phase 1 scope | Master Data; Ticketing & Monitoring |
| Mandatory recurring cost | Rp0 |
| Preferred platform | Cloudflare Pages, Workers, D1, R2, subject to validation |

## 1. Purpose

Define the order, deliverables, dependencies, exit criteria, and controls for implementing Phase 1. This plan prevents premature UI development and ensures transactional, offline, security, storage, and cost constraints are proven before production use.

The approved business requirements are baseline inputs. Implementation must not reopen Discovery unless an actual contradiction or unimplementable requirement is demonstrated.

## 2. Implementation Rules

1. Specifications precede code. No feature implementation begins without an approved field schema, state rules, permission rule, and acceptance criteria.
2. Prove high-risk infrastructure before building broad functionality.
3. Build vertical slices: database + API + authorization + UI + audit + tests for one coherent workflow.
4. Server-side rules are authoritative. Client validation is usability support only.
5. All critical mutations are transactional, idempotent where retryable, version-checked, and audited.
6. Offline work is enabled only after the online server has acknowledged the relevant Ticket Lock.
7. No paid dependency, auto-upgrade, paid fallback, or recurring service cost. Rp0 is a release constraint.
8. Keep KKH operational and independent; no Phase 1 migration or replacement.
9. No production data is used in development by default. Use synthetic or sanitized test data.
10. User-facing application language is English; user manuals are Indonesian while retaining English menu/system names.

## 3. Workstreams and Sequence

### Gate 0 — Repository and Specification Baseline

Tasks:
- Protect the production branch and require reviewed changes.
- Add document index/README links to all approved specifications.
- Establish issue templates for requirement, defect, decision, and change request.
- Establish versioning and change-control convention.
- Confirm document dependencies and record PRD/technical baseline commit SHAs.
- Convert acceptance criteria into traceable implementation issues.

Deliverables:
- Repository structure and documentation index.
- Traceability matrix linking PRD → technical spec → API → tests.
- Change-control process and initial backlog.

Exit criteria:
- All Phase 1 requirements have an owner and traceable acceptance criteria.
- No conflicting legacy requirement remains active.

### Gate 1 — Technical Proof of Concept (release blocker)

Run the experiments in docs/technical/TECHNICAL-PROOF-OF-CONCEPT.md.

Required proof:
- D1 atomicity/concurrency for claim, lock, reference generation, identity uniqueness and Group cancellation.
- Workers request/CPU and D1 read/write behavior under representative load.
- Private R2 photo upload/download authorization and lifecycle.
- Browser offline persistence, per-account isolation, encryption and key recovery.
- Sync idempotency, stale event rejection and conflict preservation.
- Local archive package integrity, search, encryption and independent backup restore.
- End-to-end operation within free-tier limits and Rp0.

Exit criteria:
- Every mandatory experiment passes with reproducible evidence.
- No critical requirement is weakened to make a test pass.
- Failed capability is escalated for architecture decision; no paid substitute is assumed.

### Gate 2 — API Contract and Data Model Freeze

Tasks:
- Define field-level JSON schemas for every MVP endpoint.
- Define required/optional/null semantics, enums, length/range constraints, normalization and validation errors.
- Finalize database tables, foreign keys, unique indexes, partial uniqueness strategy, and transaction boundaries.
- Define event schemas for all eight stages and offline sync.
- Define evidence metadata and private object access lifecycle.
- Generate API contract tests from schemas where practical.
- Review API and schema against PRD, Data Dictionary, Permission Matrix, State Transaction, and Stage Dictionary.

Deliverables:
- API schema bundle (OpenAPI or equivalent machine-readable contract).
- Database migration v1.
- Updated Data Dictionary/ERD if implementation reveals a genuine omission.
- API contract test suite.

Exit criteria:
- No endpoint lacks authorization, scope, validation, transaction, audit, and error behavior.
- All critical uniqueness/ownership constraints are represented at database level where supported.

### Gate 3 — Foundation and Security

Build:
- Environment configuration and secrets management.
- Authentication, session lifecycle and one-device-per-account enforcement.
- Role-based authorization with default deny and effective-dated location scope.
- Audit event infrastructure.
- Request ID, idempotency and entity-version infrastructure.
- Error handling, rate limits, health checks and safe logging.
- Database migration runner and CI checks.

Exit criteria:
- Security baseline tests pass.
- No secret in repository/frontend bundle.
- Permission checks are server-side and covered by tests.
- Audit writes are reliable for critical mutations.

### Gate 4 — Master Data Vertical Slice

Recommended order:
1. Customer and Customer Code history.
2. Location and Primary Location.
3. GPS/Dashcam shared Device identity registry.
4. GPS attributes and Dashcam attributes.
5. Installation Period and Location Assignment History.
6. Dismantle transactions.
7. Pending Validation and Superuser validation.
8. Search, filters and derived Active counts.
9. Master Data Report.

Each slice includes UI, API, database constraints, audit, permission tests, and acceptance tests.

Exit criteria:
- Customer/Location lifecycle and device identity/history rules pass.
- Duplicate active identities cannot be created, including under concurrent requests.
- Pending Validation cannot enter prohibited workflows.
- Master Data export respects role and location scope.

### Gate 5 — Ticketing Core

Build:
1. Ticket and Ticket Group creation, provisional Customer/Location references.
2. Stable opaque Ticket/Group reference allocation.
3. Queue, filters, pagination and access scope.
4. Draft/submitted edit permissions.
5. Group PIC and Ticket-specific substitute verifier.
6. Batch Claim and server-acknowledged Ticket Processor Locks.
7. Pending, Revision, Awaiting Verification, Closed, Cancelled lifecycle.
8. Soft Delete and restore.
9. PIC verification and notifications.
10. Ticket and Group reports.

Exit criteria:
- Ticket is exactly one physical device.
- Batch Claim is whole Group.
- No duplicate active Processor Lock.
- Status transitions, cancellation and Group lifecycle pass all tests.
- PIC verification is per Ticket.

### Gate 6 — Field Workflow, Evidence and Offline

Build:
1. Eight-stage workflow with correct Group/Ticket scope.
2. Photo capture, compression, upload authorization and evidence association.
3. Work-type-specific Job Documentation checklist.
4. Automatic completion validation.
5. Encrypted local persistence and account/device partitioning.
6. Offline event queue and idempotent synchronization.
7. Conflict detection, preservation and Superuser reconciliation.
8. Offline data recovery process for deactivated accounts.

Offline capability must be enabled only after Gate 1 POC and security tests pass.

Exit criteria:
- Offline work cannot begin without acknowledged online lock.
- Local evidence survives logout and server-side release/transfer until reconciliation.
- Account isolation and encryption tests pass.
- Stale events cannot overwrite server-authoritative state.

### Gate 7 — Reports, Archive, Backup and Operations

Build:
- Four standard report templates and export access controls.
- Quota monitoring and 80% alerts.
- Photo archive migration package, index and controlled retrieval.
- Daily full, six-hour incremental and monthly offline backup process.
- Restore test, archive retrieval test and operational alerts.
- Incident, release, rollback and recovery runbooks.

Exit criteria:
- Restore and archive retrieval tests demonstrate integrity.
- Actual RPO/RTO are measured.
- No automatic paid service activation.
- Archive deletion guard prevents removal of online primary before independent verification.

### Gate 8 — UAT, Controlled Pilot and Release

Tasks:
- Execute full regression and security test suites.
- Execute concurrency and quota tests.
- Run UAT with representative Technician, Supervisor, Manager and Superuser.
- Train initial users and provide Indonesian user manuals.
- Pilot with a limited authorized operational scope selected by PT TPB.
- Monitor errors, sync backlog, quota, locks and evidence uploads.
- Obtain formal go/no-go approval before broader rollout.

Exit criteria:
- Critical/High defects closed.
- UAT signed off.
- Backup/restore and archive verification pass.
- Rp0 policy verified.
- Operational owner and escalation path confirmed.

## 4. Recommended Build Order by Dependency

| Order | Component | Depends on |
|---|---|---|
| 1 | Technical POC | Approved architecture and constraints |
| 2 | API schemas + database v1 | POC results |
| 3 | Authentication, permissions, audit | Database and security design |
| 4 | Customer/Location | Foundation |
| 5 | Device identity + GPS/Dashcam | Customer/Location |
| 6 | Installation/Dismantle history | Device Master |
| 7 | Ticket/Group core | Foundation and Master Data |
| 8 | Queue, Batch Claim, Processor Lock | Ticket/Group core |
| 9 | Stage workflow and evidence | Ticket/Group + lock |
| 10 | Offline sync and reconciliation | Stage/evidence + POC |
| 11 | PIC verification, notifications, reports | Ticket workflow |
| 12 | Archive, backup, recovery | Evidence/storage |
| 13 | UAT and pilot | All prior workstreams |

## 5. Definition of Done

A feature is Done only when:
- Approved requirement and acceptance criteria are linked.
- Data model and API contract are updated.
- Server-side permission and scope enforcement exists.
- State and transaction rules are enforced.
- Audit event is recorded for required actions.
- Unit, integration, API and relevant end-to-end tests pass.
- Offline behavior is tested if applicable.
- Error, quota and retry behavior is safe.
- User interface is usable at supported screen sizes.
- No secret or sensitive production data is exposed.
- Documentation and release notes are updated.
- Code is reviewed and merged through the repository workflow.

## 6. Change Control

- Owner-approved business decisions are locked.
- A developer/LLM must not reinterpret or silently alter a locked decision.
- A technical limitation must be demonstrated with reproducible evidence.
- A proposed change must state: affected requirement, reason, alternatives, security/data/cost/workflow impact, migration impact, and test impact.
- Only the owner can approve a change to business commitments, including Rp0.
- Technical implementation details may be resolved by the analyst if they do not contradict the approved baseline.
- Do not restart broad Discovery cycles for implementation details that can be resolved from the approved specifications.

## 7. Risks and Stop Conditions

Stop the affected workstream if:
- D1 cannot guarantee required transaction semantics.
- Offline encryption or account isolation cannot be proven.
- A required service would incur recurring cost.
- Data integrity or audit history can be lost.
- Permissions can be bypassed through direct API calls.
- Photo archive cannot be verified before primary deletion.
- Implementation requires weakening a locked business rule.

Continue unaffected workstreams only when isolation is proven and no shared data integrity risk exists.

## 8. Immediate Next Actions

1. Execute Gate 1 POC, beginning with D1 transaction/concurrency tests.
2. Record exact Cloudflare free-tier limits and account-level availability at test time.
3. Do not begin full UI implementation until POC report is accepted.
4. After POC passes, finalize OpenAPI schemas and database migration v1.
5. Convert this plan into a repository issue backlog with traceability.

**End of Implementation Plan**


## Owner-policy implementation checkpoint — 2026-12-24

### Implemented and locally validated on the isolated branch
- WITA (Asia/Makassar) date utility and 00:00 WITA scheduled auto-PENDING transition for claimed QUEUED/IN_PROGRESS Tickets; AWAITING_VERIFICATION and terminal states remain unchanged. Batch state/membership is left to PIC/Supervisor.
- Competency Matrix, skill tables/indexes, competency gates, and in-app safety workflow schema/filters removed from MVP.
- Online-only year-scoped Ticket/Batch reference sequence storage and allocator utility, with concurrent allocation tests. Ticket/Batch create APIs do not yet consume it.
- Report schedule/detail/period DDL, immutable schedule-version history, WITA Daily/Weekly/Monthly period normalization, idempotent current-period generation, and owner-only create/update service; local D1-compatible tests pass. Authenticated Worker CRUD endpoints and full Report execution/evidence/verification are not wired.
- 30-day receipt response compaction metadata and fail-closed compaction service. It requires a recent Google Drive backup marked RESTORE_VERIFIED. The service is not scheduled/enabled; no receipt has been compacted.

### Still open — production HOLD
- Actual D1 export, encrypted daily Google Drive upload, integrity verification, restore automation, backup failure alerts, and credential/folder configuration.
- Authenticated Ticket/Batch create/claim/dispatch/start/submit/verify/cancel APIs and integration of reference allocator.
- Authenticated Report schedule APIs, manual Report Ticket lifecycle, Report evidence/Work Packet integration, and Supervisor verification.
- Offline 24-hour authorization lease enforcement, user-held recovery-secret lifecycle/UI, physical-device revocation behavior, and 12-hour Superuser stuck-claim recovery workflow.
- Production Firebase integration, full Worker/browser sync transport, R2 binary upload/verification/cleanup, Work Packet integration into primary DDL/Worker, and physical Android testing.
- Production D1 configuration, hosted end-to-end tests, whole-system daily workload, backup/restore rehearsal, and deployment/UAT.

No business-policy choices remain open in POL-01 through POL-10. The remaining blockers are implementation, credentials/environment configuration, and validation. No production deployment, migration, or main modification has been performed.
