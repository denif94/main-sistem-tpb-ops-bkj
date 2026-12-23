# PT TPB Offline Sync Protocol — Local Prototype v0.2

**Status:** Local client-side protocol prototype and CI evidence only. Not approved for production deployment.  
**Branch:** `architecture/pttpb-redesign-stage-1`  
**Related:** API Target Contract Ticket-Centric v0.1, Offline Data Encryption Design v0.1, R2 Attachment Protocol v0.1.

## 1. Purpose and boundaries

This protocol handles previously authorized Ticket work captured offline. IndexedDB is a bounded local outbox, not a replicated authoritative database.

- D1/Worker remains authoritative for Ticket state, claim/execution ownership, authorization, verification, cancellation, and audit.
- Offline clients may persist work drafts, checklist data, structured findings, and evidence.
- Claim, dispatch, reassignment, Mobilization Batch controls, verification, cancellation, and Superuser recovery remain online-only.
- A locally prepared command is `READY_TO_SYNC`; it is not a server-accepted Ticket transition.
- No production Worker sync endpoint is connected in this prototype. The client coordinator uses an injected transport adapter for local protocol tests.

## 2. IndexedDB schema version 3

### `commands`

- `commandId`: immutable UUID/idempotency key.
- `ticketId`, `commandType`, `expectedVersion`.
- `payloadSha256`, encrypted payload envelope.
- `evidenceIds`, `createdAt`.
- `syncState`: `READY`, `CONFLICT`, or `REJECTED`.
- `conflictResponse` or `rejectionResponse`: encrypted server response envelope for terminal outcomes.

### `evidence`

- `localId`, `ticketId`, `commandId`, integrity hash.
- Encrypted Blob bytes; filename/media type metadata encrypted separately.
- `uploadState`, `commandAcked`, object metadata and server-confirmed hash.
- The ciphertext bytes are stored once in the Blob; the companion envelope stores only algorithm/version/IV metadata.

### `keyVault`

- Per-user/per-device wrapped data-encryption-key envelope.
- Stores user/device/key IDs, key version, KDF parameters, salt, IV, and wrapped key.
- Does not store the passphrase or raw AES data key.

Migration from v1/v2 to v3 adds the `keyVault` store and missing indexes without clearing existing commands/evidence. Chromium and fake-indexeddb tests verify that queued commands and Blobs survive migration.

## 3. Encryption and unlock

- Work payloads, evidence bytes, evidence filename/media-type metadata, and terminal conflict/rejection/acknowledgement response bodies use AES-GCM 256-bit encryption.
- Every encrypted value has a fresh 96-bit random IV and a 128-bit authentication tag.
- Additional authenticated data binds ciphertext to the relevant command/Ticket/evidence identity and expected version.
- A random per-device 256-bit data key is wrapped using a PBKDF2-HMAC-SHA-256-derived AES-GCM key with 600,000 iterations.
- The wrapped-key AAD binds it to user ID, device ID, key ID, and key version.
- The passphrase is never sent to the server or stored in IndexedDB. Short PIN-like secrets are rejected by the prototype.
- After a page reload, the user-held secret can unlock the wrapped key and restore access to the same encrypted local work.

This is not full-database encryption. Opaque identifiers, timestamps, sync state, hashes, and limited indexing metadata remain visible. Encryption does not protect against XSS, malicious same-origin JavaScript, malware, compromised OS profiles, screenshots, or an already-unlocked user.

## 4. Sync coordinator behavior

Prototype: `poc/poc-01/offline/sync-engine.js`.

`syncReadyCommands({ db, key, transport, batchSize })`:
1. Reads one bounded keyset page of READY commands.
2. Decrypts each payload using the unlocked per-device key.
3. Submits commands through an injected `transport.submitCommands()` adapter.
4. Validates that returned command IDs are known and not duplicated, and that each outcome matches the expected Ticket.
5. Processes each Ticket result independently.

Per-command outcomes:

| Server outcome | Local result | Evidence behavior |
|---|---|---|
| `ACCEPTED` | Remove command only after encrypted acknowledgement is stored | Keep evidence until R2 verification succeeds |
| `CONFLICT` | Mark terminal `CONFLICT`; exclude from automatic retry | Preserve command and evidence for reconciliation |
| `REJECTED` | Mark terminal `REJECTED`; exclude from automatic retry | Preserve command and evidence for authorized disposition |
| No result | Leave command `READY` | Retry later with same command ID |
| Transport/network failure | Leave all commands in the submitted page `READY` | Retry later with same IDs and payload hashes |

- A new command ID is required for conflict reconciliation.
- One Ticket's outcome does not block or overwrite another Ticket.
- A response batch containing an unknown or duplicate command ID is rejected before any local mutation.
- The client does not upload evidence until the related command has been accepted.
- A lost acknowledgement is safe only if the server persists an idempotent command receipt and returns the original result on retry.

## 5. Attachment handoff

The separate local R2 emulator prototype requires:
1. A related command accepted by the server.
2. A server-created attachment identity/object key.
3. Client bytes hashed and compared with expected SHA-256.
4. R2 write and metadata read-back.
5. Server-side object read-back and hash/size/identity verification.
6. Local evidence purge only after canonical verification acknowledgement.

The R2 emulator suite passes locally, but it is not yet orchestrated through the sync coordinator or a production Worker endpoint. D1 metadata and R2 object writes are not one atomic transaction; retry/reconciliation is mandatory.

## 6. Local validation evidence

GitHub Actions Run #197 succeeded on the architecture branch:

- Existing POC-01 local Workers D1-compatible tests: 32/32.
- PT TPB DDL, command protocol, and local R2 emulator tests: 34/34.
- Offline IndexedDB, encryption, key-vault, and sync coordinator tests: 26/26.
- Real Chromium offline browser checks: 10/10.
- Total: 92 automated tests plus 10 browser checks passed.

The sync coordinator tests cover:
- Independent ACCEPTED, CONFLICT, and REJECTED outcomes across separate Tickets.
- Encrypted local storage of terminal server responses.
- A lost acknowledgement followed by retry using the same command ID, with one simulated server-side business effect.
- Bounded sync page processing.
- Unknown/duplicate response rejection before local mutation.

CI evidence: https://github.com/denif94/app-development-roadmap/actions/runs/51226153664

## 7. Explicit limitations

- The sync transport is a test adapter, not an HTTP client or production Worker route.
- No actual Worker command handler, authentication middleware, D1 command receipt, or server-side conflict/replay transaction is integrated with this coordinator.
- Local R2 emulator tests are separate from the coordinator; no real Cloudflare R2 bucket or hosted Worker upload endpoint was used.
- No production PWA/Service Worker, background sync, real multi-tab production workflow, or Android physical-device test exists.
- PBKDF2 latency/usability and browser storage behavior require physical Android validation.
- Device revocation cannot immediately affect an offline device. Maximum offline unlock/authorization duration and recovery grace are still policy decisions.
- Sync batch size, change-feed cursor/retention, payload size, and attachment limits remain unresolved.
- These tests do not prove the complete daily workload stays within 3.5M D1 Rows Read and 70K Rows Written.

## 8. Production gate

Do not deploy this prototype as an operational offline system until the production Worker command handlers, authentication/device revocation, sync receipts, conflict/rejection review, incremental change feed, PWA/Service Worker integration, R2 upload orchestration, storage-failure recovery, Android validation, and full-system quota simulation are implemented and tested.

**Gate remains HOLD.** Hosted D1/R2 tests remain blocked until local whole-system simulations meet the agreed reserve thresholds. No production deployment, paid service, KKH change, or PR merge is authorized.
