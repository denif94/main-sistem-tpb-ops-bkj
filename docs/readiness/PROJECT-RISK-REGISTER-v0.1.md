# Project Risk Register v0.1 — PT TPB OMS

| Field | Value |
|---|---|
| Document ID | PTTPB-RISK-001 |
| Version | 0.1 |
| Status | Initial risk register; review required |
| Parent | Pre-Implementation Readiness Pack |

Risk ratings are qualitative planning assessments, not measured probabilities. Owner acceptance is required for residual High/Critical risks.

| ID | Risk | Impact | Likelihood | Severity | Mitigation / required evidence | Status |
|---|---|---|---|---|---|---|
| R-001 | Rp0 provider free-tier limits or terms change | Service interruption or unexpected cost | Medium | Critical | Verify current provider terms before selection/release; 30% reserve; safe degradation; no billing fallback | Open |
| R-002 | Candidate Firebase Spark project/DAU policy may not support sustained use | Authentication shutdown or forced migration | Medium | High | Verify current eligibility/limits; compare free identity alternatives; keep identity provider abstracted | Open |
| R-003 | D1 transaction semantics fail under concurrent claims/verification | Duplicate ownership or inconsistent Ticket state | Medium | Critical | Atomicity POC and concurrency tests; database constraints; expected-version checks | POC required |
| R-004 | Whole-system D1 row reads/writes exceed free-tier reserve | API unavailable or throttled | Medium | Critical | Whole-system daily simulation including all modules, audit, receipts, sync, files and reports | Not proven |
| R-005 | Offline local data is exposed on lost/shared Android device | Customer/equipment information disclosure | Medium | Critical | Encryption/key lifecycle, account partitioning, 24h lease, revocation policy, physical device tests | Not proven |
| R-006 | Offline key recovery is weak or unavailable | Data inaccessible or accessible to wrong person | Medium | High | Threat-model key lifecycle; controlled Superuser recovery; test lost-device cases | Open |
| R-007 | R2 object and D1 metadata become inconsistent | Missing or corrupt evidence | Medium | High | Idempotent upload, SHA-256 verification, read-back, orphan reconciliation, local retention until ACK | POC required |
| R-008 | Attachment size/type/retention limits remain undefined | Storage quota pressure or unreadable evidence | High | High | Owner decision on limits; image legibility tests; retention and archive design | Open |
| R-009 | Company archive capacity/backup destination is unverified | No viable long-term archive or restore | Medium | Critical | Inventory actual storage, capacity and encryption; independent backup; restore drill | Not proven |
| R-010 | Legacy documents contain Group/Group Claim/Competency assumptions | Wrong data model or workflow implemented | High | Critical | Authority hierarchy, superseded register, current PRD/architecture/state machine, final consistency audit | In progress |
| R-011 | Existing POC queue ordering may differ from accepted UI v2 order | Inconsistent queue ordering and user disputes | Medium | Medium | Align service/tests to REVISION first, then oldest, then Ticket ID | Review pending |
| R-012 | Work-stage names and evidence checklist are not finalized | Frontend/API/data model rework; missing field evidence | High | High | Approve stage catalogue and per-type evidence matrix before API/UI freeze | Open |
| R-013 | Cancellation roles and Manager permissions remain unclear | Unauthorized or blocked operations | Medium | High | Final Permission Matrix approval; negative API tests | Open |
| R-014 | Predictable legacy initial password rule is reused | Account takeover and NIK-related privacy risk | Medium | Critical | Prohibit legacy default; approve secure invitation/temporary credential design | Open |
| R-015 | User/location roster not confirmed | Users see wrong work locations or cannot operate | Medium | High | Approved initial account and effective-dated scope setup; UAT per role | Setup pending |
| R-016 | Source data inventory is unknown | Incorrect or incomplete initial Master Data | Medium | High | Source register, profiling, mapping, dry run and reconciliation | Open |
| R-017 | Physical Android browser storage differs from desktop tests | Offline evidence loss or broken camera/upload | Medium | High | Supported-device matrix and physical Android validation | Not tested |
| R-018 | WITA midnight scheduler has boundary/idempotency defect | Wrong Pending state or duplicate history | Medium | High | Exact boundary tests, synthetic scheduler replay, server-side time | POC required |
| R-019 | Report templates/week-period convention are undefined | Wrong report periods and duplicate/missing reports | High | Medium | Owner-approved templates and week definition; period contract tests | Open |
| R-020 | Scope grows before MVP stabilization | Cost, complexity and delivery delay | Medium | High | Keep Phase 1 scope; exclude KKH/SK24J/P2H/medical/inspection modules | Controlled |
| R-021 | POC code is mistaken for production-ready core | Incomplete security, UX and business behavior shipped | High | Critical | Freeze core implementation; treat POC as isolated evidence only; build authorization gate | Controlled |
| R-022 | Backup exists but cannot be restored | Permanent data loss | Medium | Critical | Isolated restore, checksums, measured RPO/RTO, preserve pre-restore copy | Not proven |
| R-023 | Ticket claim and Batch membership are incorrectly coupled | Work blocked or wrong owner | Medium | High | Separate entities/commands; invariant and race tests | Design drafted |
| R-024 | Daily Pending automatically closes/detaches Batch by mistake | Lost trip accountability or premature release | Medium | High | Separate state machines; scheduler tests confirm Batch remains open/membership retained | Design drafted |

## 2. Risk escalation rules

- Critical or High risks block build authorization unless the owner explicitly accepts a documented residual risk and a compensating control exists.
- Any unexpected paid billing or paid fallback is an immediate stop.
- Any data-loss or cross-customer exposure defect is a release blocker.
- A failed POC is not resolved by weakening an owner-approved business rule.

## 3. Review cadence

Review this register:
- at every readiness gate;
- when an owner decision changes;
- after each POC failure or security review;
- before staging and production approval;
- after any incident or restore drill.

**End of Project Risk Register v0.1**
