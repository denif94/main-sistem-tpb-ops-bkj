> **OWNER POLICY ADDENDUM — 2026-12-24.** All business-time rules use WITA (`Asia/Makassar`). Claimed QUEUED and IN_PROGRESS Tickets automatically become PENDING at 00:00 WITA; unclaimed QUEUED, already-PENDING, AWAITING_VERIFICATION, CLOSED, and CANCELLED remain unchanged. Batch status/membership remains under PIC/Supervisor control. Recurring Report generation is at 00:00 WITA; Daily covers every calendar day; schedules created/activated before period end may generate the current period immediately; missed periods are skipped without catch-up. Receipt response detail is 30 days; encrypted daily Google Drive backup and verified restore are required before compaction. Any 90-day receipt language below is superseded; 90-day evidence-storage scenarios are separate.

> **OWNER POLICY ADDENDUM — 2026-12-24.** All business-time rules use WITA (`Asia/Makassar`). Claimed QUEUED and IN_PROGRESS Tickets automatically become PENDING at 00:00 WITA; unclaimed QUEUED, already-PENDING, AWAITING_VERIFICATION, CLOSED, and CANCELLED remain unchanged. Batch status/membership remains under PIC/Supervisor control. Recurring Report generation is at 00:00 WITA; Daily covers every calendar day; schedules created/activated before period end may generate the current period immediately; missed periods are skipped without catch-up. Receipt response detail is 30 days; encrypted daily Google Drive backup and verified restore are required before compaction. Any 90-day receipt language below is superseded; 90-day evidence-storage scenarios are separate.

# PT TPB Daily Workload Replay

**Status:** Test harness added; CI has identified and corrected harness setup/assertion issues; a clean replay result is still pending.  
**Environment:** Local Workers D1-compatible runtime only. No hosted D1 load test.  
**Branch:** `fix/phase-1-timestamp-units`.

## Target workload

- 150 new/processed Tickets per day: upper initial envelope (100 operational + 50 Report Tickets as a mixed-volume proxy).
- 10 concurrent Technician actors, scheduled in 15 waves of 10; concurrency is not multiplied by Ticket growth.
- Separate Supervisor actor for Ticket verification.
- One Customer, 20 synthetic Work Locations, one Team.
- One synthetic Mobilization Batch per Ticket. This is a deliberately conservative Batch-overhead case, not a prediction of actual trip grouping.
- Two attachment metadata rows per Ticket (300 total); binary upload, R2 storage/transfer, and cleanup are excluded.
- One command receipt per seven modeled commands per Ticket (1,050 total).
- 15 idempotency receipt lookups plus 10 bounded queue reads and 10 same-customer recommendation reads.

## Measurement

The test accumulates per-statement D1-compatible `meta.rows_read`, `meta.rows_written`, SQL statement count, and duration across command batches and read queries. It then checks final invariants: 150 closed Tickets, zero active executions, zero active Batch memberships, 1,050 receipts, and 300 attachment metadata rows.

Internal daily limits:
- Rows Read <= 3,500,000.
- Rows Written <= 70,000.

## Important limitations

This replay is a bounded synthetic SQL/DDL model, not production Worker-handler load testing. The Report Ticket lifecycle is not implemented in the primary schema; Report volume is represented only as a generic Ticket proxy, not as a validated Report workflow. Work Packet/checklist/finding schema is not yet integrated into the primary DDL. Attachment records represent metadata only, not binary upload or R2 usage. It excludes actual IndexedDB-to-Worker sync transport, KKH, SK24J, P2H, other modules, real user traffic, and hosted D1 metering.

A PASS therefore means only that this specific local model meets its arithmetic row budget and final database invariants. Whole-system capacity remains HOLD until unknown module activity, production handler behavior, and hosted metering are separately validated.


## Measured local results — 24 Dec 2026

CI run: https://github.com/denif94/main-sistem-tpb-ops-bkj/actions/runs/51471595028

### Primary Ticket replay

| Metric | Result |
|---|---:|
| Rows Read | 8,510 |
| Rows Written | 16,110 |
| SQL statements | 4,865 |
| Tickets closed | 150 |
| Active executions remaining | 0 |
| Active Batch memberships remaining | 0 |
| Command receipts | 1,065 |
| Attachment metadata rows | 300 |

The replay includes 15 receipt replays and 15 stale-version conflict receipts. It uses one synthetic Batch per Ticket, which deliberately overstates Batch count relative to a trip that carries multiple Tickets.

### Separate Work Packet DDL experiment

The isolated Work Packet schema experiment replayed 150 Work Packets, 300 evidence links, and 300 attachment metadata rows in 15 waves of 10.

| Work Packet component | Rows Read | Rows Written | SQL statements |
|---|---:|---:|---:|
| Packet insert + evidence links + submit | 1,350 | 2,100 | 600 |
| Attachment metadata | 300 | 1,800 | 300 |

The primary Ticket replay already counts 300 attachment metadata rows: 300 Reads / 1,500 Writes. The Work Packet experiment's same 300 rows cost 300 Reads / 1,800 Writes. The experiment also measured the additional composite-index write cost on the Ticket and Execution prerequisite inserts:

| Insert type | Base DDL Rows Written | Work Packet DDL Rows Written | Increment |
|---|---:|---:|---:|
| Ticket insert × 150 | 750 | 900 | +150 |
| Execution insert × 150 | 600 | 750 | +150 |
| Attachment metadata × 300 | 1,500 | 1,800 | +300 |
| **Total incremental index maintenance** | | | **+600** |

To avoid double-counting Ticket, Execution, and attachment base writes already included in the primary replay, the combined subtotal adds the Work Packet packet/link/submit path (1,350 Reads / 2,100 Writes) plus only the measured index-maintenance delta (+600 Writes):

| Combined measured subtotal | Rows Read | Rows Written |
|---|---:|---:|
| Primary Ticket replay + Work Packet incremental path | **9,860** | **18,810** |
| Internal daily ceiling | 3,500,000 | 70,000 |
| Share of internal ceiling | 0.28% | 26.87% |

### R2 evidence-volume planning estimate

The primary replay assigns 250,000 bytes to each of 300 evidence records: **75,000,000 bytes (75 MB) of raw evidence per day**. If all evidence is retained:
- 30 days: approximately 2.25 GB.
- 90 days: approximately 6.75 GB.

This is a scenario calculation, not a measured R2 upload/storage test. Actual image compression, file-size distribution, retention, versioning, and other modules are not known.

### Test suite result

The latest full local CI run completed successfully:
- POC-01 suite: 43 tests passed.
- Primary DDL suite: 73 tests passed.
- Work Packet suite: 9 tests passed.
- Offline suite: 28 tests passed.
- Chromium offline browser checks: 10 passed.

Total: **153 automated tests + 10 browser checks passed**.

### Remaining measurement limitations

- Work Packet remains a separate DDL experiment, not integrated into the primary DDL; measured incremental index-maintenance cost is included in the subtotal above.
- Work Packet DDL remains a separate experiment and is not integrated into the primary DDL.
- Report Ticket-specific fields, verifier enforcement, recurring schedule persistence/generation, and Worker automation are not implemented in the schema. Missed periods are skipped; there is no catch-up.
- Attachment binary uploads, R2 transfer/storage/cleanup, actual Worker handlers, and IndexedDB-to-Worker transport are not measured.
- KKH, SK24J, P2H, and other module DAU/activity are not supplied as concrete transaction volumes and are excluded.
- Local D1-compatible metadata is not hosted D1 billing evidence.

**Gate:** the measured Ticket + Work Packet subset is below the internal Rows Read/Written ceilings. Whole-system capacity remains **HOLD**, because the listed omissions and extra index costs are not yet included.


## Re-run after MVP competency removal and WITA scheduler implementation

GitHub Actions run #414 (`51486334323`) passed the local suites after removal of the competency tables/index and associated eligibility benchmark. Updated local D1-compatible measurements:

- Primary Ticket replay: 150 Tickets, 10 concurrent actors, 15 waves, 4,865 SQL statements, 8,510 Rows Read / 15,810 Rows Written; 150 closed, zero active executions, zero active Batch memberships, 1,065 command receipts.
- Work Packet isolated experiment: 150 packets, 300 evidence links, 300 attachment metadata rows. Packet/link/submit: 1,350 Reads / 2,100 Writes. Attachment metadata experiment: 300 Reads / 1,500 Writes.
- Incremental Work Packet index write delta: +150 Ticket insert, +150 Execution insert, +300 attachment metadata = +600 Writes.
- Combined measured subset (without double-counting attachment metadata): 9,860 Rows Read / 18,510 Rows Written. Against internal ceilings 3.5M Reads / 70K Writes, this is 0.28% Reads / 26.44% Writes.

This is still a measured subset, not a whole-system forecast or hosted D1 billing proof. It excludes actual Worker handlers, Report schedule generation, Google Drive backup, binary R2 transfer, browser-to-Worker transport, Firebase production auth, KKH/SK24J/P2H activity, and other unmeasured paths. Production capacity remains NOT PROVEN.


## Re-run after MVP competency removal and WITA scheduler implementation

GitHub Actions run #414 (`51486334323`) passed the local suites after removal of competency tables/index and the associated eligibility benchmark. Updated local D1-compatible measurements:

- Primary Ticket replay: 150 Tickets, 10 concurrent actors, 15 waves, 4,865 SQL statements, 8,510 Rows Read / 15,810 Rows Written; 150 closed, zero active executions, zero active Batch memberships, 1,065 command receipts.
- Work Packet isolated experiment: 150 packets, 300 evidence links, 300 attachment metadata rows. Packet/link/submit: 1,350 Reads / 2,100 Writes. Attachment metadata experiment: 300 Reads / 1,500 Writes.
- Incremental Work Packet index write delta: +150 Ticket insert, +150 Execution insert, +300 attachment metadata = +600 Writes.
- Combined measured subset without double-counting attachment metadata: 9,860 Rows Read / 18,510 Rows Written. Against internal ceilings 3.5M Reads / 70K Writes, this is 0.28% Reads / 26.44% Writes.

This remains a measured subset, not a whole-system forecast or hosted D1 billing proof. It excludes actual Worker handlers, Report schedule generation, Google Drive backup, binary R2 transfer, browser-to-Worker transport, Firebase production auth, KKH/SK24J/P2H activity, and other unmeasured paths. Production capacity remains NOT PROVEN.


## Latest CI verification — 2026-12-24

GitHub Actions run #423 (`51489115253`) passed after adding the 30-day receipt compaction gate. The run includes 7 default POC test files, 13 DDL test files (including WITA, auto-PENDING, online reference allocation, recurring Report schedule creation/update/generation, and receipt-retention guard), 1 Work Packet suite, 4 offline suites, and Chromium browser validation. Receipt compaction test confirms that no compaction occurs without a recent restore-verified Google Drive backup and that permanent idempotency fields remain after compaction. This validates the gate logic only; no actual Google Drive upload/restore occurred, and no compaction is enabled.
