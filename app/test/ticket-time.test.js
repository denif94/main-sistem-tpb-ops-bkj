import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { runWitaBoundaryPending } from "../src/jobs/wita-boundary.js";
import {
  getWitaBusinessDate,
  getWitaYear,
  isValidWitaDate,
  witaDayStartUtcMs
} from "../src/lib/wita.js";
import {
  USERS,
  advanceToSubmitted,
  apiRequest,
  claim,
  createOperationalTicket,
  getTicket,
  runCommand,
  start
} from "./ticket-helpers.js";

describe("Task 02 WITA Time Rules & Automatic Day-Boundary Pending", () => {
  it("uses Asia/Makassar (WITA) calendar dates, not UTC date boundaries", () => {
    // 15:59:59 UTC is 23:59:59 WITA on the same date.
    expect(getWitaBusinessDate(Date.UTC(2026, 11, 24, 15, 59, 59))).toBe("2026-12-24");
    // 16:00:00 UTC is 00:00:00 WITA on the next date.
    expect(getWitaBusinessDate(Date.UTC(2026, 11, 24, 16, 0, 0))).toBe("2026-12-25");
    expect(getWitaYear(Date.UTC(2026, 11, 31, 16, 0, 0))).toBe("2027");
    expect(witaDayStartUtcMs("2026-12-25")).toBe(Date.UTC(2026, 11, 24, 16, 0, 0));

    expect(isValidWitaDate("2026-12-24")).toBe(true);
    expect(isValidWitaDate("2026-02-30")).toBe(false);
    expect(isValidWitaDate("24-12-2026")).toBe(false);
  });

  it("moves IN_PROGRESS and claimed-unstarted QUEUED to PENDING and leaves other states unchanged", async () => {
    // T1: IN_PROGRESS with active execution/claim
    const t1 = await createOperationalTicket(USERS.tech1);
    await claim(t1.ticketId, USERS.tech1);
    await start(t1.ticketId, USERS.tech1);

    // T2: claimed-but-unstarted QUEUED
    const t2 = await createOperationalTicket(USERS.tech1);
    await claim(t2.ticketId, USERS.tech1);

    // T3: QUEUED without claim -> unchanged
    const t3 = await createOperationalTicket(USERS.tech1);

    // T4: AWAITING_VERIFICATION -> unchanged
    const t4Id = await advanceToSubmitted(USERS.tech1);

    // T5: CANCELLED terminal -> unchanged
    const t5 = await createOperationalTicket(USERS.tech1);
    const t5d = await getTicket(t5.ticketId);
    const cancelRes = await runCommand(
      t5.ticketId,
      "cancel",
      { reason: "Boundary exclusion check" },
      USERS.superuser,
      t5d.version
    );
    expect(cancelRes.status).toBe(200);

    const boundaryNow = Date.UTC(2026, 11, 30, 16, 0, 0); // 2026-12-31 00:00 WITA
    const summary = await runWitaBoundaryPending(env.DB, { now: boundaryNow });
    expect(summary.skipped).toBe(false);
    expect(summary.businessDate).toBe("2026-12-31");
    expect(summary.processedTicketIds).toContain(t1.ticketId);
    expect(summary.processedTicketIds).toContain(t2.ticketId);
    expect(summary.processedTicketIds).not.toContain(t3.ticketId);
    expect(summary.processedTicketIds).not.toContain(t4Id);

    const d1 = await getTicket(t1.ticketId);
    expect(d1.status).toBe("PENDING");
    expect(d1.pendingReasonCode).toBe("AUTO_PENDING_DAY_BOUNDARY");
    expect(d1.activeClaim).toBeNull();
    expect(d1.activeExecution).toBeNull();
    expect(d1.executions[0].endReasonCode).toBe("AUTO_PENDING_DAY_BOUNDARY");
    expect(d1.claims[0].state).toBe("RELEASED");
    const autoEvent = d1.events.find((e) => e.eventType === "AUTO_PENDING_DAY_BOUNDARY");
    expect(autoEvent).toBeTruthy();
    expect(autoEvent.actorUserId).toBe("SYSTEM");
    expect(autoEvent.actorRole).toBe("SYSTEM");
    expect(autoEvent.reasonCode).toBe("AUTO_PENDING_DAY_BOUNDARY");
    expect(autoEvent.metadata.businessDate).toBe("2026-12-31");
    const auditRes = await env.DB.prepare(
      `SELECT * FROM audit_events WHERE entity_type = 'TICKET' AND entity_id = ? AND action_code = 'TICKET_AUTO_PENDING_DAY_BOUNDARY'`
    )
      .bind(t1.ticketId)
      .all();
    expect(auditRes.results.length).toBe(1);

    const d2 = await getTicket(t2.ticketId);
    expect(d2.status).toBe("PENDING");
    expect(d2.pendingReasonCode).toBe("AUTO_PENDING_DAY_BOUNDARY");
    expect(d2.activeClaim).toBeNull();
    expect(d2.claims[0].state).toBe("RELEASED");

    const d3 = await getTicket(t3.ticketId);
    expect(d3.status).toBe("QUEUED");
    expect(d3.claims.length).toBe(0);

    const d4 = await getTicket(t4Id);
    expect(d4.status).toBe("AWAITING_VERIFICATION");
    expect(d4.latestSubmission).toBeTruthy();

    const d5 = await getTicket(t5.ticketId);
    expect(d5.status).toBe("CANCELLED");
  });

  it("is idempotent per WITA business date and does not duplicate events or receipts", async () => {
    const t1 = await createOperationalTicket(USERS.tech1);
    await claim(t1.ticketId, USERS.tech1);
    await start(t1.ticketId, USERS.tech1);
    const boundaryNow = Date.UTC(2026, 11, 31, 16, 0, 0); // 2027-01-01 00:00 WITA

    const first = await runWitaBoundaryPending(env.DB, { now: boundaryNow });
    expect(first.skipped).toBe(false);
    expect(first.businessDate).toBe("2027-01-01");
    const afterFirst = await getTicket(t1.ticketId);
    expect(afterFirst.status).toBe("PENDING");
    const eventCountFirst = afterFirst.events.filter((e) => e.eventType === "AUTO_PENDING_DAY_BOUNDARY").length;
    expect(eventCountFirst).toBe(1);

    const second = await runWitaBoundaryPending(env.DB, { now: boundaryNow + 60000 });
    expect(second.skipped).toBe(true);
    expect(second.alreadyCompleted).toBe(true);
    expect(second.processedTicketIds).toEqual([]);

    const afterSecond = await getTicket(t1.ticketId);
    expect(afterSecond.version).toBe(afterFirst.version);
    expect(afterSecond.events.filter((e) => e.eventType === "AUTO_PENDING_DAY_BOUNDARY").length).toBe(1);

    const receipts = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM command_receipts WHERE command_id = ?`
    )
      .bind(`sys-wita-2027-01-01-pending-${t1.ticketId}`)
      .first();
    expect(receipts.total).toBe(1);

    // New mid-day claimed work is not moved by a repeat of the same day's completed run.
    const late = await createOperationalTicket(USERS.tech1);
    await claim(late.ticketId, USERS.tech1);
    const repeatSameDay = await runWitaBoundaryPending(env.DB, { now: boundaryNow + 3600000 });
    expect(repeatSameDay.skipped).toBe(true);
    expect((await getTicket(late.ticketId)).status).toBe("QUEUED");
    expect((await getTicket(late.ticketId)).activeClaim).toBeTruthy();

    // A new WITA boundary processes the newly claimed ticket.
    const nextBoundary = Date.UTC(2027, 0, 1, 16, 0, 0); // 2027-01-02 00:00 WITA
    const next = await runWitaBoundaryPending(env.DB, { now: nextBoundary });
    expect(next.businessDate).toBe("2027-01-02");
    expect(next.processedTicketIds).toContain(late.ticketId);
    expect((await getTicket(late.ticketId)).status).toBe("PENDING");
  });

  it("is independent of browser availability and can be invoked by the worker scheduled entry", async () => {
    const t = await createOperationalTicket(USERS.tech1);
    await claim(t.ticketId, USERS.tech1);
    const worker = (await import("../src/index.js")).default;
    const boundaryNow = Date.UTC(2027, 0, 2, 16, 0, 0); // 2027-01-03 00:00 WITA
    const envForScheduled = {
      ...env,
      ENVIRONMENT: "development",
      ALLOW_DEV_AUTH_ADAPTER: "true"
    };
    await worker.scheduled({ scheduledTime: boundaryNow }, envForScheduled);
    const detail = await getTicket(t.ticketId);
    expect(detail.status).toBe("PENDING");
    expect(detail.pendingReasonCode).toBe("AUTO_PENDING_DAY_BOUNDARY");
  });
});
