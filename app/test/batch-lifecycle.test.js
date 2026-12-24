import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  USERS,
  apiRequest,
  attachTicket,
  commandBody,
  createBatchOk,
  createCustomerWithLocation,
  createOperationalTicket,
  detachTicket,
  getBatch,
  releaseClaim,
  runBatchCommand,
  setupBatchScenario
} from "./batch-helpers.js";
import {
  advanceToSubmitted,
  claim,
  getTicket,
  start,
  submitPending
} from "./ticket-helpers.js";

describe("Task 03 Batch Lifecycle & Guards", () => {
  it("runs OPEN -> IN_PROGRESS -> RETURNING -> CLOSED with photo refs and unchanged Ticket status", async () => {
    const { ticket1, batch } = await setupBatchScenario("BATLIFE");
    await attachTicket(batch.batchId, ticket1.ticketId, USERS.tech1);
    let detail = await getBatch(batch.batchId);

    const noPhoto = await runBatchCommand(batch.batchId, "start", {}, USERS.tech1, detail.version);
    expect(noPhoto.status).toBe(400);
    expect(noPhoto.data.errorCode).toBe("EVIDENCE_INCOMPLETE");
    expect(noPhoto.data.fieldErrors.departurePhotoRef).toBeTruthy();

    const started = await runBatchCommand(
      batch.batchId,
      "start",
      { departurePhotoRef: "outbound-departure.jpg" },
      USERS.tech1,
      detail.version
    );
    expect(started.status).toBe(200);
    expect(started.data.entity.status).toBe("IN_PROGRESS");
    expect(started.data.entity.version).toBe(3);

    const noReturnPhoto = await runBatchCommand(
      batch.batchId,
      "return",
      {},
      USERS.tech1,
      started.data.entity.version
    );
    expect(noReturnPhoto.status).toBe(400);
    expect(noReturnPhoto.data.errorCode).toBe("EVIDENCE_INCOMPLETE");

    const returned = await runBatchCommand(
      batch.batchId,
      "return",
      { returnPhotoRef: "return-arrival.jpg" },
      USERS.tech1,
      started.data.entity.version
    );
    expect(returned.status).toBe(200);
    expect(returned.data.entity.status).toBe("RETURNING");

    const closed = await runBatchCommand(batch.batchId, "close", {}, USERS.tech1, returned.data.entity.version);
    expect(closed.status).toBe(200);
    expect(closed.data.entity.status).toBe("CLOSED");
    expect(closed.data.entity.endedMembershipCount).toBe(1);

    detail = await getBatch(batch.batchId);
    expect(detail.departurePhotoRef).toBe("outbound-departure.jpg");
    expect(detail.returnPhotoRef).toBe("return-arrival.jpg");
    expect(detail.startedAt).toBeTruthy();
    expect(detail.returningAt).toBeTruthy();
    expect(detail.closedAt).toBeTruthy();
    expect(detail.events.map((e) => e.eventType)).toEqual([
      "BATCH_CREATED",
      "STARTED",
      "RETURN_STARTED",
      "CLOSED"
    ]);
    expect(detail.activeMembers.length).toBe(0);
    expect(detail.memberships[0].endType).toBe("BATCH_CLOSED");

    // Ticket lifecycle is untouched by Batch close.
    const ticketDetail = await getTicket(ticket1.ticketId);
    expect(ticketDetail.status).toBe("QUEUED");
    expect(ticketDetail.activeClaim).toBeNull();
    expect(ticketDetail.activeExecution).toBeNull();
    const claimRes = await claim(ticket1.ticketId, USERS.tech1);
    expect(claimRes.status).toBe(200);
  });

  it("rejects invalid transitions, stale versions, duplicate starts and terminal changes", async () => {
    const { batch } = await setupBatchScenario("BATTRANS");
    const open = await getBatch(batch.batchId);

    const returnEarly = await runBatchCommand(batch.batchId, "return", { returnPhotoRef: "r.jpg" }, USERS.tech1, open.version);
    expect(returnEarly.status).toBe(409);
    expect(returnEarly.data.errorCode).toBe("INVALID_STATE_TRANSITION");

    const closeEarly = await runBatchCommand(batch.batchId, "close", {}, USERS.tech1, open.version);
    expect(closeEarly.status).toBe(409);
    expect(closeEarly.data.errorCode).toBe("INVALID_STATE_TRANSITION");

    const stale = await runBatchCommand(batch.batchId, "start", { departurePhotoRef: "d.jpg" }, USERS.tech1, open.version + 5);
    expect(stale.status).toBe(409);
    expect(stale.data.errorCode).toBe("STALE_VERSION");
    expect(stale.data.preserveLocalPayload).toBe(true);

    const startCmdId = crypto.randomUUID();
    const startBody = {
      commandId: startCmdId,
      schemaVersion: 1,
      expectedVersion: open.version,
      payload: { departurePhotoRef: "d.jpg" }
    };
    const first = await apiRequest(`/api/v1/mobilization-batches/${batch.batchId}/start`, {
      method: "POST",
      actor: USERS.tech1,
      body: startBody
    });
    expect(first.status).toBe(200);
    const replay = await apiRequest(`/api/v1/mobilization-batches/${batch.batchId}/start`, {
      method: "POST",
      actor: USERS.tech1,
      body: startBody
    });
    expect(replay.status).toBe(200);
    expect(replay.data).toEqual(first.data);
    const events = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM mobilization_events WHERE batch_id = ? AND event_type = 'STARTED'`
    )
      .bind(batch.batchId)
      .first();
    expect(events.total).toBe(1);

    const startAgain = await runBatchCommand(
      batch.batchId,
      "start",
      { departurePhotoRef: "d2.jpg" },
      USERS.tech1,
      first.data.entity.version
    );
    expect(startAgain.status).toBe(409);
    expect(startAgain.data.errorCode).toBe("INVALID_STATE_TRANSITION");

    const reused = await apiRequest(`/api/v1/mobilization-batches/${batch.batchId}/start`, {
      method: "POST",
      actor: USERS.tech1,
      body: { ...startBody, payload: { departurePhotoRef: "different.jpg" } }
    });
    expect(reused.status).toBe(409);
    expect(reused.data.errorCode).toBe("IDEMPOTENCY_KEY_REUSED");

    const cancel = await runBatchCommand(
      batch.batchId,
      "cancel",
      { reason: "Synthetic cancel" },
      USERS.superuser,
      first.data.entity.version
    );
    expect(cancel.status).toBe(200);
    const afterCancel = await getBatch(batch.batchId);
    expect(afterCancel.status).toBe("CANCELLED");
    const cancelAgain = await runBatchCommand(
      batch.batchId,
      "cancel",
      { reason: "Again" },
      USERS.superuser,
      afterCancel.version
    );
    expect(cancelAgain.status).toBe(409);
  });

  it("blocks close for active execution and claimed-unstarted Tickets, then allows close after disposition", async () => {
    const { ticket1, ticket2, batch } = await setupBatchScenario("BATBLOCK");
    await attachTicket(batch.batchId, ticket1.ticketId, USERS.tech1);
    await attachTicket(batch.batchId, ticket2.ticketId, USERS.tech1);
    await claim(ticket1.ticketId, USERS.tech1);
    await start(ticket1.ticketId, USERS.tech1);
    await claim(ticket2.ticketId, USERS.tech1);

    let detail = await getBatch(batch.batchId);
    const startRes = await runBatchCommand(batch.batchId, "start", { departurePhotoRef: "d.jpg" }, USERS.tech1, detail.version);
    const retRes = await runBatchCommand(
      batch.batchId,
      "return",
      { returnPhotoRef: "r.jpg" },
      USERS.tech1,
      startRes.data.entity.version
    );
    detail = await getBatch(batch.batchId);

    const blocked = await runBatchCommand(
      batch.batchId,
      "close",
      {},
      USERS.tech1,
      retRes.data.entity.version
    );
    expect(blocked.status).toBe(409);
    expect(blocked.data.errorCode).toBe("BATCH_CLOSE_BLOCKED");
    expect(blocked.data.message).toMatch(/active Ticket execution/i);
    expect(blocked.data.message).toMatch(/claimed but unstarted/i);

    // Release the unstarted claim; active execution still blocks close.
    await releaseClaim(ticket2.ticketId, USERS.tech1);
    const stillBlocked = await runBatchCommand(batch.batchId, "close", {}, USERS.tech1, detail.version);
    expect(stillBlocked.status).toBe(409);
    expect(stillBlocked.data.errorCode).toBe("BATCH_CLOSE_BLOCKED");

    // Detach after execution starts is prohibited; use Ticket lifecycle to finish execution.
    detail = await getBatch(batch.batchId);
    const detachActive = await detachTicket(batch.batchId, ticket1.ticketId, USERS.tech1, "STOP", detail.version);
    expect(detachActive.status).toBe(409);
    expect(detachActive.data.errorCode).toBe("EXECUTION_ACTIVE");

    // Submit Pending ends execution and releases claim; then Batch may close.
    const pending = await submitPending(ticket1.ticketId, USERS.tech1, "RAINING");
    expect(pending.status).toBe(200);
    detail = await getBatch(batch.batchId);
    const closed = await runBatchCommand(batch.batchId, "close", {}, USERS.tech1, detail.version);
    expect(closed.status).toBe(200);
    expect(closed.data.entity.status).toBe("CLOSED");

    const after = await getBatch(batch.batchId);
    expect(after.memberships.every((m) => m.endType === "BATCH_CLOSED")).toBe(true);
    const t1 = await getTicket(ticket1.ticketId);
    const t2 = await getTicket(ticket2.ticketId);
    expect(t1.status).toBe("PENDING");
    expect(t2.status).toBe("QUEUED");
    expect(t1.activeClaim).toBeNull();
    expect(t2.activeClaim).toBeNull();
  });

  it("allows Pending and Awaiting Verification members to remain through close without status mutation", async () => {
    const { customer, location } = await createCustomerWithLocation("BATCLOSE");
    const pendingTicket = await createOperationalTicket(USERS.tech1, { vehicleId: "CL-P" }, { customer, location });
    const awaitingTicket = await createOperationalTicket(USERS.tech1, { vehicleId: "CL-A" }, { customer, location });
    const batch = await createBatchOk(USERS.tech1, {
      customerId: customer.customerId,
      workLocationId: location.workLocationId,
      ticketIds: [pendingTicket.ticketId, awaitingTicket.ticketId]
    });

    await claim(pendingTicket.ticketId, USERS.tech1);
    await start(pendingTicket.ticketId, USERS.tech1);
    await submitPending(pendingTicket.ticketId, USERS.tech1, "SITE_INCIDENT");
    await advanceToSubmitted(USERS.tech1, awaitingTicket);

    let detail = await getBatch(batch.batchId);
    const startRes = await runBatchCommand(batch.batchId, "start", { departurePhotoRef: "d.jpg" }, USERS.tech1, detail.version);
    const retRes = await runBatchCommand(
      batch.batchId,
      "return",
      { returnPhotoRef: "r.jpg" },
      USERS.tech1,
      startRes.data.entity.version
    );
    const closeRes = await runBatchCommand(batch.batchId, "close", {}, USERS.tech1, retRes.data.entity.version);
    expect(closeRes.status).toBe(200);

    detail = await getBatch(batch.batchId);
    expect(detail.status).toBe("CLOSED");
    expect(detail.activeMembers.length).toBe(0);
    expect(detail.memberships.every((m) => m.endType === "BATCH_CLOSED")).toBe(true);
    const pendingAfter = await getTicket(pendingTicket.ticketId);
    const awaitingAfter = await getTicket(awaitingTicket.ticketId);
    expect(pendingAfter.status).toBe("PENDING");
    expect(awaitingAfter.status).toBe("AWAITING_VERIFICATION");
  });

  it("enforces Superuser-only cancellation with reason and leaves member Tickets and claims unchanged", async () => {
    const { ticket1, ticket2, batch } = await setupBatchScenario("BATCANCEL");
    await attachTicket(batch.batchId, ticket1.ticketId, USERS.tech1);
    await attachTicket(batch.batchId, ticket2.ticketId, USERS.tech1);
    await claim(ticket1.ticketId, USERS.tech1);
    await start(ticket1.ticketId, USERS.tech1);
    await claim(ticket2.ticketId, USERS.tech1);
    const detail = await getBatch(batch.batchId);

    for (const actor of [USERS.tech1, USERS.supervisor1, USERS.manager]) {
      const denied = await runBatchCommand(batch.batchId, "cancel", { reason: "Try cancel" }, actor, detail.version);
      expect(denied.status).toBe(403);
    }
    const noReason = await runBatchCommand(batch.batchId, "cancel", {}, USERS.superuser, detail.version);
    expect(noReason.status).toBe(400);
    expect(noReason.data.errorCode).toBe("REASON_REQUIRED");

    const cancelled = await runBatchCommand(
      batch.batchId,
      "cancel",
      { reason: "Vehicle unavailable" },
      USERS.superuser,
      detail.version
    );
    expect(cancelled.status).toBe(200);
    expect(cancelled.data.entity.status).toBe("CANCELLED");

    const after = await getBatch(batch.batchId);
    expect(after.status).toBe("CANCELLED");
    expect(after.cancellationReason).toBe("Vehicle unavailable");
    expect(after.activeMembers.length).toBe(0);
    expect(after.memberships.every((m) => m.endType === "BATCH_CANCELLED")).toBe(true);
    expect(after.events.some((e) => e.eventType === "CANCELLED")).toBe(true);

    // Ticket status, active claim and active execution are not changed by Batch cancellation.
    const t1 = await getTicket(ticket1.ticketId);
    const t2 = await getTicket(ticket2.ticketId);
    expect(t1.status).toBe("IN_PROGRESS");
    expect(t1.activeClaim.assignedTo).toBe(USERS.tech1.userId);
    expect(t1.activeExecution.technicianId).toBe(USERS.tech1.userId);
    expect(t2.status).toBe("QUEUED");
    expect(t2.activeClaim.assignedTo).toBe(USERS.tech1.userId);

    // Terminal Batch cannot change.
    const reopen = await runBatchCommand(batch.batchId, "start", { departurePhotoRef: "x.jpg" }, USERS.superuser, after.version);
    expect(reopen.status).toBe(409);
    const reassign = await runBatchCommand(
      batch.batchId,
      "pic",
      { picUserId: USERS.tech2.userId },
      USERS.supervisor1,
      after.version
    );
    expect(reassign.status).toBe(409);
  });

  it("reassigns PIC with audit and enforces close override reason for a Superuser who is not PIC", async () => {
    const { ticket1, batch } = await setupBatchScenario("BATPIC");
    await attachTicket(batch.batchId, ticket1.ticketId, USERS.tech1);
    const detail = await getBatch(batch.batchId);

    const techReassign = await runBatchCommand(
      batch.batchId,
      "pic",
      { picUserId: USERS.tech2.userId },
      USERS.tech1,
      detail.version
    );
    expect(techReassign.status).toBe(403);
    expect(techReassign.data.errorCode).toBe("PIC_FORBIDDEN");

    const samePic = await runBatchCommand(
      batch.batchId,
      "pic",
      { picUserId: USERS.tech1.userId },
      USERS.supervisor1,
      detail.version
    );
    expect(samePic.status).toBe(400);

    const reassigned = await runBatchCommand(
      batch.batchId,
      "pic",
      { picUserId: USERS.tech2.userId, reasonCode: "SHIFT_CHANGE" },
      USERS.supervisor1,
      detail.version
    );
    expect(reassigned.status).toBe(200);
    expect(reassigned.data.entity.picUserId).toBe(USERS.tech2.userId);

    // Old PIC (tech1) can no longer operate the Batch.
    const oldPicStart = await runBatchCommand(
      batch.batchId,
      "start",
      { departurePhotoRef: "d.jpg" },
      USERS.tech1,
      reassigned.data.entity.version
    );
    expect(oldPicStart.status).toBe(403);
    expect(oldPicStart.data.errorCode).toBe("BATCH_OPERATION_FORBIDDEN");

    // New PIC (tech2) can start and return.
    const started = await runBatchCommand(
      batch.batchId,
      "start",
      { departurePhotoRef: "d.jpg" },
      USERS.tech2,
      reassigned.data.entity.version
    );
    expect(started.status).toBe(200);
    const returned = await runBatchCommand(
      batch.batchId,
      "return",
      { returnPhotoRef: "r.jpg" },
      USERS.tech2,
      started.data.entity.version
    );
    expect(returned.status).toBe(200);

    // Supervisor can close; test Superuser override reason separately on a second Batch.
    const supClose = await runBatchCommand(batch.batchId, "close", {}, USERS.supervisor1, returned.data.entity.version);
    expect(supClose.status).toBe(200);

    const second = await createBatchOk(USERS.tech1, {
      customerId: batch.customerId,
      workLocationId: batch.workLocationId
    });
    let secondDetail = await getBatch(second.batchId);
    const s1 = await runBatchCommand(second.batchId, "start", { departurePhotoRef: "d.jpg" }, USERS.tech1, secondDetail.version);
    const s2 = await runBatchCommand(second.batchId, "return", { returnPhotoRef: "r.jpg" }, USERS.tech1, s1.data.entity.version);
    secondDetail = await getBatch(second.batchId);
    const superNoReason = await runBatchCommand(second.batchId, "close", {}, USERS.superuser, s2.data.entity.version);
    expect(superNoReason.status).toBe(400);
    expect(superNoReason.data.errorCode).toBe("REASON_REQUIRED");
    const superClose = await runBatchCommand(
      second.batchId,
      "close",
      { reason: "Supervisor unavailable" },
      USERS.superuser,
      secondDetail.version
    );
    expect(superClose.status).toBe(200);
    expect(superClose.data.entity.status).toBe("CLOSED");
  });

  it("enforces database immutability, hard-delete block and close-versus-attach consistency", async () => {
    const { ticket1, batch } = await setupBatchScenario("BATDB");
    await attachTicket(batch.batchId, ticket1.ticketId, USERS.tech1);
    const detail = await getBatch(batch.batchId);

    const deleteRes = await apiRequest(`/api/v1/mobilization-batches/${batch.batchId}`, {
      method: "DELETE",
      actor: USERS.superuser
    });
    expect(deleteRes.status).toBe(405);
    expect(deleteRes.data.errorCode).toBe("BATCH_HARD_DELETE_FORBIDDEN");

    await expect(
      env.DB.prepare(`DELETE FROM mobilization_ticket_memberships WHERE batch_id = ?`).bind(batch.batchId).run()
    ).rejects.toThrow(/BATCH_MEMBERSHIP_HISTORY_IMMUTABLE/);
    await expect(
      env.DB.prepare(`DELETE FROM mobilization_batches WHERE batch_id = ?`).bind(batch.batchId).run()
    ).rejects.toThrow(/BATCH_HARD_DELETE_FORBIDDEN/);

    // Race RETURNING close with attach of a new eligible Ticket.
    const ticket2 = await createOperationalTicket(USERS.tech1, { vehicleId: "DB-RACE" }, {
      customer: { customerId: detail.customerId },
      location: { workLocationId: detail.workLocationId }
    });
    const start = await runBatchCommand(batch.batchId, "start", { departurePhotoRef: "d.jpg" }, USERS.tech1, detail.version);
    const ret = await runBatchCommand(batch.batchId, "return", { returnPhotoRef: "r.jpg" }, USERS.tech1, start.data.entity.version);
    const versionBefore = ret.data.entity.version;
    const [attachRes, closeRes] = await Promise.all([
      attachTicket(batch.batchId, ticket2.ticketId, USERS.tech1, versionBefore),
      runBatchCommand(batch.batchId, "close", {}, USERS.tech1, versionBefore)
    ]);
    const statuses = [attachRes.status, closeRes.status].sort();
    expect(statuses[0]).toBe(200);
    expect([200, 409]).toContain(statuses[1]);

    if (closeRes.status !== 200) {
      expect(attachRes.status).toBe(200);
      const current = await getBatch(batch.batchId);
      const retryClose = await runBatchCommand(batch.batchId, "close", {}, USERS.tech1, current.version);
      expect(retryClose.status).toBe(200);
    }

    const finalBatch = await getBatch(batch.batchId);
    expect(finalBatch.status).toBe("CLOSED");
    expect(finalBatch.activeMembers.length).toBe(0);
    // If attach won first, close ended that membership; if close won, attach was rejected.
    expect(finalBatch.memberships.every((m) => m.endedAt !== null && m.endType === "BATCH_CLOSED")).toBe(true);

    // Terminal Batch rows are immutable at DB level.
    await expect(
      env.DB.prepare(`UPDATE mobilization_batches SET pic_user_id = 'hijack' WHERE batch_id = ?`).bind(batch.batchId).run()
    ).rejects.toThrow(/BATCH_TERMINAL_IMMUTABLE/);
  });
});
