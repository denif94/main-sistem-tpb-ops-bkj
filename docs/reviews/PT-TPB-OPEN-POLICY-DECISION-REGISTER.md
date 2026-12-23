# PT TPB Open Policy Decision Register

**Status:** Engineering recommendations for owner review; none of the recommendations below are owner-approved policy.
**Date:** 2026-12-24
**Branch:** `fix/phase-1-timestamp-units`
**Authority:** The Consolidated Engineering Baseline v1.0 and Ticket-centric target contracts remain controlling. This register does not authorize production implementation, migration, or deployment.

## Purpose

Separate decisions that can be recommended technically from business, security, and retention policies that only PT TPB's owner can approve. Do not silently convert a recommendation into an implementation rule.

## Decision register

| ID | Topic | Current confirmed constraint | Engineering recommendation | Owner decision still required |
|---|---|---|---|---|
| POL-01 | Ticket / Batch references | References must be opaque, immutable, globally unique, independent of Customer/Location, and system-generated. | Generate references online only inside the same atomic server transaction that creates the Ticket/Batch. Use separate prefixes (for example `TPB-TKT-` and `TPB-MOB-`) plus a cryptographically random, URL-safe token; enforce a database UNIQUE constraint and regenerate on collision. Keep UUID/ULID internal IDs as canonical keys. Offline drafts use local UUIDs and receive the human reference only after server acceptance. | Approve display format, token length/character set, and whether year or site code may appear. Recommendation: no Customer/Location/site/year encoding, and no offline allocation. |
| POL-02 | Command receipt retention | Same actor + device + command ID + payload must replay the canonical result. A retry after receipt deletion could re-execute an old command. | Do not hard-delete idempotency identity while any supported client may retry. Separate compact permanent idempotency tombstones (key, payload hash, terminal result reference) from larger response payloads, which may be archived or compacted under a verified process. Keep append-only business/security events under a separately approved retention schedule. | Approve maximum offline retry/recovery horizon and legal/company retention schedule. Until then, automatic receipt/event deletion stays disabled. |
| POL-03 | Offline encryption recovery | AES-GCM local encryption is prototyped. Lost passphrase currently has no recovery; device revocation cannot remotely erase a device that remains offline. | Prefer a user-held recovery secret generated at enrollment, stored outside the device, with a controlled recovery ceremony and audit. Do not silently escrow every user's key with a single Superuser. Recovery must rotate/wrap a new local key and must not expose plaintext data to the server. If recovery secret is lost, disclose that local data may be unrecoverable. | Approve recovery model, accountable roles, user procedure, and acceptable recovery burden. Security review and physical-device testing required before use. |
| POL-04 | Offline unlock/authorization lease | Previously authorized work may be progressed offline; server-side revocation takes effect only when the device reconnects. No lease duration is approved. | Use a finite, server-issued offline authorization lease bound to user, device, scope, and last server validation. On expiry, allow preservation/export/sync of encrypted unsent work but block starting new offline work until online revalidation. Do not set the duration in code before field-work duration and risk tolerance are confirmed. | Approve maximum offline duration and behavior for a shift that crosses lease expiry. Validate against actual mining-site connectivity. |
| POL-05 | Stuck claim / execution recovery | No automatic claim expiry. Superuser recovery requires reason/audit and must preserve unsynced work as a conflict. | Keep automatic expiry disabled. Provide an online-only Superuser recovery action that shows last server activity, active execution, device status, and pending sync indicators; require explicit reason and retain the old claim/execution history. Recovery must never silently discard offline payloads. | Approve inactivity/grace criteria, evidence required before force release, and who may authorize recovery. |
| POL-06 | SLA / overdue priority | Queue prioritizes urgent/overdue work, but `due_at` remains NULL until an approved SLA policy exists. | Keep SLA assignment configurable by Ticket Type/customer contract only after policy approval. Do not infer due dates from creation time or use a default number of hours. Queue must treat NULL due date as not overdue. | Approve priority classes, response/completion targets, calendar, holidays, pause conditions, and who can override urgency. |
| POL-07 | Competency matrix | Claims must validate active, verified, unexpired competency requirements when configured. No skill requirement may be invented where no matrix exists. | Start with a controlled matrix by Ticket Type and work risk, mapping competency, required level, evidence, issuer, validity, and verifier. A missing matrix must be an explicit configuration gap for designated high-risk work, not an implicit pass. Do not hard-code certificate names before HSE/operations review. | Approve work-type mapping, minimum qualifications, validity rules, and who verifies certificates. |
| POL-08 | Report Ticket verifier | Report is a Ticket Type. Ticket Groups do not exist; Mobilization Batch is a physical trip and cannot be used as a generic Report container. | Assign an effective verifier directly to each Report Ticket (or use the common Ticket verifier assignment if that becomes the approved canonical model). Do not create a Report-only Mobilization Batch. Keep Report requestor as an external contact snapshot, separate from internal verifier. | Confirm whether verifier is selected at creation, inherited from a schedule, or assigned later by Supervisor; approve substitute-verifier rules for Reports. |
| POL-09 | Report recurrence and target dates | Report discovery supports Daily/Weekly/Monthly schedules and optional target completion date; schedule behavior is not yet reconciled with the Ticket-centric API/DDL. | Model a versioned Report Schedule that creates independent queued Report Tickets idempotently by schedule ID + normalized reporting period. Scheduler creates Tickets only; it never claims, starts, or closes them. Report Tickets do not require Customer/Location unless the report scope explicitly does. | Confirm schedule ownership, timezone WITA, holidays/weekend behavior, lead time, catch-up limit, PIC/verifier assignment, and notification policy. |

## Implementation gates

1. Items POL-01 through POL-09 are proposals, not approved policy.
2. The database and Worker may implement only constraints already present in the controlling baseline or separately approved owner decisions.
3. Where a decision is not approved, preserve a safe non-destructive state: no automatic receipt deletion, no automatic claim expiry, no invented SLA, no offline reference allocation, and no generic Report Batch.
4. A policy approval does not by itself approve production deployment. Security, D1/R2 capacity, integration, Android, recovery, and restore tests remain separate gates.
5. Any later owner decision must update this register and the affected canonical API/DDL/workflow documents together, then pass CI.

## Current disposition

- POL-01: recommendation ready for owner review; not implemented.
- POL-02: destructive retention remains disabled; policy open.
- POL-03: recovery prototype/design required; policy open.
- POL-04: lease not implemented; policy open.
- POL-05: no automatic expiry; recovery procedure incomplete.
- POL-06: no SLA/due-date defaults.
- POL-07: competency enforcement is conditional on configured verified requirements.
- POL-08/POL-09: Report Ticket reconciliation required before implementation.
