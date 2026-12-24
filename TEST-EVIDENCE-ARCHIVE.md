# Historical Test Evidence — Scope and Limitations

Current test authority: `main:docs/testing/TEST-EVIDENCE-REGISTER-v1.0.md`.

- POC run #482: 105/105 passed on `05bfae6651f8e3f833c1de4cfd11033a52144af1`; DDL/Worker 62/62, Work Packet 6/6, IndexedDB/offline outbox 27/27, Chromium offline smoke 10/10. Historical Group-centric POC-01 A–E stress suite excluded. https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51541906440
- POC run #483: all configured workflow test jobs/steps passed on `160d375c087632ebae064a88ff7c738c8caa2d26`; do not attach 105/105 count to this run. https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51544983085
- Docs run #121: validator and Redocly OpenAPI lint passed on `fcc1427b4d377e8682bd88aa416f8e5a3401c37b`. https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51545437720
- Docs run #124: validator and Redocly OpenAPI lint passed on `7be6be42fc95588fea4f4943e466236a37c3de97`. https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51545779771
- Docs run #125: validator and Redocly OpenAPI 3.1 lint passed on `2c61830d1121a5ed6ffa0299c0fd91af05f657e4`; root AI guide was updated after the workflow's path-filtered validation. https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51545920966

These runs do not prove hosted production readiness, sustainable Rp0 storage, multi-year retention, physical Android behavior, Firebase production configuration, encrypted Google Drive backup/restore, production security, UAT, or migration correctness.
