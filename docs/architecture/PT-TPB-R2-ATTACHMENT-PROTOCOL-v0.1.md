> **HISTORICAL / NON-CANONICAL — DO NOT IMPLEMENT FROM THIS FILE.** Retained for audit trail and historical context only. Active authority: `AI-START-HERE.md`, `docs/readiness/INDEX.md`, `docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md`, and canonical files listed in `docs/readiness/REPOSITORY-DOCUMENT-REGISTER-v1.0.md`. If this file conflicts with those sources, this file is superseded.

# PT TPB R2 Attachment Upload and Verification Protocol — Prototype v0.1

**Status:** local R2 emulator prototype and test evidence only. No real Cloudflare R2 bucket or production Worker endpoint is used.

## 1. Purpose

Offline work may contain photos and other evidence. D1 stores attachment metadata; R2 stores object bytes. The client must not mark evidence as uploaded or verified merely because it sent bytes or received a response from an intermediate step.

## 2. Required upload sequence

1. The Ticket command must first be accepted by the server. A conflicted or unaccepted command cannot trigger evidence upload.
2. D1 contains an attachment row in `LOCAL_PENDING` with the expected SHA-256, byte size, media type, Ticket, uploader, and no object key.
3. The server generates an opaque attachment object key. The client does not choose or overwrite object keys.
4. The Worker recalculates SHA-256 from received bytes. A mismatch rejects the upload before writing R2.
5. The Worker writes the object to R2 with attachment ID and SHA-256 metadata, then reads object metadata back to confirm identity, size, and hash metadata.
6. D1 transitions to `UPLOADED` with the object key only after the R2 write check succeeds.
7. The server reads the object bytes back, recalculates SHA-256, and checks size, attachment ID, and metadata.
8. D1 transitions to `VERIFIED` only after the read-back integrity check succeeds.

## 3. Retry and failure behavior

- **Lost acknowledgement after R2 put:** retry with the same attachment ID, object key, bytes, and hash. If the existing object matches exactly, return `ALREADY_PRESENT` and continue the D1 metadata update.
- **Same object key, different content:** reject with `OBJECT_KEY_CONFLICT`; never silently overwrite an existing attachment.
- **Client hash mismatch:** reject before R2 write.
- **R2 object differs from expected bytes:** keep D1 at `UPLOADED`; do not set `VERIFIED`.
- **R2 put succeeded but D1 metadata update failed:** treat the object as a possible orphan. A retry may reconcile it by exact attachment ID/hash/size match.
- **Cleanup:** do not automatically delete objects just because a D1 update failed. Orphan detection, retention/grace period, and deletion authority must be specified separately.

## 4. Local implementation

- `poc/poc-01/offline/attachment-r2-store.js`
- `poc/poc-01/test/attachment-r2.test.js`
- `poc/poc-01/wrangler.ddl-test.jsonc` — local-only `ATTACHMENTS_BUCKET` binding.
- `poc/poc-01/vitest.ddl.config.js` — includes the R2 local test suite.

The helper verifies server-side SHA-256 and uses R2 object metadata to make retries idempotent. The D1 test fixture verifies that `attachments.upload_state` moves from `LOCAL_PENDING` to `UPLOADED` and only then to `VERIFIED`.

## 5. Local test cases

Six R2 emulator tests cover:

1. Reject upload before the related command is accepted.
2. Upload, read back, hash, and update D1 to `VERIFIED`.
3. Reconcile a successful R2 put after a simulated lost D1 acknowledgement.
4. Reject client hash mismatch before writing R2.
5. Reject reuse of an object key for different content.
6. Refuse to mark D1 `VERIFIED` when the stored bytes fail server-side hash verification.

Run #139 passed: 60 automated tests and 6 real-Chromium browser checks. The R2 emulator suite passed 6/6 within the 34-test isolated DDL/receipt/R2 group.

CI evidence: https://github.com/denif94/app-development-roadmap/actions/runs/51203649215

## 6. Limitations

- This uses the local Workers R2 emulator binding, not hosted Cloudflare R2.
- No R2 quota, Class A/B operation, storage, or hosted latency measurements are claimed.
- The helper is not connected to a production Worker route, authentication middleware, or actual command-receipt verification.
- No concurrent different-payload upload race, multipart/resumable upload, signed URL, virus/content scanning, retention policy, or automated orphan cleanup is implemented.
- The test uses synthetic image bytes, not real company or employee evidence.
- The D1 metadata row and R2 object are not one atomic cross-service transaction. Retry/reconciliation is required for partial success.

## 7. Production gate

Do not deploy the prototype as a production upload service until the Worker endpoint enforces authenticated user/device and Ticket scope, server-generated object keys, command acceptance, byte limits/media validation, server-side hashing, D1 metadata transitions, retry behavior, orphan reconciliation, and approved retention/deletion policy. Hosted R2 tests remain gated behind the local full-system capacity and security checks.
