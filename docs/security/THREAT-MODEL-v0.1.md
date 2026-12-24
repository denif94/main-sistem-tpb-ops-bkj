# Security Threat Model v0.1 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-SEC-THREAT-001 |
| Version | 0.1 |
| Status | Initial threat model; security design review required |
| Depends on | PRD v2.0; Architecture v2.0; Permission Matrix v2.0 |
| Build authorization | Not granted |

## 1. Assets and trust boundaries

### Assets
- Customer, Work Location and contact information.
- GPS/Dashcam IMEI, SN, Unit ID, GSM and installation history.
- Ticket details, field photos, report outputs and customer requests.
- User identity, roles, location scopes and session/device state.
- Claim/execution ownership and Supervisor verification.
- Mobilization Batch trip records.
- Offline work packets, evidence Blobs, encryption keys and sync outbox.
- Audit history, command receipts, backup/archive data and configuration.

### Trust boundaries
1. User/browser/device → public API.
2. Identity provider → application identity mapping.
3. API Worker → D1 canonical state.
4. API Worker → private object storage.
5. Online server → offline local browser storage.
6. Primary online data → independent backup/archive.
7. Superuser administration → all business data and recovery operations.

## 2. Threat catalogue

| ID | Threat | Impact | Required controls | Verification |
|---|---|---|---|---|
| TH-01 | Stolen/reused credentials | Unauthorized account access | Secure provisioning, strong authentication, forced reset where appropriate, session revocation, no predictable initial passwords | Auth negative tests; account recovery review |
| TH-02 | Role escalation via client payload | Unauthorized verification/admin actions | Derive role server-side; default deny; never trust role in request | Direct API role-tampering tests |
| TH-03 | Cross-location IDOR | Customer/site data exposure | Effective-dated scope check on every read/write; Customer filter never bypasses location scope | Cross-scope API tests |
| TH-04 | Claim race / double ownership | Two technicians believe they own same Ticket | Atomic claim transaction; unique active-claim constraint; expected version | Concurrent claim tests |
| TH-05 | Stale offline command overwrites current state | Lost work or unauthorized state change | Expected version, idempotency, server revalidation, per-Ticket conflict preservation | Replay/stale version tests |
| TH-06 | Replay or idempotency-key reuse | Duplicate work or forged result | Payload-bound immutable command ID; same ID/different hash rejected | Duplicate/replay tests |
| TH-07 | Lost/stolen shared device | Offline customer/equipment data exposure | Account partitioning, encryption, lease expiry, revocation, minimal local data, safe logout | Physical Android lost-device simulation |
| TH-08 | Local key theft / weak recovery | Offline evidence decrypted by unauthorized person | Reviewed key derivation/unlock, secure device storage where supported, no plaintext key in app storage, recovery audit | Key lifecycle and forensic review |
| TH-09 | Public or guessable evidence URL | Customer photos exposed | Private object store, opaque keys, short-lived scoped authorization, server-side access checks | Anonymous and cross-user object access tests |
| TH-10 | Malicious/oversized upload | XSS, parser exploit, quota exhaustion | Media/size allowlist, content inspection, hash, safe download headers, quotas, isolated processing | Upload fuzz/oversize/malformed tests |
| TH-11 | XSS / malicious dependency | Session or local data theft | CSP, output encoding, dependency pinning/audit, no unsafe dynamic execution, minimal third-party scripts | Static/dependency review; browser security tests |
| TH-12 | Secret leakage in Git/build/logs | Account or storage compromise | Secret manager/environment binding, secret scanning, redacted logs, rotation runbook | Repository and artifact scans |
| TH-13 | Superuser misuse or compromised Superuser | Global data changes/deletion | Two-account accountability, reason-required privileged actions, append-only audit, recovery approval, no shared credentials | Privileged action audit tests |
| TH-14 | Audit tampering/deletion | Loss of accountability | Append-only design, restricted write path, external backup, integrity verification | Audit immutability/restore test |
| TH-15 | Backup corruption or ransomware | Irrecoverable data loss | Independent backup, encryption, checksum, restore tests, preserve pre-restore copy | Isolated restore drill |
| TH-16 | Quota exhaustion / free-tier outage | Lost evidence or inability to operate | Internal reserve, bounded reads/writes, deferred noncritical work, no paid fallback, local preservation | Quota simulation and degradation tests |
| TH-17 | Client clock/timezone manipulation | Wrong WITA deadlines or duplicate periods | Server timestamps; explicit Asia/Makassar period calculation | Time boundary and spoofed-clock tests |
| TH-18 | Report/export data leakage | Broad Customer data exposure | Same server scope as UI; export permission separate; audit each export | Cross-scope export tests |
| TH-19 | Malicious CSV/XLSX formula injection | Code execution/data exfiltration when opened | Escape formula-leading cell values; safe export generation | Export security tests |
| TH-20 | Insecure technical support session | Unaccountable access | No Technical Operator account; direct in-person Superuser supervision; supplemental audit | Change/session record review |

## 3. Security requirements

### Authentication and sessions
- Identity provider proves identity only; application owns roles and scope.
- Secure initial provisioning is unresolved; legacy predictable password policy is prohibited pending explicit security approval.
- Session revocation must take effect server-side.
- Do not place bearer tokens, passwords, private keys or permanent storage credentials in Git, frontend bundles, or logs.
- Device registration identifier is not hardware attestation.

### Authorization
- Default deny.
- Enforce active account, valid session, active device, role capability, Work Location scope, entity relationship, current state, expected version and online/offline policy for each protected command.
- Every Customer, Ticket, Batch, attachment, report and export read must be scoped server-side.
- Customer-only Report Ticket access must still verify the user's authorized Customer scope.

### Offline data
- Store only previously authorized, bounded work packets.
- Encrypt local evidence and sensitive metadata.
- Partition data by account on shared devices.
- Keep local data after sync failure or conflict.
- 24-hour authorization lease; define expiry and revocation behavior before build.
- Do not claim remote wipe of offline data unless it is technically demonstrated.

### Evidence storage
- Private object storage only.
- Opaque object keys generated by server.
- Short-lived upload authorization.
- Verify size, media type and SHA-256.
- Read-back/integrity verification before acknowledging.
- No client-selected arbitrary object path.
- No destructive cleanup before retention and archive checks.

### Audit and administration
- Record all privileged and consequential state changes with actor, time, entity, prior/new version, reason, command/correlation ID.
- Idempotent retry does not duplicate audit events.
- No silent Superuser force release, cancellation, identity change, or restore.
- Backup/restore events are audited.

## 4. Security decisions still open

- Identity provider selection and secure invite/reset workflow.
- Session duration, refresh and reauthentication policy.
- Device fingerprint/registration method and multi-device policy.
- Offline key derivation, key storage and recovery.
- Local data behavior after device revocation, account deactivation and logout.
- Attachment scanning approach and supported file policy.
- Audit/export/evidence retention periods.
- Independent backup destination, key custody and access model.
- Superuser approval requirements for recovery and sensitive exports.

## 5. Security release gates

No implementation or pilot until:
- threat model has owner review;
- permission matrix is final;
- no unresolved critical/high risk is accepted silently;
- authentication and recovery are tested;
- cross-location and role-bypass tests pass;
- offline encryption/account isolation is demonstrated on supported Android/browser devices;
- private attachment access and integrity checks pass;
- secret scanning and dependency review pass;
- backup restore and audit continuity are demonstrated;
- incident response and credential rotation runbooks exist.

**End of Security Threat Model v0.1**
