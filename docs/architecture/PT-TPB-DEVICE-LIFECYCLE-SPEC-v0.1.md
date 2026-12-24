> **HISTORICAL / NON-CANONICAL — DO NOT IMPLEMENT FROM THIS FILE.** Retained for audit trail and historical context only. Active authority: `AI-START-HERE.md`, `docs/readiness/INDEX.md`, `docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md`, and canonical files listed in `docs/readiness/REPOSITORY-DOCUMENT-REGISTER-v1.0.md`. If this file conflicts with those sources, this file is superseded.

# PT TPB Device Lifecycle Specification — v0.1

**Status:** Local Worker prototype implemented and tested; not production approval.  
**Date:** 2026-12-23  
**Branch:** `architecture/pttpb-redesign-stage-1`  
**Related:** `PT-TPB-AUTHENTICATION-DEVICE-SECURITY-ADR-v0.1.md`

## 1. Scope

Define the server-authoritative lifecycle for one active registered device per PT TPB user account. Firebase proves the user's identity; D1 decides whether the user and registered device may use the application.

This specification does not claim hardware attestation. The current device ID is an application registration identifier. Per-device cryptographic proof-of-possession is a later security phase.

## 2. Invariants

1. A Firebase UID must map to exactly one pre-provisioned D1 user through `users.auth_subject`.
2. Only an ACTIVE D1 user may register or use a device.
3. A user may have at most one `devices.status='ACTIVE'` row. The partial unique index `ux_devices_one_active_per_user` enforces this invariant.
4. A second device must not silently replace an existing active device.
5. Device replacement requires explicit revocation of the old device before registration of the new device.
6. Every successful registration and revocation creates an append-only audit event in the same D1 transaction.
7. Every mutating device command is idempotent and uses a command ID plus canonical payload hash.
8. Device status is checked by the Worker on every protected API request. A revoked device cannot submit new online commands.
9. Device revocation does not remotely erase offline data or immediately lock an offline browser. Local unlock expiry and key recovery remain separate policy gates.
10. Do not update `last_seen_at` on every API request. If operational visibility requires it, throttle writes to a coarse interval (candidate: at most once per day) and measure the D1 write cost first.

## 3. Registration flow

Endpoint target: `POST /api/v1/devices/register`.

Authentication:
- Firebase ID token required.
- No existing device header is required because this is the initial registration.
- Resolve Firebase `sub` to an ACTIVE D1 user.
- Do not accept role, employee number, or user ID from the request body.

Request fields:
- `commandId`: client-generated UUID, immutable across retries.
- `deviceId`: client-generated random UUID, immutable for this browser installation.
- `deviceLabel`: optional, short user-editable label; maximum 64 characters.
- `payloadSha256`: hash of the canonical registration command.

Atomic server behavior:
1. Look up an existing receipt for the same user, device ID, and command ID.
2. If receipt exists with the same command type and payload hash, return its original response only if the device remains ACTIVE.
3. If the command ID is reused with a different payload hash, return `IDEMPOTENCY_KEY_REUSED`.
4. Insert the device only if the user is ACTIVE and no ACTIVE device already exists for that user.
5. Append one `DEVICE_REGISTERED` audit event.
6. Insert the accepted command receipt.
7. Commit all writes atomically.

Expected outcomes:
- `201 REGISTERED`: first device successfully registered.
- `200 REPLAYED`: exact retry of the accepted registration command and device still ACTIVE.
- `409 ACTIVE_DEVICE_EXISTS`: another active device already exists; do not revoke it automatically.
- `409 DEVICE_REVOKED`: this device ID was previously revoked; use a new device ID.
- `409 IDEMPOTENCY_KEY_REUSED`: same command ID, different payload.
- `403 USER_INACTIVE`: Firebase identity exists but D1 user is not ACTIVE.
- `400 INVALID_DEVICE_REGISTRATION`: malformed request.

The client must not mark itself registered until it receives the canonical server acknowledgement. A lost acknowledgement is retried using the same command ID and payload.

## 4. Revocation flow

Endpoint target: `POST /api/v1/devices/revoke`.

Authentication:
- Firebase ID token and active `X-PTPB-Device-ID` required.
- Actor must resolve to an ACTIVE D1 user and ACTIVE registered device.
- Actor role must be `SUPERUSER`.
- A Superuser may revoke another device, not the device currently used for the request. This prevents accidental self-lockout.
- Revocation requires a controlled reason code. Free-text reason may be optional and must not contain secrets.

Atomic server behavior:
1. Validate actor, role, target device, and target device status.
2. Reject self-revocation.
3. Update exactly one ACTIVE target device to REVOKED with server timestamp, actor, and reason code.
4. Append one `DEVICE_REVOKED` audit event.
5. Insert the command receipt.
6. Commit all writes atomically.

Expected outcomes:
- `200 REVOKED`: device status changed.
- `200 REPLAYED`: same command retry returns the original result.
- `409 DEVICE_ALREADY_REVOKED`: target is already revoked and no matching receipt exists.
- `409 IDEMPOTENCY_KEY_REUSED`: command ID reused with another payload.
- `403 ROLE_NOT_ALLOWED`: actor is not Superuser.
- `403 SELF_REVOCATION_NOT_ALLOWED`: actor attempts to revoke the device used for the request.
- `404 DEVICE_NOT_FOUND`: target device does not exist.

After revocation, the target device's next API request must fail with `DEVICE_OR_USER_INACTIVE`. It may retain local encrypted data until the offline unlock policy locks it; server revocation cannot send a command to an offline device.

## 5. Audit model

`device_events` is now present in the DDL draft with append-only UPDATE/DELETE rejection triggers.

Minimum fields:
- `device_event_id` primary key.
- `device_id` and `user_id` identifying the affected device/account.
- `event_type`: `DEVICE_REGISTERED` or `DEVICE_REVOKED`.
- `actor_user_id`.
- `occurred_at` from the server.
- `reason_code` for revocation.
- `command_id` for idempotent traceability.
- `metadata_json` restricted to non-secret operational metadata.

Enforce append-only behavior with UPDATE and DELETE rejection triggers. Do not store Firebase tokens, passwords, refresh tokens, private keys, or offline unlock secrets in device events.

## 6. D1 cost and integrity constraints

- Registration and revocation are rare administrative events; prioritize atomicity and audit integrity over minimizing a handful of writes.
- Use `command_receipts` for retry safety; do not create duplicate audit events on replay.
- Keep the one-active-device partial unique index.
- Avoid per-request `last_seen_at` writes. Any throttling strategy must be measured in local D1-compatible tests.
- No new background polling or full-device scans.
- Include device registration/revocation in the whole-system daily budget model (3.5M Rows Read / 70K Rows Written).
- No hosted D1 test until the local whole-system workload simulation passes the agreed internal ceilings.

## 7. Recovery and unresolved controls

- If the old device is lost, another active Superuser must revoke it before the replacement device can register.
- If all Superuser devices are lost, a documented out-of-band recovery procedure is required. It must not be implemented as a public bypass endpoint.
- Device ID is not hardware identity. A stolen Firebase ID token plus the registered device ID remains a bearer-credential risk.
- A future device proof-of-possession design should bind a public key to the device record and require signed request proofs. It must be benchmarked and threat-modeled before adoption.
- Offline maximum unlock duration, key recovery, and local data wipe behavior are not decided here.

## 8. Implementation status

**Local prototype: PASS**

- [x] `device_events` table and append-only triggers added to the DDL draft.
- [x] One ACTIVE device per user enforced by a partial unique index.
- [x] `POST /api/v1/devices/register` implemented behind `DEVICE_API_ENABLED=true`.
- [x] `POST /api/v1/devices/revoke` implemented for Superuser only, with self-revocation blocked.
- [x] Idempotent receipts and append-only audit events.
- [x] Injected receipt-failure rollback tests for both operations.
- [x] Concurrent first-device registration race: one winner, one conflict, no duplicate active device/event/receipt.
- [x] Local D1-compatible Worker tests: 12/12 passed in run #286, including a concurrent first-device registration race with one winner, one conflict, one active device, one audit event, and one receipt.
- [ ] Measure Rows Read/Rows Written for registration and revocation and include them in the whole-system budget.
- [ ] Add a Superuser device-list/recovery UI and user registration UI.
- [ ] Test missing device header, real Firebase JWKS retrieval, and actual Firebase account provisioning.
- [x] Sync API now fails closed unless `SYNC_API_ENABLED=true`; device routes remain disabled unless `DEVICE_API_ENABLED=true`.
- [ ] Define lost-all-Superuser-device recovery and per-device proof-of-possession.
- [ ] Physical Android validation.

Run #286: https://github.com/denif94/app-development-roadmap/actions/runs/51258294824

The device routes are disabled unless `DEVICE_API_ENABLED=true`. No hosted D1 test or production deployment was run.
