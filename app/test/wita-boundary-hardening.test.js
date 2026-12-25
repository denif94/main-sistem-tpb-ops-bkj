import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.js";
import {
  runStaleClaimCleanup,
  runWitaBoundaryPending
} from "../src/jobs/wita-boundary.js";
import {
  evaluateWitaBoundaryTime,
  getWitaBusinessDate,
  isWitaMidnightBoundary,
  WITA_BOUNDARY_GRACE_MS,
  witaDayStartUtcMs
} from "../src/lib/wita.js";
import {
  DEV_ENV,
  USERS,
  apiRequest,
  claim,
  createCustomerWithLocation,
  createOperationalTicket,
  getTicket,
  start
} from "./ticket-helpers.js";

function witaBoundaryMs(year, month, day) {
  // 00:00 WITA on the given WITA calendar date = 16:00 UTC on the previous UTC day.
  return witaDayStartUtcMs(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
}

async function seedTicketRows(db, { prefix, count, customerId, locationId, statuses, baseCreatedAt }) {
  const ids = [];
  const statements = [];
  for (let i = 0; i < count; i += 1) {
    const suffix = String(i).padStart(4, "0");
    const ticketId = `${prefix}-tkt-${suffix}`;
    const status = typeof statuses === "function" ? statuses(i) : statuses ?? (i % 3 === 0 ? "IN_PROGRESS" : "QUEUED");
    const createdAt = baseCreatedAt + i;
    ids.push(ticketId);
    statements.push(
      db
        .prepare(
          `INSERT INTO tickets (
             ticket_id, ticket_ref, ticket_kind, ticket_type, customer_id, work_location_id, vehicle_id,
             priority, summary, status, created_by, verifier_user_id, version, created_at, updated_at
           ) VALUES (?, ?, 'OPERATIONAL', 'INSTALLATION', ?, ?, 'SYN-VEH-BULK', 'NORMAL', ?, ?, 'seed-tech', 'seed-verifier', 1, ?, ?)`
        )
        .bind(ticketId, `TPB-TKT-${prefix}-${suffix}`, customerId, locationId, `Synthetic ${prefix} ${suffix}`, status, createdAt, createdAt)
    );
    statements.push(
      db
        .prepare(
          `INSERT INTO ticket_claims (
             claim_id, ticket_id, claim_mode, requested_by, assigned_to, assigned_by,
             state, created_at, ended_at, end_reason_code, version
           ) VALUES (?, ?, 'SELF_CLAIM', 'seed-tech', 'seed-tech', NULL, 'ACTIVE', ?, NULL, NULL, 1)`
        )
        .bind(`${prefix}-claim-${suffix}`, ticketId, createdAt)
    );
    if (status === "IN_PROGRESS") {
      statements.push(
        db
          .prepare(
            `INSERT INTO ticket_executions (
               execution_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version
             ) VALUES (?, ?, 'seed-tech', 'seed-tech', ?, NULL, NULL, 1)`
          )
          .bind(`${prefix}-exec-${suffix}`, ticketId, createdAt)
      );
    }
  }
  for (let i = 0; i < statements.length; i += 50) {
    await db.batch(statements.slice(i, i + 50));
  }
  return ids;
}

async function seedSpecialTicket(db, { ticketId, ticketRef, customerId, locationId, status, createdAt, withClaim = false }) {
  const extra = {
    PENDING: { pendingReason: "RAINING" },
    REVISION: { revisionReason: "WRONG_SETTING" },
    CLOSED: { closedAt: createdAt + 100 },
    CANCELLED: { cancelledAt: createdAt + 100 },
    AWAITING_VERIFICATION: { submittedAt: createdAt + 50 }
  }[status] ?? {};
  await db
    .prepare(
      `INSERT INTO tickets (
         ticket_id, ticket_ref, ticket_kind, ticket_type, customer_id, work_location_id, vehicle_id,
         priority, summary, status, created_by, verifier_user_id,
         pending_reason_code, revision_reason_code,
         submitted_at, submitted_by, verified_at, verified_by,
         closed_at, closed_by, cancelled_at, cancelled_by, cancellation_reason,
         version, created_at, updated_at
       ) VALUES (?, ?, 'OPERATIONAL', 'INSTALLATION', ?, ?, 'SYN-VEH-SPECIAL', 'NORMAL', 'Synthetic special state',
         ?, 'seed-tech', 'seed-verifier',
         ?, ?,
         ?, ?, ?, ?,
         ?, ?, ?, ?, ?,
         1, ?, ?)`
    )
    .bind(
      ticketId,
      ticketRef,
      customerId,
      locationId,
      status,
      extra.pendingReason ?? null,
      extra.revisionReason ?? null,
      extra.submittedAt ?? null,
      extra.submittedAt ? "seed-tech" : null,
      extra.closedAt ?? null,
      extra.closedAt ? "seed-verifier" : null,
      extra.closedAt ?? null,
      extra.closedAt ? "seed-verifier" : null,
      extra.cancelledAt ?? null,
      extra.cancelledAt ? "seed-admin" : null,
      extra.cancelledAt ? "Synthetic cancellation" : null,
      createdAt,
      extra.closedAt ?? extra.submittedAt ?? createdAt
    )
    .run();
  if (withClaim) {
    await db
      .prepare(
        `INSERT INTO ticket_claims (
           claim_id, ticket_id, claim_mode, requested_by, assigned_to, assigned_by,
           state, created_at, ended_at, end_reason_code, version
         ) VALUES (?, ?, 'SELF_CLAIM', 'seed-tech', 'seed-tech', NULL, 'ACTIVE', ?, NULL, NULL, 1)`
      )
      .bind(`${ticketId}-claim`, ticketId, createdAt)
      .run();
  }
}

describe("Task 09 WITA Midnight Scheduler Hardening", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("handles day, month, leap-day, year and UTC-to-WITA conversions correctly", () => {
    // Exact 00:00 WITA boundaries.
    const day = evaluateWitaBoundaryTime(Date.UTC(2026, 11, 24, 16, 0, 0));
    expect(day.ok).toBe(true);
    expect(day.businessDate).toBe("2026-12-25");
    expect(day.boundaryUtcMs).toBe(Date.UTC(2026, 11, 24, 16, 0, 0));
    expect(day.offsetMs).toBe(0);

    // Year boundary: 2026-12-31 16:00 UTC = 2027-01-01 00:00 WITA.
    const year = evaluateWitaBoundaryTime(Date.UTC(2026, 11, 31, 16, 0, 0));
    expect(year.ok).toBe(true);
    expect(year.businessDate).toBe("2027-01-01");

    // Month boundary: 2026-01-31 16:00 UTC = 2026-02-01 00:00 WITA.
    const month = evaluateWitaBoundaryTime(Date.UTC(2026, 0, 31, 16, 0, 0));
    expect(month.ok).toBe(true);
    expect(month.businessDate).toBe("2026-02-01");

    // Leap day boundary: 2028-02-28 16:00 UTC = 2028-02-29 00:00 WITA.
    const leap = evaluateWitaBoundaryTime(Date.UTC(2028, 1, 28, 16, 0, 0));
    expect(leap.ok).toBe(true);
    expect(leap.businessDate).toBe("2028-02-29");

    // Before boundary: 23:59:59 WITA is still the previous WITA date and is rejected.
    const before = evaluateWitaBoundaryTime(Date.UTC(2026, 11, 24, 15, 59, 59));
    expect(before.ok).toBe(false);
    expect(before.businessDate).toBe("2026-12-24");
    expect(before.reason).toBe("NOT_BOUNDARY_WINDOW");

    // Daytime: 10:00 WITA is rejected.
    const daytime = evaluateWitaBoundaryTime(Date.UTC(2026, 11, 25, 2, 0, 0));
    expect(daytime.ok).toBe(false);
    expect(daytime.reason).toBe("NOT_BOUNDARY_WINDOW");

    // Delivery grace window: 00:04:59 WITA accepted, 00:06:00 WITA rejected.
    expect(isWitaMidnightBoundary(witaBoundaryMs(2026, 12, 25) + WITA_BOUNDARY_GRACE_MS - 1000)).toBe(true);
    expect(isWitaMidnightBoundary(witaBoundaryMs(2026, 12, 25) + WITA_BOUNDARY_GRACE_MS + 1000)).toBe(false);
    expect(getWitaBusinessDate(Date.UTC(2026, 11, 24, 16, 0, 0))).toBe("2026-12-25");
    expect(getWitaBusinessDate(Date.UTC(2026, 11, 24, 15, 59, 59))).toBe("2026-12-24");
  });

  it("transitions claimed and started Tickets at the exact 00:00 WITA boundary and records diagnostics", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const inProgress = await createOperationalTicket(USERS.tech1);
    await claim(inProgress.ticketId, USERS.tech1);
    await start(inProgress.ticketId, USERS.tech1);
    const queuedClaimed = await createOperationalTicket(USERS.tech1);
    await claim(queuedClaimed.ticketId, USERS.tech1);

    const boundaryNow = witaBoundaryMs(2027, 1, 5);
    const summary = await runWitaBoundaryPending(env.DB, { now: boundaryNow });

    expect(summary.status).toBe("COMPLETED");
    expect(summary.completed).toBe(true);
    expect(summary.skipped).toBe(false);
    expect(summary.businessDate).toBe("2027-01-05");
    expect(summary.executionTimestamp).toBe(boundaryNow);
    expect(summary.executionId).toMatch(/^wita-/);
    expect(summary.processedCount).toBe(2);
    expect(summary.skippedCount).toBe(0);
    expect(summary.remainingCount).toBe(0);
    expect(summary.error).toBeNull();
    expect(summary.processedTicketIds).toEqual(expect.arrayContaining([inProgress.ticketId, queuedClaimed.ticketId]));

    const d1 = await getTicket(inProgress.ticketId);
    expect(d1.status).toBe("PENDING");
    expect(d1.pendingReasonCode).toBe("AUTO_PENDING_DAY_BOUNDARY");
    expect(d1.activeClaim).toBeNull();
    expect(d1.activeExecution).toBeNull();
    expect(d1.claims[0].state).toBe("RELEASED");
    expect(d1.executions[0].endReasonCode).toBe("AUTO_PENDING_DAY_BOUNDARY");
    const d2 = await getTicket(queuedClaimed.ticketId);
    expect(d2.status).toBe("PENDING");
    expect(d2.activeClaim).toBeNull();

    const runRow = await env.DB.prepare(
      `SELECT * FROM scheduler_runs WHERE job_name = 'WITA_DAY_BOUNDARY_PENDING' AND business_date = '2027-01-05'`
    ).first();
    expect(runRow.completed_at).toBe(boundaryNow);
    const stored = JSON.parse(runRow.summary_json);
    expect(stored.status).toBe("COMPLETED");
    expect(stored.processedCount).toBe(2);
    expect(stored.remainingCount).toBe(0);

    const logLines = logSpy.mock.calls.map((args) => JSON.parse(String(args[0])));
    const completedLog = logLines.find((line) => line.event === "wita_boundary_run_completed");
    expect(completedLog.executionId).toBe(summary.executionId);
    expect(completedLog.businessDate).toBe("2027-01-05");
    expect(completedLog.executionTimestamp).toBe(boundaryNow);
    expect(completedLog.processedCount).toBe(2);
    expect(completedLog.skippedCount).toBe(0);
    expect(completedLog.remainingCount).toBe(0);
    expect(completedLog.status).toBe("COMPLETED");
  });

  it("rejects daytime, pre-boundary and missing-timestamp invocations without transitioning Tickets", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const created = await createOperationalTicket(USERS.tech1);
    await claim(created.ticketId, USERS.tech1);
    await start(created.ticketId, USERS.tech1);
    const before = await getTicket(created.ticketId);

    // 10:00 WITA on 2027-01-07 = 02:00 UTC.
    const daytimeNow = Date.UTC(2027, 0, 7, 2, 0, 0);
    const daytime = await runWitaBoundaryPending(env.DB, { now: daytimeNow });
    expect(daytime.skipped).toBe(true);
    expect(daytime.status).toBe("SKIPPED_TIME_GUARD");
    expect(daytime.reason).toBe("TIME_GUARD_REJECTED");
    expect(daytime.processedCount).toBe(0);
    expect(daytime.remainingCount).toBeNull();
    expect(daytime.completed).toBe(false);

    const afterDaytime = await getTicket(created.ticketId);
    expect(afterDaytime.status).toBe("IN_PROGRESS");
    expect(afterDaytime.version).toBe(before.version);
    expect(afterDaytime.activeClaim).toBeTruthy();
    expect(afterDaytime.activeExecution).toBeTruthy();
    expect(afterDaytime.events.some((e) => e.eventType === "AUTO_PENDING_DAY_BOUNDARY")).toBe(false);

    // No scheduler run row was created for the rejected daytime invocation.
    const rejectedRows = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM scheduler_runs WHERE business_date = '2027-01-07'`
    ).first();
    expect(Number(rejectedRows.total)).toBe(0);

    // Direct scheduled() invocation with daytime timestamp is also rejected.
    const scheduledDaytime = await worker.scheduled({ scheduledTime: daytimeNow }, DEV_ENV());
    expect(scheduledDaytime.status).toBe("SKIPPED_TIME_GUARD");
    expect((await getTicket(created.ticketId)).status).toBe("IN_PROGRESS");

    // Missing or invalid scheduledTime must not fall back to the wall clock.
    const missing = await worker.scheduled({}, DEV_ENV());
    expect(missing.skipped).toBe(true);
    expect(missing.status).toBe("SKIPPED_INVALID_TIMESTAMP");
    expect(missing.reason).toBe("INVALID_SCHEDULED_TIME");
    const invalid = await worker.scheduled({ scheduledTime: "not-a-timestamp" }, DEV_ENV());
    expect(invalid.status).toBe("SKIPPED_INVALID_TIMESTAMP");
    expect((await getTicket(created.ticketId)).status).toBe("IN_PROGRESS");

    // Before-boundary invocation (23:59:59 WITA previous day) is rejected.
    const preBoundary = await runWitaBoundaryPending(env.DB, {
      now: Date.UTC(2027, 0, 6, 15, 59, 59)
    });
    expect(preBoundary.status).toBe("SKIPPED_TIME_GUARD");
    expect(preBoundary.guardReason).toBe("NOT_BOUNDARY_WINDOW");
    expect((await getTicket(created.ticketId)).status).toBe("IN_PROGRESS");

    const skipLogs = warnSpy.mock.calls.map((args) => JSON.parse(String(args[0])));
    expect(skipLogs.some((line) => line.event === "wita_boundary_run_skipped" && line.status === "SKIPPED_TIME_GUARD")).toBe(true);

    // The Ticket is still eligible and transitions at the real next boundary.
    const boundaryNow = witaBoundaryMs(2027, 1, 8);
    const realRun = await runWitaBoundaryPending(env.DB, { now: boundaryNow });
    expect(realRun.processedTicketIds).toContain(created.ticketId);
    const transitioned = await getTicket(created.ticketId);
    expect(transitioned.status).toBe("PENDING");
    expect(transitioned.pendingReasonCode).toBe("AUTO_PENDING_DAY_BOUNDARY");
  });

  it("is idempotent for duplicate invocations on the same WITA business date", async () => {
    const created = await createOperationalTicket(USERS.tech1);
    await claim(created.ticketId, USERS.tech1);
    await start(created.ticketId, USERS.tech1);
    const boundaryNow = witaBoundaryMs(2027, 2, 1);

    const first = await runWitaBoundaryPending(env.DB, { now: boundaryNow });
    expect(first.status).toBe("COMPLETED");
    const afterFirst = await getTicket(created.ticketId);
    expect(afterFirst.status).toBe("PENDING");
    expect(afterFirst.events.filter((e) => e.eventType === "AUTO_PENDING_DAY_BOUNDARY").length).toBe(1);

    const second = await runWitaBoundaryPending(env.DB, { now: boundaryNow });
    expect(second.skipped).toBe(true);
    expect(second.alreadyCompleted).toBe(true);
    expect(second.status).toBe("ALREADY_COMPLETED");
    expect(second.processedTicketIds).toEqual([]);
    expect(second.processedCount).toBe(first.processedCount);

    const third = await runWitaBoundaryPending(env.DB, { now: boundaryNow + 30000 });
    expect(third.skipped).toBe(true);
    expect(third.alreadyCompleted).toBe(true);

    const afterThird = await getTicket(created.ticketId);
    expect(afterThird.version).toBe(afterFirst.version);
    expect(afterThird.events.filter((e) => e.eventType === "AUTO_PENDING_DAY_BOUNDARY").length).toBe(1);

    const audits = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM audit_events WHERE entity_id = ? AND action_code = 'TICKET_AUTO_PENDING_DAY_BOUNDARY'`
    )
      .bind(created.ticketId)
      .first();
    expect(Number(audits.total)).toBe(1);
    const receipts = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM command_receipts WHERE command_id = ?`
    )
      .bind(`sys-wita-2027-02-01-pending-${created.ticketId}`)
      .first();
    expect(Number(receipts.total)).toBe(1);
  });

  it("processes more than 500 eligible Tickets in bounded chunks and marks completion only after all are processed", async () => {
    const { customer, location } = await createCustomerWithLocation("WITA505");
    const prefix = `wita505-${Date.now().toString(36)}`;
    const count = 505;
    const ids = await seedTicketRows(env.DB, {
      prefix,
      count,
      customerId: customer.customerId,
      locationId: location.workLocationId,
      statuses: (i) => (i % 3 === 0 ? "IN_PROGRESS" : "QUEUED"),
      baseCreatedAt: witaBoundaryMs(2027, 3, 1) - 3600000
    });
    expect(ids.length).toBe(count);

    const boundaryNow = witaBoundaryMs(2027, 3, 1);
    const summary = await runWitaBoundaryPending(env.DB, { now: boundaryNow });

    expect(summary.status).toBe("COMPLETED");
    expect(summary.completed).toBe(true);
    expect(summary.processedCount).toBe(count);
    expect(summary.processedTicketIds.length).toBe(count);
    expect(summary.remainingCount).toBe(0);
    expect(summary.chunkCount).toBeGreaterThanOrEqual(6);

    const pending = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM tickets WHERE ticket_id LIKE ? AND status = 'PENDING' AND pending_reason_code = 'AUTO_PENDING_DAY_BOUNDARY'`
    )
      .bind(`${prefix}-tkt-%`)
      .first();
    expect(Number(pending.total)).toBe(count);

    const activeClaims = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM ticket_claims WHERE ticket_id LIKE ? AND state = 'ACTIVE'`
    )
      .bind(`${prefix}-tkt-%`)
      .first();
    expect(Number(activeClaims.total)).toBe(0);

    const activeExecutions = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM ticket_executions WHERE ticket_id LIKE ? AND ended_at IS NULL`
    )
      .bind(`${prefix}-tkt-%`)
      .first();
    expect(Number(activeExecutions.total)).toBe(0);

    const events = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM ticket_events WHERE ticket_id LIKE ? AND event_type = 'AUTO_PENDING_DAY_BOUNDARY'`
    )
      .bind(`${prefix}-tkt-%`)
      .first();
    expect(Number(events.total)).toBe(count);

    const receipts = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM command_receipts WHERE entity_id LIKE ? AND command_type = 'SYSTEM_AUTO_PENDING_DAY_BOUNDARY'`
    )
      .bind(`${prefix}-tkt-%`)
      .first();
    expect(Number(receipts.total)).toBe(count);

    const runRow = await env.DB.prepare(
      `SELECT completed_at, summary_json FROM scheduler_runs WHERE job_name = 'WITA_DAY_BOUNDARY_PENDING' AND business_date = '2027-03-01'`
    ).first();
    expect(runRow.completed_at).toBe(boundaryNow);
    const stored = JSON.parse(runRow.summary_json);
    expect(stored.processedCount).toBe(count);
    expect(stored.remainingCount).toBe(0);
    expect(stored.chunkCount).toBeGreaterThanOrEqual(6);
  });

  it("continues safely after a middle-chunk failure, records recoverable state, and creates no duplicate events on retry", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { customer, location } = await createCustomerWithLocation("WITARETRY");
    const prefix = `witaretry-${Date.now().toString(36)}`;
    const count = 5;
    const ids = await seedTicketRows(env.DB, {
      prefix,
      count,
      customerId: customer.customerId,
      locationId: location.workLocationId,
      statuses: () => "QUEUED",
      baseCreatedAt: witaBoundaryMs(2027, 4, 1) - 3600000
    });
    const failingTicketId = ids[2];
    const triggerName = `trg_${prefix}_fail_mid`;
    await env.DB.prepare(
      `CREATE TRIGGER "${triggerName}"
       BEFORE UPDATE ON tickets
       WHEN OLD.ticket_id = '${failingTicketId}'
       BEGIN
         SELECT RAISE(ABORT, 'SYNTHETIC_MID_CHUNK_FAILURE');
       END`
    ).run();

    const boundaryNow = witaBoundaryMs(2027, 4, 1);
    await expect(runWitaBoundaryPending(env.DB, { now: boundaryNow, chunkSize: 2 })).rejects.toThrow(
      /SYNTHETIC_MID_CHUNK_FAILURE/
    );

    // Failure state is recoverable: run row is incomplete with counts and reason.
    const failedRow = await env.DB.prepare(
      `SELECT completed_at, summary_json FROM scheduler_runs WHERE job_name = 'WITA_DAY_BOUNDARY_PENDING' AND business_date = '2027-04-01'`
    ).first();
    expect(failedRow.completed_at).toBeNull();
    const failedSummary = JSON.parse(failedRow.summary_json);
    expect(failedSummary.status).toBe("FAILED");
    expect(failedSummary.processedCount).toBe(2);
    expect(failedSummary.remainingCount).toBe(3);
    expect(failedSummary.error).toContain("SYNTHETIC_MID_CHUNK_FAILURE");
    expect(failedSummary.executionId).toMatch(/^wita-/);

    expect((await getTicket(ids[0])).status).toBe("PENDING");
    expect((await getTicket(ids[1])).status).toBe("PENDING");
    expect((await getTicket(ids[2])).status).toBe("QUEUED");
    expect((await getTicket(ids[2])).activeClaim).toBeTruthy();
    expect((await getTicket(ids[3])).status).toBe("QUEUED");
    expect((await getTicket(ids[4])).status).toBe("QUEUED");

    const failureLogs = errorSpy.mock.calls.map((args) => JSON.parse(String(args[0])));
    const failedLog = failureLogs.find((line) => line.event === "wita_boundary_run_failed");
    expect(failedLog.executionId).toBe(failedSummary.executionId);
    expect(failedLog.businessDate).toBe("2027-04-01");
    expect(failedLog.executionTimestamp).toBe(boundaryNow);
    expect(failedLog.status).toBe("FAILED");
    expect(failedLog.processedCount).toBe(2);
    expect(failedLog.remainingCount).toBe(3);
    expect(failedLog.error).toContain("SYNTHETIC_MID_CHUNK_FAILURE");

    await env.DB.prepare(`DROP TRIGGER "${triggerName}"`).run();

    // Retry with the same boundary timestamp safely continues.
    const retry = await runWitaBoundaryPending(env.DB, { now: boundaryNow, chunkSize: 2 });
    expect(retry.status).toBe("COMPLETED");
    expect(retry.completed).toBe(true);
    expect(retry.processedCount).toBe(count);
    expect(retry.remainingCount).toBe(0);
    expect(retry.processedTicketIds.sort()).toEqual([...ids].sort());

    const completedRow = await env.DB.prepare(
      `SELECT completed_at, summary_json FROM scheduler_runs WHERE job_name = 'WITA_DAY_BOUNDARY_PENDING' AND business_date = '2027-04-01'`
    ).first();
    expect(completedRow.completed_at).toBe(boundaryNow);
    expect(JSON.parse(completedRow.summary_json).status).toBe("COMPLETED");

    // No duplicate lifecycle events, audit rows or receipts after retry.
    for (const id of ids) {
      const detail = await getTicket(id);
      expect(detail.status).toBe("PENDING");
      expect(detail.version).toBe(2);
      expect(detail.events.filter((e) => e.eventType === "AUTO_PENDING_DAY_BOUNDARY").length).toBe(1);
    }
    const events = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM ticket_events WHERE ticket_id LIKE ? AND event_type = 'AUTO_PENDING_DAY_BOUNDARY'`
    )
      .bind(`${prefix}-tkt-%`)
      .first();
    expect(Number(events.total)).toBe(count);
    const audits = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM audit_events WHERE entity_id LIKE ? AND action_code = 'TICKET_AUTO_PENDING_DAY_BOUNDARY'`
    )
      .bind(`${prefix}-tkt-%`)
      .first();
    expect(Number(audits.total)).toBe(count);
    const receipts = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM command_receipts WHERE entity_id LIKE ? AND command_type = 'SYSTEM_AUTO_PENDING_DAY_BOUNDARY'`
    )
      .bind(`${prefix}-tkt-%`)
      .first();
    expect(Number(receipts.total)).toBe(count);
  });

  it("leaves CLOSED, CANCELLED, AWAITING_VERIFICATION, PENDING and REVISION Tickets unchanged; stale-claim cleanup is separate", async () => {
    const { customer, location } = await createCustomerWithLocation("WITASTATE");
    const prefix = `witastate-${Date.now().toString(36)}`;
    const base = witaBoundaryMs(2027, 5, 1) - 3600000;
    const specials = [
      { key: "closed", status: "CLOSED", withClaim: false },
      { key: "cancelled", status: "CANCELLED", withClaim: false },
      { key: "awaiting", status: "AWAITING_VERIFICATION", withClaim: false },
      { key: "pending", status: "PENDING", withClaim: true },
      { key: "revision", status: "REVISION", withClaim: true }
    ];
    const ids = {};
    for (let i = 0; i < specials.length; i += 1) {
      const spec = specials[i];
      const ticketId = `${prefix}-${spec.key}`;
      ids[spec.key] = ticketId;
      await seedSpecialTicket(env.DB, {
        ticketId,
        ticketRef: `TPB-TKT-${prefix}-${spec.key}`,
        customerId: customer.customerId,
        locationId: location.workLocationId,
        status: spec.status,
        createdAt: base + i,
        withClaim: spec.withClaim
      });
    }
    // One eligible Ticket ensures the mandatory run does real work too.
    const eligible = await seedTicketRows(env.DB, {
      prefix: `${prefix}-eligible`,
      count: 1,
      customerId: customer.customerId,
      locationId: location.workLocationId,
      statuses: () => "QUEUED",
      baseCreatedAt: base + 100
    });

    const boundaryNow = witaBoundaryMs(2027, 5, 1);
    const summary = await runWitaBoundaryPending(env.DB, { now: boundaryNow });
    expect(summary.processedCount).toBe(1);
    expect(summary.processedTicketIds).toEqual(eligible);

    const closed = await getTicket(ids.closed);
    expect(closed.status).toBe("CLOSED");
    expect(closed.version).toBe(1);
    expect(closed.events.some((e) => e.eventType === "AUTO_PENDING_DAY_BOUNDARY")).toBe(false);

    const cancelled = await getTicket(ids.cancelled);
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.version).toBe(1);

    const awaiting = await getTicket(ids.awaiting);
    expect(awaiting.status).toBe("AWAITING_VERIFICATION");
    expect(awaiting.version).toBe(1);

    const pending = await getTicket(ids.pending);
    expect(pending.status).toBe("PENDING");
    expect(pending.version).toBe(1);
    expect(pending.activeClaim).toBeTruthy();
    expect(pending.events.some((e) => e.eventType === "AUTO_PENDING_DAY_BOUNDARY")).toBe(false);

    const revision = await getTicket(ids.revision);
    expect(revision.status).toBe("REVISION");
    expect(revision.version).toBe(1);
    expect(revision.activeClaim).toBeTruthy();
    expect(revision.events.some((e) => e.eventType === "AUTO_PENDING_DAY_BOUNDARY")).toBe(false);

    // Separate, explicitly authorized stale-claim cleanup releases claims without status change.
    const cleanup = await runStaleClaimCleanup(env.DB, { now: boundaryNow });
    expect(cleanup.completed).toBe(true);
    expect(cleanup.releasedClaimTicketIds.sort()).toEqual([ids.pending, ids.revision].sort());

    const pendingAfter = await getTicket(ids.pending);
    expect(pendingAfter.status).toBe("PENDING");
    expect(pendingAfter.activeClaim).toBeNull();
    expect(pendingAfter.pendingReasonCode).toBe("RAINING");
    expect(pendingAfter.events.some((e) => e.eventType === "AUTO_CLAIM_RELEASED")).toBe(true);

    const revisionAfter = await getTicket(ids.revision);
    expect(revisionAfter.status).toBe("REVISION");
    expect(revisionAfter.activeClaim).toBeNull();
    expect(revisionAfter.revisionReasonCode).toBe("WRONG_SETTING");
    expect(revisionAfter.events.some((e) => e.eventType === "AUTO_CLAIM_RELEASED")).toBe(true);
  });

  it("keeps post-midnight offline synchronization aligned with the server PENDING state", async () => {
    // Existing sync-offline test covers the full offline sync flow; this focused check
    // confirms the Task 09 scheduler keeps the same server-side contract.
    const created = await createOperationalTicket(USERS.tech1);
    await claim(created.ticketId, USERS.tech1);
    await start(created.ticketId, USERS.tech1);
    const before = await getTicket(created.ticketId);
    expect(before.status).toBe("IN_PROGRESS");

    const boundaryNow = witaBoundaryMs(2027, 6, 1);
    const summary = await runWitaBoundaryPending(env.DB, { now: boundaryNow });
    expect(summary.processedTicketIds).toContain(created.ticketId);

    const after = await getTicket(created.ticketId);
    expect(after.status).toBe("PENDING");
    expect(after.activeClaim).toBeNull();
    expect(after.activeExecution).toBeNull();
    expect(after.version).toBe(before.version + 1);

    // A stale pre-midnight sync command is rejected with canonical PENDING state.
    const res = await apiRequest("/api/v1/sync/commands", {
      method: "POST",
      actor: USERS.tech1,
      body: {
        commands: [
          {
            commandId: crypto.randomUUID(),
            schemaVersion: 1,
            ticketId: created.ticketId,
            expectedVersion: before.version,
            commandType: "SUBMIT_PENDING",
            payload: { reasonCode: "RAINING" }
          }
        ]
      }
    });
    expect(res.status).toBe(200);
    expect(res.data.results[0].outcome).toBe("CONFLICT");
    expect(res.data.results[0].canonical.status).toBe("PENDING");
    expect(res.data.results[0].preserveLocalPayload).toBe(true);
  });
});
