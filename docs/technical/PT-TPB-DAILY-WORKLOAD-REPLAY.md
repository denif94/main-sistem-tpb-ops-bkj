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
