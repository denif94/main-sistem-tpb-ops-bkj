> **OWNER POLICY ADDENDUM — 2026-12-24.** Recovery uses a user-held recovery secret; offline authorization lease is 24 hours. Expiry blocks new offline work but preserves encrypted unsynced work for online revalidation/sync. All user-visible time is WITA (`Asia/Makassar`). Automatic PENDING at 00:00 WITA increments Ticket version; late sync must preserve evidence and reconcile as conflict. No competency/safety data is required or collected in the MVP.

# PT TPB Offline Data Encryption — Design Note v0.1

**Status:** Prototype and local test evidence only. Not production security approval.

## 1. Objective

Protect offline Ticket work payloads and captured evidence from direct inspection of the browser's IndexedDB records or the browser profile's database files.

The prototype uses Web Crypto AES-GCM with a 256-bit key. Each encrypted value receives a fresh 96-bit random IV and 128-bit authentication tag. Additional authenticated data (AAD) binds ciphertext to its command/evidence identifiers and expected Ticket version, so copying ciphertext to a different record identity fails authentication.

## 2. Implemented prototype

File: `poc/poc-01/offline/secure-outbox.js`

- `createOfflineEncryptionKey()` creates a non-extractable AES-GCM session key for the current in-memory session.
- `key-vault.js` creates a random 256-bit data-encryption key and stores only a wrapped envelope in IndexedDB v3. The envelope is protected with a PBKDF2-HMAC-SHA-256 derived AES-GCM key (600,000 iterations); its authenticated data binds it to the user ID, device ID, key ID, and key version.
- `unlockOfflineKey()` restores the same non-extractable key after a page reload when the correct user-held secret is supplied. Passphrase rotation and local wrapped-key-entry deletion are prototyped.
- `encryptOfflinePacket(packet, key)` encrypts the command payload, evidence Blob bytes, and evidence filename/media-type metadata before passing the packet to the existing IndexedDB outbox.
- The stored evidence Blob contains ciphertext, not the original file bytes.
- Ciphertext bytes are stored once in the Blob; the companion envelope stores only algorithm/version/IV metadata, avoiding duplicate local storage.
- Unit tests reject wrong keys and detect evidence-byte tampering and evidence-identity mismatch.
- `decryptOfflineCommand` and `decryptOfflineEvidence` require the caller to supply the session key.
- The module does not store the CryptoKey in IndexedDB, localStorage, or sessionStorage.
- Conflict, terminal rejection, and acknowledgement response bodies are allowlisted to minimal fields, encrypted with AES-GCM, and stored as ciphertext in IndexedDB. Arbitrary server response fields are discarded. Only sync state flags remain visible for local indexing.
- Wrong-key, ciphertext-tampering, and AAD identity-mismatch cases fail closed.

## 3. Key lifecycle boundary

The key-vault prototype restores the per-device data key after a page reload by deriving a wrapping key from a user-held secret and unwrapping the stored envelope. The raw data key and passphrase are not persisted.

Important unresolved policy:
- The prototype rejects secrets shorter than 20 characters. This is only a minimum-length guard, not an entropy measurement. The production secret must be high entropy and generated/issued securely. A short PIN or ordinary weak password is not acceptable.
- There is no recovery/escrow mechanism. If the secret is lost, the encrypted local work is unrecoverable.
- Device revocation cannot immediately erase or disable a device that is offline. A revoked device can still unlock its locally wrapped key until it reconnects or the local key material is removed.
- No maximum offline unlock/authorization lease has been approved.
- PBKDF2's 600,000-iteration cost has not yet been benchmarked on physical Android devices.

The prototype therefore demonstrates technical key restoration, not an approved production key-management policy. A platform authenticator/WebAuthn PRF may be evaluated as an alternative or additional unlock factor, subject to actual device/browser support.

## 4. Metadata still visible

This is not full-database encryption. The following fields remain visible to support local queue indexing and synchronization:
- command ID, Ticket ID, command type, expected version, creation timestamp, sync state;
- evidence local ID and association IDs;
- evidence SHA-256 and payload SHA-256;
- conflict, rejected, and acknowledgement state flags remain visible for indexing; response bodies are AES-GCM ciphertext. Evidence integrity hashes and storage state remain visible.

Use opaque identifiers where possible. Do not put names, phone numbers, customer contact details, GPS coordinates, or sensitive work descriptions into visible metadata. Conflict, terminal rejection, and acknowledgement responses must always use the encrypted APIs.

## 5. Threat model and limitations

The prototype helps protect data at rest from someone who can inspect IndexedDB files but does not have the session key.

It does not protect against:
- malicious JavaScript executing in the authenticated application origin (XSS or compromised dependencies);
- malware, keyloggers, or a compromised operating system/user profile;
- a user who has unlocked the application and can inspect decrypted data;
- screenshots, exported files, or copies made outside the encrypted outbox;
- browser storage eviction, device loss, or physical damage;
- an attacker who can modify application code before the user unlocks it.

A non-extractable Web Crypto key is not a substitute for device security or XSS prevention. Encryption does not replace server-side authorization, session expiry, device revocation, or audit.

## 6. Required before production

1. Approve how high-entropy unlock secrets are generated, issued, stored by users, and recovered.
2. Define the maximum offline unlock window and how server revocation takes effect after reconnection.
3. Ensure all production callers use the encrypted conflict/rejection/acknowledgement APIs; legacy plaintext helpers are retained only for compatibility tests and must not be used by production clients.
4. Define device replacement, shared-device cleanup, and key rotation/recovery.
5. Define retention and secure deletion behavior, including evidence after successful R2 verification.
6. Add XSS/CSP/dependency security controls and test them.
7. Benchmark PBKDF2 unlock latency on supported physical Android devices; validate quota-failure rollback and interrupted-write recovery. Quota and interrupted-write tests use injected browser storage faults and transaction aborts; they do not reproduce an actual OS/browser process crash or physical storage exhaustion.
8. Integrate with Worker command authentication and R2 attachment upload only after local protocol tests and quota simulation pass.

## 7. Local validation evidence

GitHub Actions run #206 on the architecture branch:
- 33 POC tests passed.
- 34 DDL/command-protocol and local R2 emulator tests passed.
- 27 offline IndexedDB, encryption, key-vault, and sync-coordinator tests passed.
- 10 Chromium browser checks passed, including wrapped-key unlock after reload, encrypted conflict/acknowledgement responses, quota-fault rollback, and interrupted-transaction recovery.
- Total: 94 automated tests and 10 browser checks passed (104 checks combined).
- Run: https://github.com/denif94/app-development-roadmap/actions/runs/51226708756

The tests also verify that ciphertext is stored only once per evidence item; wrong keys, altered evidence bytes, changed record identity, wrong unlock secrets, and short PIN-like secrets are rejected. Conflict, terminal rejection, and acknowledgement response bodies remain ciphertext at rest and decrypt only with the correct session key. The local sync coordinator test covers per-Ticket ACCEPTED/CONFLICT/REJECTED outcomes, bounded pages, lost-ack replay with one simulated server-side effect, and response-ID validation; its transport is a mock adapter, not a production Worker. Quota and interrupted-write fault-injection tests verify stable error mapping, atomic rollback, and database reopen without partial records. They do not reproduce actual OS/browser process termination or physical storage exhaustion.

This evidence is from local CI/Chromium and fake IndexedDB. It is not hosted Cloudflare D1/R2, production Worker integration, or physical-device validation. The key-vault and 600,000-iteration PBKDF2 setting still require performance and usability validation on supported Android devices.

**No production deployment, hosted D1 request, paid service, KKH change, or PR merge was performed.**
