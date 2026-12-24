> **OWNER POLICY OVERRIDE — 2026-12-24.** D1 authorization for MVP uses authenticated user status, role, Work Location scope, Team membership where applicable, entity ownership, and explicit Supervisor/Superuser permissions. Competency/skill authorization checks are removed from MVP. Offline lease is 24 hours; user-held recovery secret; all business times use WITA. Do not treat the historical competency references below as operative requirements.

# PT TPB Authentication and Device Security — ADR v0.1

**Status:** Architecture decision for prototype implementation; not production approval.  
**Date:** 2026-12-23  
**Branch:** `architecture/pttpb-redesign-stage-1`

## 1. Decision

Use **Firebase Authentication on the no-cost Spark plan** as the initial identity provider for the PT TPB PWA. Use Firebase Authentication's standard Email/Password and Google sign-in providers only.

- Do not enable Firebase Authentication with Identity Platform.
- Do not enable phone/SMS authentication.
- Do not link a Google Cloud billing account or move the Firebase project to Blaze.
- No paid fallback, automatic upgrade, or billing-based overage is permitted.
- D1 remains the application account, role, authorization, device, and audit source of truth. Firebase is identity proof only.

This is preferred over Cloudflare Access as the default employee login dependency because Cloudflare Zero Trust Free currently has a 50-user limit; the paid tier is listed at US$7/user/month. PT TPB's eventual active employee count has not been confirmed to remain below 50, and the project has a hard Rp0 recurring-cost rule. Firebase Authentication's standard Email/Password and social sign-in options are no-cost on Spark and do not require a payment method. Current Firebase documentation specifies a 3,000 daily-active-user (DAU) limit for most Spark sign-in providers; exceeding a no-cost quota shuts that product off for the remainder of the month rather than creating a paid overage. This is an operational outage risk, not a reason to upgrade. The Identity Platform upgrade has separate usage/pricing rules and is explicitly excluded. Do not link Cloud Billing because that can move the project to Blaze.

## 2. Identity contract

- Firebase UID is stored in `users.auth_subject`; it is immutable and unique.
- The Worker accepts only Firebase ID tokens signed with RS256.
- Required token checks: signature, `kid`, `alg=RS256`, exact issuer `https://securetoken.google.com/<projectId>`, exact audience `<projectId>`, non-empty `sub`, `exp`, `iat`, `auth_time`, and optional `nbf`.
- The Worker resolves `sub` against an ACTIVE `users` row. A valid Google/Firebase identity alone does not create an application account or grant a role.
- Roles, Work Location scope, Team membership, assignment, and every business authorization decision remain in D1. Competency/skill gates are excluded from MVP.
- Firebase ID token refresh is handled by the Firebase client SDK. The Worker never trusts role claims supplied by the browser.
- Signing keys are obtained from Google's published Secure Token JWKS endpoint and cached briefly in the Worker isolate. An unknown `kid` forces one key-set refresh; failed key retrieval or signature verification fails closed.

## 3. Device policy

The business rule is one ACTIVE device per user account.

- Every API request in Firebase mode supplies `X-Device-Id`.
- The Worker verifies that this device belongs to the authenticated Firebase UID's D1 user and remains ACTIVE.
- A partial unique index enforces at most one ACTIVE device row per user.
- Replacing a device requires an explicit audited revocation of the prior device before registering the replacement. Login from a second device must not silently revoke or replace the first.
- Device ID is an application registration identifier, not hardware attestation or cryptographic proof-of-possession. A later security phase must evaluate a per-device WebCrypto key/DPoP challenge before treating a device as cryptographically bound.
- Device revocation blocks subsequent online API requests. It cannot instantly erase data or disable an already-unlocked offline device. Offline unlock duration and recovery grace remain separate policy gates.

## 4. Account provisioning

For the MVP, application accounts are pre-provisioned by an authorized administrator:

1. Create/enable the employee identity in Firebase Authentication.
2. Obtain the Firebase UID.
3. Create the corresponding D1 `users` record with that UID as `auth_subject`, approved role, and ACTIVE/INACTIVE status.
4. Grant Work Location scope and team/skill records separately in D1.
5. Register one device through the approved device-registration flow.

No self-sign-up may automatically create a Technician, Supervisor, Manager, or Superuser. Superuser access must be provisioned out-of-band and reviewed. The first Superuser bootstrap procedure is not implemented in this ADR.

## 5. Session and offline boundaries

- Firebase ID tokens are bearer credentials. Use HTTPS and the Firebase SDK's supported token storage/refresh behavior.
- D1 user/device status is checked on every protected Worker request; token validity alone is insufficient.
- Revoking a user or device blocks future online requests even while an unexpired ID token exists.
- Offline work remains limited to previously authorized Ticket packets and encrypted local outbox data. It does not grant authority to claim, dispatch, verify, cancel, or change roles.
- An offline device may continue to display locally cached/decrypted data until it reconnects or the local unlock window expires. Maximum offline authorization/unlock window, lost-device recovery, and key recovery are not yet approved.
- The current device ID header is not proof-of-possession. Do not claim hardware-level device binding or resistance to a stolen token.

## 6. Test-only authentication mode

The isolated hosted smoke harness still uses the former HS256 test token to avoid introducing Firebase project credentials into the POC workflow. That verifier is enabled only when both `ENVIRONMENT=test` and `AUTH_MODE=test-hs256` are explicitly configured in `wrangler.sync-test.jsonc`.

Production/default Worker behavior is Firebase RS256 verification. The sync API is disabled unless `SYNC_API_ENABLED=true`; device routes are disabled unless `DEVICE_API_ENABLED=true`. The isolated sync-test config explicitly enables only the sync route for its bounded smoke, and the workflow locks it back to false afterward. The test-mode HMAC secret must never be copied into a production Worker configuration. The hosted workflow remains an isolated smoke harness, not production deployment.

## 7. Security and cost risks

| Risk | Control / limitation |
|---|---|
| Firebase Spark reaches 3,000 DAU for most providers | Monitor sign-in DAU; if exceeded, authentication may be unavailable for the rest of the month. Do not upgrade automatically. |
| Firebase project upgraded to a billable plan | Keep Spark; do not link Cloud Billing; owner approval required for any plan change |
| Identity exists but employee is not authorized | Require a matching ACTIVE D1 user row and server-side role/scope checks |
| Second device signs into same account | D1 partial unique index; explicit revoke-before-replace |
| Stolen Firebase ID token and device ID | Bearer-token risk remains; HTTPS, short token lifetime, D1 revocation, future device proof-of-possession |
| Device remains offline after revocation | Server rejects next sync; local data remains until local lock/recovery policy applies |
| Google signing key rotation | JWKS lookup by `kid`, bounded cache, refresh on unknown key |
| Firebase outage or quota restriction | Fail closed for new online operations; preserve local outbox and retry after service recovery |
| User population exceeds Cloudflare Access Free cap | Avoid making Access a mandatory employee IdP dependency |

## 8. Not implemented / production gates

1. Firebase project creation/configuration and approved sign-in provider setup.
2. Device registration and Superuser revocation endpoints now exist as a local Worker prototype, including append-only device events, idempotent receipts, one-active-device enforcement, and injected rollback tests. They are not enabled in production configuration and have no user interface.
3. Account provisioning and first-Superuser bootstrap.
4. Per-device cryptographic proof-of-possession and lost-device response.
5. Maximum offline unlock/authorization duration and key recovery.
6. Security headers, CSP, XSS controls, dependency review, and token-storage review.
7. Real Firebase token/JWKS integration test in an isolated Firebase project; current tests use synthetic RS256 keys and injected JWKS.
8. Physical Android/browser validation.
9. Full-system D1 quota simulation within 3.5M Rows Read and 70K Rows Written/day.

No Firebase project was created and no real user identity was accessed. Device endpoints were tested only in the local Workers D1-compatible runtime. No Cloudflare resource was changed, no hosted test was run, and no production deployment was performed. Local evidence: https://github.com/denif94/app-development-roadmap/actions/runs/51257257268.

## 9. References

- Firebase Authentication: https://firebase.google.com/docs/auth
- Firebase pricing plans (Spark and no-cost products): https://firebase.google.com/docs/projects/billing/firebase-pricing-plans
- Firebase Authentication usage limits: https://firebase.google.com/docs/auth
- Firebase Authentication limits: https://firebase.google.com/docs/auth/limits
- Firebase ID token verification: https://firebase.google.com/docs/auth/admin/verify-id-tokens
- Cloudflare Zero Trust pricing: https://www.cloudflare.com/plans/zero-trust-services/
- Cloudflare Access JWT validation: https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
