# Historical Test Documentation — Scope and Limitations

This branch is not the current test authority. Use `main:docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md` for verified current CI runs.

## Verified runs retained as reference
- Documentation run #124: final repository document validator and Redocly OpenAPI 3.1 lint passed on main commit `7be6be42fc95588fea4f4943e466236a37c3de97`. https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51545779771
- Documentation run #121: documentation link/invariant validator and Redocly OpenAPI 3.1 lint passed on main commit `fcc1427b4d377e8682bd88aa416f8e5a3401c37b`. https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51545437720
- POC run #483: all DDL/Worker, Work Packet, IndexedDB/offline and Chromium offline workflow jobs passed on main commit `160d375c087632ebae064a88ff7c738c8caa2d26`. https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51544983085
- POC run #482: 105/105 passed on commit `05bfae6651f8e3f833c1de4cfd11033a52144af1`. Scope: DDL/Worker 62/62; Work Packet 6/6; IndexedDB/offline outbox 27/27; Chromium offline browser smoke 10/10.
- Documentation run #70: documentation validator and Redocly minimal OpenAPI lint passed on commit `b8a64b78a27a34fa879b8892e4b867f60608a09b`.

## Explicit limitations
The above do not establish hosted Cloudflare D1/R2/Workers behavior, production quota capacity, sustainable multi-year Rp0 evidence storage, physical Android camera/device-key behavior, Firebase production configuration, Google Drive encrypted backup/restore, production security, end-to-end API semantics, UAT or migration correctness.

## Archive rule
A green historical test is not a production readiness certificate. A failed, partial, excluded or superseded test must remain labelled accordingly. Current technical verdict is HOLD until the gates in the main branch AI handoff and final audit are passed and the owner explicitly authorizes implementation.
