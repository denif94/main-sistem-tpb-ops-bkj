> **OWNER POLICY ADDENDUM — 2026-12-24.** Offline authorization lease is 24 hours. Recovery uses a user-held recovery secret. On lease expiry, new offline work is blocked, but encrypted unsynced work is preserved and may be safely synchronized/revalidated online. All displayed timestamps and business calendar calculations use WITA (`Asia/Makassar`), independent of device timezone. Late sync after automatic PENDING must produce an explicit version conflict/reconciliation; it must not restore an old active status or discard evidence.

> **OWNER POLICY ADDENDUM — 2026-12-24.** Offline authorization lease is 24 hours. Recovery uses a user-held recovery secret. On lease expiry, new offline work is blocked, but encrypted unsynced work is preserved and may be safely synchronized/revalidated online. All displayed timestamps and business calendar calculations use WITA (`Asia/Makassar`), independent of device timezone. Late sync after automatic PENDING must produce an explicit version conflict/reconciliation; it must not restore an old active status or discard evidence.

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

Latest complete local CI run before the hosted follow-up:

- GitHub Actions Run #263: [local architecture validation](https://github.com/denif94/app-development-roadmap/actions/runs/51244852334).
- Existing POC-01 local Workers D1-compatible tests: 33/33.
- PT TPB DDL, command protocol, local R2 emulator, and architecture sync Worker tests: 40/40.
- Work Packet schema experiment tests: 6/6.
- Offline IndexedDB, encryption, key-vault, and sync coordinator tests: 27/27.
- Real Chromium offline browser checks: 10/10.
- Total: 106 automated tests plus 10 browser checks passed.

The architecture Worker tests cover:
- Authenticated session verification against active user/device records.
- Valid Submit Pending updates Ticket status/version and atomically ends execution/releases claim, records one event and one receipt.
- Same command ID + same payload replays the original receipt without duplicate event/receipt.
- Same command ID + different payload is rejected.
- Stale version returns CONFLICT without changing Ticket, execution, claim, or event history.
- Revoked devices and invalid tokens are rejected.
- Per-Ticket outcomes remain independent inside a bounded command batch.

The browser and sync coordinator tests separately cover encrypted local command/evidence storage, wrapped-key unlock, conflict/rejection/acknowledgement encryption, lost-ack retry, bounded pages, quota-fault rollback, and interrupted-transaction recovery.

CI evidence: https://github.com/denif94/app-development-roadmap/actions/runs/51244852334

## 7. Hosted integration smoke evidence

A quota-capped hosted smoke was run after the user reopened the hosted-test option. It used a fresh isolated Cloudflare D1 database and the architecture Worker entrypoint; it did not reuse the older POC database.

- GitHub Actions Run #6: [hosted sync smoke](https://github.com/denif94/app-development-roadmap/actions/runs/51243641791).
- Evidence artifact: [hosted smoke JSON](https://github.com/denif94/app-development-roadmap/actions/runs/51243641791/artifacts/17626160169).
- Detailed report: [PT-TPB-ARCHITECTURE-HOSTED-SYNC-SMOKE-REPORT.md](../technical/PT-TPB-ARCHITECTURE-HOSTED-SYNC-SMOKE-REPORT.md).
- Synthetic scope: two Tickets, one Customer, one Work Location, one Technician, one Device; no stress test.
- Hosted checks passed: Worker health, test session authentication, unauthenticated rejection, independent ACCEPTED/CONFLICT outcomes, Submit Pending atomic state change, claim/execution release, event/receipt persistence, idempotent replay, and rejection of command-ID reuse with a different payload.
- D1 metadata for the two command transaction batches: 27 Rows Read and 18 Rows Written. DDL and seed phases separately reported 64/100 and 8/47. These are not the complete daily database meter; lookup and inspection queries are excluded.

The hosted run proves one narrow Worker + D1 command path works on Cloudflare infrastructure. It does not prove production authentication, full command coverage, R2, offline browser-to-Worker integration, concurrent hosted races, or daily quota capacity.

## 8. Explicit limitations

- The current Worker command handler implements only the Submit Pending prototype path; it is not the complete command set.
- The test HS256 session verifier is not a production identity provider integration. Production should use an approved identity provider and an asymmetric verification model or another formally reviewed trust boundary.
- Test-only auth diagnostics and inspection endpoints are guarded by `ENABLE_TEST_METRICS`; the sync route is guarded by `SYNC_API_ENABLED`. The hosted workflow must redeploy the test Worker with both flags false after the smoke run.
- Local R2 emulator tests are separate from the coordinator; no actual Cloudflare R2 upload flow was tested.
- No production PWA/Service Worker, background sync, real multi-tab production workflow, or Android physical-device test exists.
- PBKDF2 latency/usability and browser storage behavior require physical Android validation.
- Device revocation cannot immediately affect an offline device. Maximum offline unlock/authorization duration and recovery grace remain policy decisions.
- Sync batch size, change-feed cursor/retention, payload size, and attachment limits remain unresolved.
- The complete daily workload has not been proven to stay within 3.5M D1 Rows Read and 70K Rows Written.

## 9. Production and capacity gate

**Bounded hosted integration smoke: PASS on Run #6. Production/capacity gate: HOLD.** A later Run #7 failed its auth diagnostic with SIGNATURE_INVALID, but its post-test lockdown succeeded. Secret fingerprint diagnostics and a propagation delay have since been added; those changes are locally validated but have not yet been proven in another hosted run.

Broad hosted stress/capacity tests remain blocked until local whole-system simulations meet the agreed reserve thresholds. Do not rerun the old A–E stress harness. Do not deploy production, activate paid services, change KKH, or merge PR #1 without explicit approval.
