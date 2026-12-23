# PT TPB Offline Data Encryption — Design Note v0.1

**Status:** Prototype and local test evidence only. Not production security approval.

## 1. Objective

Protect offline Ticket work payloads and captured evidence from direct inspection of the browser's IndexedDB records or the browser profile's database files.

The prototype uses Web Crypto AES-GCM with a 256-bit key. Each encrypted value receives a fresh 96-bit random IV and 128-bit authentication tag. Additional authenticated data (AAD) binds ciphertext to its command/evidence identifiers and expected Ticket version, so copying ciphertext to a different record identity fails authentication.

## 2. Implemented prototype

File: `poc/poc-01/offline/secure-outbox.js`

- `createOfflineEncryptionKey()` creates a non-extractable AES-GCM session key.
- `encryptOfflinePacket(packet, key)` encrypts the command payload, evidence Blob bytes, and evidence filename/media-type metadata before passing the packet to the existing IndexedDB outbox.
- The stored evidence Blob contains ciphertext, not the original file bytes.
- Ciphertext bytes are stored once in the Blob; the companion envelope stores only algorithm/version/IV metadata, avoiding duplicate local storage.
- Unit tests reject wrong keys and detect evidence-byte tampering and evidence-identity mismatch.
- `decryptOfflineCommand` and `decryptOfflineEvidence` require the caller to supply the session key.
- The module does not store the CryptoKey in IndexedDB, localStorage, or sessionStorage.
- Conflict responses and acknowledgement payloads are allowlisted, then encrypted with AES-GCM before IndexedDB persistence; arbitrary server response fields are discarded.
- Wrong-key, ciphertext-tampering, and AAD identity-mismatch cases fail closed.

## 3. Key lifecycle boundary

The encryption module deliberately does not decide how an authenticated user obtains or restores the key. The production application must integrate a reviewed key-unlock mechanism with authentication and device/session revocation.

The current browser test demonstrates that after a full page reload:
- encrypted records remain ciphertext in IndexedDB;
- the in-memory key is gone;
- the records cannot be decrypted until a valid key is supplied again.

This is intentional, but it also means the current prototype does not yet provide a user-friendly offline re-unlock flow. Do not persist the raw key beside the encrypted data. Do not use a short numeric PIN directly as an AES key. A future design must assess a high-entropy user-held secret, platform authenticator/WebAuthn-based key wrapping where supported, recovery, device replacement, and account revocation.

## 4. Metadata still visible

This is not full-database encryption. The following fields remain visible to support local queue indexing and synchronization:
- command ID, Ticket ID, command type, expected version, creation timestamp, sync state;
- evidence local ID and association IDs;
- evidence SHA-256 and payload SHA-256;
- conflict and acknowledgement state flags remain visible for indexing; response bodies are encrypted. Evidence integrity hashes and storage state remain visible.

Use opaque identifiers where possible. Do not put names, phone numbers, customer contact details, GPS coordinates, or sensitive work descriptions into visible metadata. Conflict and acknowledgement payloads must be constrained to minimal non-sensitive fields or encrypted in a subsequent implementation pass.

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

1. Approve the user/device authentication and offline key-unlock/recovery model.
2. Confirm all conflict responses and acknowledgement payloads use the encrypted APIs; reject plaintext response persistence in production integration.
3. Define device revocation behavior and what happens to encrypted data on shared/lost devices.
4. Define retention and secure deletion behavior, including evidence after successful R2 verification.
5. Add XSS/CSP/dependency security controls and test them.
6. Test storage quota failures, browser crashes during writes, and recovery after device restart.
7. Validate supported browsers and mobile devices, including actual Android devices.
8. Integrate with Worker command authentication and R2 attachment upload only after local protocol tests and quota simulation pass.

## 7. Local validation evidence

GitHub Actions validation for the encrypted offline outbox follow-up (run result to be recorded after CI completes):
- 21 legacy POC tests passed.
- 34 DDL/command-protocol tests passed.
- 13 IndexedDB tests passed, including 4 AES-GCM tests and allowlist checks for conflict/acknowledgement metadata.
- 7 Chromium browser checks passed, including encrypted payload/photo storage, decryption with the in-memory session key, and locking encrypted records after reload when that key is no longer present.
- Total: 68 automated tests and 7 browser checks passed.

The latest test also verifies that ciphertext is stored only once per evidence item and that a wrong key, altered evidence bytes, or changed evidence identity fails decryption.

This evidence is from local CI/Chromium and fake IndexedDB. It is not hosted Cloudflare D1/R2, production Worker integration, or physical-device validation.

**No production deployment, hosted D1 request, paid service, KKH change, or PR merge was performed.**
