> **OWNER POLICY ADDENDUM — 2026-12-24.** Offline authorization lease is 24 hours. A user-held recovery secret is required. Expired lease blocks starting new offline work, but encrypted unsynced work remains preserved and can be synchronized after online revalidation. The server's 00:00 WITA automatic PENDING transition increments Ticket version; stale offline commands must be surfaced as conflicts without deleting local evidence. Device timezone must not control business dates.

# PT TPB Offline IndexedDB Outbox Protocol — Prototype v0.1

> **Historical baseline.** This v0.1 document predates IndexedDB schema v3, AES-GCM encryption, the per-device key vault, terminal REJECTED outcomes, and the local sync coordinator. Use `PT-TPB-OFFLINE-SYNC-PROTOCOL-v0.2.md` as the current prototype description. Retained for historical test context.

**Status:** local prototype and test evidence only. Not approved for production deployment.

## 1. Purpose

Model browser-local persistence for Ticket work performed offline. The local store must preserve the command and its evidence until the server outcome is known, and must not confuse a locally completed task with a server-accepted Ticket transition.

## 2. IndexedDB stores

### `commands`

One record per client-generated command ID. Ready commands are read using bounded keyset pages (default 20, hard maximum 100), ordered by `createdAt` then `commandId` so equal timestamps do not create duplicate or skipped pages:

- `commandId`: stable idempotency key; never regenerate for a retry of the same command.
- `ticketId`, `commandType`, `expectedVersion`.
- `payloadSha256` and immutable command payload.
- `evidenceIds`: references to locally stored evidence.
- `createdAt`.
- `syncState`: `READY` or `CONFLICT`.
- `conflictResponse`: canonical server conflict response, when applicable.

### `evidence`

One record per local evidence item:

- `localId`, `commandId`, SHA-256, file name, media type, and Blob bytes.
- `uploadState`: `LOCAL_ONLY` or `VERIFIED` in this prototype.
- `commandAcked`, `objectKey`, and server-confirmed hash.

The two stores are separate so a Ticket command can be acknowledged without prematurely deleting its photos or other evidence.

## 3. Required state rules

1. **Enqueue atomically.** Insert the command and all evidence references/Blobs in one IndexedDB read-write transaction. If any evidence insert fails, the command insert must roll back too.
2. **Retry after lost acknowledgement.** Keep the same command ID, payload hash, expected version, and payload. Do not create a second command merely because the response was lost.
3. **Accepted command.** Delete the command from the ready outbox only after receiving the canonical server acknowledgement. Keep evidence bytes locally; mark them as belonging to an acknowledged command.
4. **Evidence retention.** Retain the local Blob until the server confirms that the uploaded object exists and its SHA-256 matches. Only then may local evidence be purged.
5. **Version conflict.** Mark the old command `CONFLICT`; exclude it from automatic retries, but preserve the command and all evidence. Reconciliation must use refreshed server state and a **new command ID**. Never mutate the old command payload or expected version.
6. **Per-Ticket isolation.** A successful Ticket sync must not delete or overwrite another Ticket's conflicted work packet.

## 4. Server command receipt contract

- The server authenticates the user and device before executing a command or replaying a stored receipt.
- Same actor + device + command ID + same payload hash returns the stored result.
- Same command ID with a different payload hash is rejected as idempotency-key reuse.
- A genuine stale-version conflict is stored as a terminal `CONFLICT` receipt. A retry returns that same conflict.
- Missing Ticket, same-version invalid transition, and unauthorized/revoked device are not misclassified as stale-version conflicts.
- A conflict receipt acknowledges the server's decision; it does **not** authorize the client to delete its offline evidence.

## 5. Prototype implementation and CI evidence

IndexedDB schema version 2 adds the compound `bySyncOrder` index. Upgrade from schema version 1 is tested with an existing READY command and evidence Blob; both survive migration. The upgrade adds missing indexes without recreating or clearing either object store. Database connections close on `versionchange` events.

Prototype files:

- `poc/poc-01/offline/outbox-store.js`
- `poc/poc-01/test/offline-indexeddb.test.js`
- `poc/poc-01/test/command-receipt.test.js`
- `poc/poc-01/scripts/offline-browser-smoke.mjs`
- `poc/poc-01/offline-browser-test.html`

Run #139: 60 automated tests passed, plus 6 real-Chromium browser checks:

- Existing POC-01 local Workers D1-compatible suite: 17/17.
- PT TPB DDL and SQL protocol suite: 25/25.
- IndexedDB outbox/evidence lifecycle suite: 9/9, including v1-to-v2 migration without losing queued work, bounded keyset paging, conflict reconciliation with a new command ID reusing the same evidence Blob, and duplicate enqueue contention across two database connections.
- Real Chromium with browser network emulation: 6/6 checks passed — schema migration, IndexedDB command/Blob persistence while offline, atomic rollback on evidence failure, bounded ordered pagination, terminal conflict evidence retention, and command/Blob persistence after a full page reload.

CI evidence: https://github.com/denif94/app-development-roadmap/actions/runs/51203649215

## 6. Explicit limitations

- `fake-indexeddb` tests the IndexedDB API contract in Node; a separate real Chromium run adds browser-level storage and offline-network checks.
- Page reload persistence is tested in Chromium, but there is no actual production PWA/Service Worker or background sync implementation. Real multi-tab contention, browser quota exhaustion, device power-loss, and storage eviction remain untested.
- The outbox prototype is not wired to production Worker command handlers or Cloudflare D1.
- R2 upload, resumable upload, orphan cleanup, and server-side object/hash verification are not implemented or tested.
- Browser-local data is not encrypted by this prototype. Device/session revocation, local logout cleanup, and protection against another person using the same device remain production security requirements.
- A successful local IndexedDB test does not prove that the full system meets the D1 daily read/write budget.

## 7. Production gate

Do not deploy this prototype as an operational offline system until production PWA/Service Worker integration, page-reload recovery, command-handler integration, authorization/device-revocation behavior, attachment upload integrity, real multi-tab conflict handling, and storage-failure recovery are implemented and tested. Keep D1 as the authority for shared Ticket state and ownership; IndexedDB is only a bounded local work queue and evidence cache.
