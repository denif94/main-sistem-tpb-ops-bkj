# Trial-and-Error Register

| Historical pitfall | Why it misleads | Required handling now |
|---|---|---|
| Group-centric / Work Packet POC | Earlier prototypes modelled grouped execution differently from the later Ticket-centric product. | Treat Group-centric schemas, routes and stress tests as superseded. Current Ticket model and optional Mobilization Batch on main govern. |
| Mixed Ticket stages and transport | Early workflow drafts mixed pickup/mobilization with field-work stages. | Do not revive old 8-stage lists. Current six Ticket stages and two Batch physical activities on main govern. |
| Old API and DDL drafts | Required fields, status transitions, and transaction semantics evolved. | Never implement from archived contracts. Use current main API/schema. |
| Vehicle Master assumptions | Some drafts assumed validated vehicle master records. | Current design has no Vehicle Master; operational Ticket Vehicle ID is free text. Report Ticket is Customer-only. |
| Old Report Ticket discovery | Early report drafts differ from final association and required metadata. | Use final Report Ticket specification on main; do not require Vehicle ID or Work Location for Report Ticket. |
| Claim / Start / Batch coupling | Old models may treat group claim, starting work, and trip membership as one operation. | Keep claim, Start Work, and optional Batch membership separate. |
| Automatic claim expiry | Older proposals may introduce timeout-based claim release. | Do not add automatic claim expiry. Follow current WITA auto-Pending rules on main. |
| Offline sync state | Local progress can be mistaken for server acceptance. | Preserve local payload until server ACK; distinguish READY_TO_SYNC from accepted; follow idempotency/version conflict rules. |
| Old photo/stage evidence rules | Early fixtures may be looser or imply automated photo scoring. | Current evidence requirements and file limits on main govern; no inferred photo scoring. |
| Firebase/device-auth POC | Prototype token validation can look like production identity. | Firebase remains unapproved/unconfigured unless main explicitly changes status. |
| Local tests vs hosted D1 | Local emulation does not prove deployed behavior, concurrency, quota or security. | Record exact environment and run hosted tests; do not claim hosted readiness from local CI. |
| Free-tier storage assumptions | Daily image volume compounds and exceeds small free storage ceilings. | Rp0 long-term evidence storage remains HOLD until actual capacity and restore are proven. Never silently enable billing or reduce retention. |
| Backup plan vs restore proof | A plan or mocked upload is not recoverability evidence. | No compaction/deletion before real backup upload and isolated restore verification. |
| CSV templates vs migration | Empty templates do not prove source data mapping. | Require actual source inventory, dry run, reconciliation and sign-off. |
| Test scope changes | Excluded suites can be mistakenly described as passing. | State exact run, commit, jobs and exclusions. POC #482 105/105 excluded historical Group-centric POC-01 A–E stress suite. |
| Docs CI vs production readiness | Markdown/OpenAPI lint only validates documentation scope. | Keep docs validation separate from hosted, device, security, backup, storage, UAT and migration gates. |

## Rule for reviving an old idea
Record the original problem, evidence and limitations, why current design is insufficient, proposed change, impact analysis, owner approval, and fresh tests. Without all seven, do not revive it.
