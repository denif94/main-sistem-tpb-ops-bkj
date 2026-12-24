> **OWNER POLICY OVERRIDES — 2026-12-24.** For MVP, do not implement configured competency requirements in recommendations, Claim, or Execution authorization. Do not implement Competency Matrix or in-app occupational-safety workflows. All business dates/times use WITA (`Asia/Makassar`); claimed unfinished QUEUED and IN_PROGRESS Tickets become PENDING at 00:00 WITA, while AWAITING_VERIFICATION is unchanged. Receipt response detail retention is 30 days with permanent idempotency tombstones and encrypted daily Google Drive backup; compaction is disabled until backup/restore verification. Recurring Reports run at 00:00 WITA, Daily covers every calendar day, schedules created/activated before period end may generate the current period immediately, and missed periods are skipped without catch-up. These decisions override conflicting older paragraphs below.

> **OWNER POLICY OVERRIDES — 2026-12-24.** For MVP, remove configured competency requirements from recommendations, Claim, and Execution authorization. Do not implement Competency Matrix or in-app occupational-safety workflows. All business dates/times use WITA (`Asia/Makassar`); claimed unfinished QUEUED and IN_PROGRESS Tickets become PENDING at 00:00 WITA, while AWAITING_VERIFICATION is unchanged. Receipt response detail retention is 30 days with permanent idempotency tombstones and encrypted daily Google Drive backup; compaction is disabled until backup/restore verification. Recurring Reports run at 00:00 WITA, Daily covers every calendar day, schedules created/activated before period end may generate the current period immediately, and missed periods are skipped without catch-up. These owner decisions override conflicting older paragraphs below.

# PT TPB Operational Management System — Consolidated Engineering Baseline v1.0

**Status:** Consolidated engineering baseline; not production deployment approval  
**Date:** 2026-12-23  
**Company:** PT Trisatria Persada Borneo (PT TPB)

## 1. Authority and precedence

This is the current consolidated architecture authority until superseded by a later owner-approved version.

Precedence:
1. Explicit owner-approved business decisions.
2. This consolidated baseline.
3. Ticket-centric target API, ERD/DDL, state-transition contracts, offline protocol, device lifecycle specification, and security ADR, subject to their draft/prototype limitations.
4. Earlier discovery PRD, legacy architecture/API/data/workflow documents, and original POC documentation are historical references where they conflict with items 1–3.

A document marked historical, legacy, superseded, draft, or prototype is not production approval. If current drafts conflict, pause the affected implementation and resolve the conflict; do not invent a business rule.

## 2. Non-negotiable constraints

- Mandatory recurring service cost: Rp0. No paid plan, paid overage, automatic upgrade, paid fallback, or billing-linked upgrade without explicit owner approval.
- KKH remains an independent live application. Do not change, migrate, connect, or interrupt it as part of this work.
- Use synthetic data for POC and simulations. Never use production or KKH databases for POC.
- Cloudflare ecosystem remains the initial candidate, not an irreversible production commitment.
- Modular Monolith; do not split into microservices at this stage.
- D1 is authoritative for shared ownership, authorization, canonical Ticket state, verification, cancellation, and audit.
- Offline data must remain recoverable. Never discard unsynchronized work or evidence after errors/conflicts.
- Respect free-tier quotas. When a quota or internal safety budget is approached, restrict/defer work safely, notify operators, and preserve data. Never silently upgrade or incur paid usage.

## 3. Product and platform direction

Candidate deployment shape:
- Pages/PWA for the responsive web client.
- Workers for authenticated API, business commands, sync coordination, and bounded read endpoints.
- D1 as the candidate relational operational store.
- R2 as the candidate object store for photos and documents.
- IndexedDB as a bounded local cache, work packet store, and durable command/evidence outbox.
- GitHub for version control and CI.
- Company-controlled archive with access controls, encryption, integrity checks, search, and restore tests.

Authentication candidate: Firebase Authentication Spark using standard Email/Password or Google sign-in. No real Firebase project is configured yet. The documented Spark DAU shutdown risk must be monitored; do not link Cloud Billing, enable Identity Platform, or move to Blaze without explicit approval. Firebase proves identity only; application roles and authorization remain in D1.

## 4. Ticket-centric operational model

**Ticket is the independent unit of work. Ticket Groups are removed from the target architecture.** Do not implement ticket_groups, Group Claim, Group-level ownership, Group lifecycle, or Group summary counters.

Each Ticket has its own status/version, claim and assignment history, at most one active claim, execution history and at most one active execution owner, work packet, evidence, validation, verification, cancellation, and audit history.

Claim and execution are separate:
- A Technician may claim an eligible Ticket, or a Supervisor may dispatch it to a named eligible Technician.
- Team membership alone does not grant authority to execute another Technician's claimed Ticket.
- The assigned Technician starts and owns the active execution.
- Submit Pending and Submit Completion end execution and release the active claim.
- Resume from Pending or Revision requires a new authorized claim/dispatch.
- A Worker cannot set a Ticket directly to CLOSED. Only authorized verification closes it.

Canonical Ticket states:
- QUEUED
- IN_PROGRESS
- PENDING
- AWAITING_VERIFICATION
- REVISION
- CLOSED
- CANCELLED

Lifecycle:
- QUEUED → IN_PROGRESS → PENDING or AWAITING_VERIFICATION.
- PENDING → IN_PROGRESS through a new claim and start.
- AWAITING_VERIFICATION → CLOSED on authorized approval; rejection enters distinct REVISION.
- REVISION → IN_PROGRESS through authorized re-claim/reassignment and start.
- CANCELLED is terminal except for audited Superuser correction.

## 5. Mobilization Batch is a physical trip

Mobilization Batch is not a work-order group and does not merge Ticket lifecycles.

- One Batch represents one physical trip.
- Default Batch scope: one Customer, one exact controlled Work Location, one assigned Team, and one PIC.
- Actual departure origin is trip start; arrival at the designated return point is trip end. One start and one end per trip.
- Ticket claim and Batch membership are independent operations.
- A Ticket can be claimed individually. After a successful claim, the system may recommend other eligible queued Tickets for the same Customer and exact Work Location. Recommendation is optional and never auto-claims.
- Recommendation must respect user scope, Team, equipment access, priority, and eligibility. Maximum 20 candidates, keyset pagination, and server-side revalidation at selection.
- A Batch may accept Tickets while OPEN or IN_PROGRESS, but not after RETURNING. PIC/Supervisor authorization is required. Adding a Ticket after trip start does not create another start event.
- Batch states: OPEN, IN_PROGRESS, RETURNING, CLOSED, CANCELLED.
- Closing/cancelling a Batch ends active membership atomically. It does not close, cancel, verify, or otherwise change member Ticket status.
- Pending and Awaiting Verification Tickets do not prevent physical Batch close if no active execution remains.
- A claimed but unstarted Ticket must be detached/released or explicitly dispositioned before Batch close.
- A Ticket requiring another physical visit joins a new Batch.
- Batch cancellation does not automatically cancel member Tickets; retain claim, release to queue, or request Ticket cancellation as separate audited actions.
- Active execution cannot be silently reassigned. Superuser force release requires a reason and audit event, and must preserve local unsynced evidence as a conflict.

## 6. Queue and recommendation behavior

- No free-text search field/query, status filter, or user-selectable business sort in the queue.
- One Filter control with optional Customer filter.
- Page size 10 and stable keyset cursor.
- Backend always enforces actionable statuses (REVISION, QUEUED, PENDING) and Work Location authorization. Customer filter never replaces scope.
- Ordering: Revision first, then urgent/overdue, then oldest, then stable Ticket ID.
- due_at remains nullable until an approved SLA policy exists. Do not invent due dates or SLA durations.
- Recommendation is a separate optional flow, not a queue sort or bulk claim.

## 7. Local-first offline and synchronization

IndexedDB stores only scoped, bounded data required for previously authorized work: assigned Ticket/work packets, local checklists, structured findings, drafts, evidence, durable command outbox, and sync cursor.

Offline is limited to previously authorized Ticket work. Claim, dispatch, reassignment, Batch controls, verification, cancellation, and Superuser recovery are online-only.

Sync contract:
- Submit command batches of at most 10.
- Every command has immutable ID/idempotency key, payload hash, and expected entity version.
- Same ID + same payload returns the original result; same ID + different payload is rejected.
- A stale version becomes a per-Ticket conflict; it must not overwrite canonical state.
- A conflict preserves local payload and evidence for resolution.
- Keep local payload/evidence until server acknowledgement is confirmed.
- READY_TO_SYNC is a local state, not server acceptance or a canonical Ticket status.
- Per-Ticket outcomes are independent; one failed Ticket must not discard successful or unsynced sibling work.
- D1 remains authoritative. Do not replicate the full company database to each device.

Prototype encryption uses AES-GCM, but this does not establish production-grade offline security. Key unlock/recovery, metadata minimization, device revocation effects on offline data, retention/deletion, CSP/XSS/dependency hardening, storage quota/crash behavior, and physical Android validation remain open.

## 8. Security and authorization

- Server-side default-deny authorization on every protected command.
- Validate identity, active user, device, role, effective-dated Work Location scope, Team membership, current entity state, expected version, and idempotency within the command boundary.
- Firebase UID is identity only; D1 owns role and application authorization.
- Candidate device policy is one active registered device per user. Registration does not silently replace an existing device. Revocation is Superuser-only and audited; self-revocation is blocked.
- Current device ID is an application registration identifier, not cryptographic proof-of-possession or hardware attestation.
- Device lifecycle and sync Worker routes are disabled by default unless their explicit feature flags are enabled.
- Never store passwords, bearer tokens, private keys, or permanent R2 credentials in source control or plaintext local metadata.
- Append meaningful business/security audit events; do not treat retries or polling as new business events.

## 9. Workload and free-tier safety

Confirmed initial workload assumptions:
- Operational Tickets: 50–100/day.
- Report Tickets: 30–50/day.
- Combined Ticket volume: 80–150/day.
- Initial Ticketing concurrency: 8–10 users.
- Future Ticket volume scenario: 8–15×, or 640–2,250/day. This multiplier does not apply to concurrency without separate confirmation.
- KKH, SK24J, P2H: one use per user per day; module DAU is not yet specified.

D1 Free reference limits: 5M Rows Read/day, 100k Rows Written/day, 5GB storage. Internal whole-system target with 30% reserve: at most 3.5M Rows Read/day and 70k Rows Written/day. Provisional module allocations are planning budgets, not measured results. The whole-system meter is authoritative.

R2 Free reference limits: 10GB-month, 1M Class A operations/month, 10M Class B operations/month. Workers Free reference limit: 100k requests/day and 10ms CPU/request. Recheck provider limits before deployment; never assume quotas are guaranteed capacity.

No full whole-system daily Rows Read/Rows Written simulation has passed yet. Local query benchmarks and lifecycle simulations are useful evidence, not a production capacity forecast. Do not conduct broad hosted stress tests while local host-like simulations have not met agreed targets. Do not rerun the old A–E Group stress harness.

## 10. Evidence status

Latest confirmed local CI:
- Workflow Run #286: PASS — https://github.com/denif94/app-development-roadmap/actions/runs/51258294824
- POC local D1-compatible suite: 42/42.
- DDL/command/Worker/device suite: 62/62.
- Work Packet suite: 6/6.
- IndexedDB/offline suite: 27/27.
- Real Chromium offline browser checks: 10/10.
- Device lifecycle suite: 12/12, including concurrent first-device registration (one 201, one 409, one active device, one event, one receipt).

Evidence boundary: these are local Workers D1-compatible, fake-indexeddb, and Chromium CI tests. They are not hosted D1/R2 tests, not a whole-system daily quota simulation, not physical Android validation, and not live Firebase integration. The latest commit after Run #286 updates documentation only; the consolidated branch must run CI again before replacing main.

Narrow hosted sync smoke Run #6 passed for one isolated synthetic command path, but it does not prove production authentication, full sync, R2, concurrency, or daily capacity. Later hosted attempts failed before command submission. Keep hosted routes disabled by default and do not rerun without a specific local-validated reason.

## 11. Open gates before production

1. Reconcile and approve the complete PRD, target API, permission matrix, stage dictionary, and Report Ticket details against this baseline.
2. Complete full-system daily workload simulation for initial and future-volume scenarios, including reads, writes, indexes, auth/device lookups, receipts, audit, sync, and attachment metadata.
3. Measure candidate index write amplification and remove indexes without net benefit.
4. Finish R2 upload/verification/cleanup and end-to-end client-to-Worker sync transport.
5. Configure a real Firebase Spark project without Cloud Billing and validate live token/JWKS behavior; do not use production employee identities until approved.
6. Complete device recovery, proof-of-possession decision, offline revocation behavior, and Superuser recovery procedure.
7. Complete retention, deletion, archive integrity, restore testing, CSP/XSS/dependency review, and physical Android tests.
8. Resolve policy gaps without inventing defaults: Report Ticket requestor/verifier details and recurring schedule schema, and module-specific requirements.
9. Obtain explicit owner approval before production deployment, production database migration, live employee onboarding, KKH integration, or paid service.

## 12. Canonical supporting documents

- Ticket-centric API target: docs/api/API-TARGET-CONTRACT-TICKET-CENTRIC-v0.1.md
- Draft DDL: docs/architecture/PT-TPB-DDL-DRAFT-v0.1.sql
- ERD/Data Dictionary: docs/architecture/PT-TPB-ERD-DATA-DICTIONARY.md
- State transitions/commands: docs/architecture/PT-TPB-STATE-TRANSITION-COMMAND-CONTRACTS.md
- DDL structural audit: docs/architecture/PT-TPB-DDL-STRUCTURAL-AUDIT.md
- Offline sync protocol: docs/architecture/PT-TPB-OFFLINE-SYNC-PROTOCOL-v0.2.md
- Work Packet model: docs/architecture/PT-TPB-WORK-PACKET-DATA-MODEL-v0.1.md
- Device lifecycle: docs/architecture/PT-TPB-DEVICE-LIFECYCLE-SPEC-v0.1.md
- Authentication/device security ADR: docs/security/PT-TPB-AUTHENTICATION-DEVICE-SECURITY-ADR-v0.1.md
- Report Ticket discovery: docs/workflow/REPORT-TICKET-SPECIFICATION.md; historical Group/PIC assumptions require reconciliation.
- Query/scale evidence: docs/technical/PT-TPB-DDL-LOCAL-QUERY-SCALE-EXPERIMENT.md and docs/technical/PT-TPB-CONCURRENT-TICKET-LIFECYCLE-SIMULATION.md
