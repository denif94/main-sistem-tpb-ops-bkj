import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  USERS,
  apiRequest,
  attachTicket,
  commandBody,
  createBatchOk,
  createCustomerWithLocation,
  createLocation,
  createOperationalTicket,
  createReportTicket,
  detachTicket,
  getBatch,
  runBatchCommand,
  setupBatchScenario
} from "./batch-helpers.js";
import { advanceToSubmitted, claim, createCustomer, getTicket, start, submitPending } from "./ticket-helpers.js";

describe("Task 03 Batch Membership, Suggestions & Optional Batching", () => {
  it("adds one and multiple Tickets, prevents duplicates, and allows later additions to an active Batch", async () => {
    const { ticket1, ticket2, customer, location, batch } = await setupBatchScenario("BATADD");
    const ticket3 = await createOperationalTicket(USERS.tech1, { vehicleId: "BATADD-V3" }, { customer, location });

    const one = await attachTicket(batch.batchId, ticket1.ticketId, USERS.tech1);
    expect(one.status).toBe(200);
    expect(one.data.entity.version).toBe(2);

    const duplicate = await attachTicket(batch.batchId, ticket1.ticketId, USERS.tech1);
    expect(duplicate.status).toBe(409);
    expect(duplicate.data.errorCode).toBe("DUPLICATE_BATCH_MEMBERSHIP");

    const second = await attachTicket(batch.batchId, ticket2.ticketId, USERS.tech1);
    expect(second.status).toBe(200);
    let detail = await getBatch(batch.batchId);
    expect(detail.activeMembers.map((m) => m.ticketId).sort()).toEqual([ticket1.ticketId, ticket2.ticketId].sort());

    // Start the trip; the existing active Batch still accepts later eligible Tickets.
    const startRes = await runBatchCommand(
      batch.batchId,
      "start",
      { departurePhotoRef: "outbound-departure.jpg" },
      USERS.tech1,
      detail.version
    );
    expect(startRes.status).toBe(200);
    expect(startRes.data.entity.status).toBe("IN_PROGRESS");

    const later = await attachTicket(batch.batchId, ticket3.ticketId, USERS.tech1);
    expect(later.status).toBe(200);
    detail = await getBatch(batch.batchId);
    expect(detail.activeMembers.length).toBe(3);
    expect(detail.memberships.length).toBe(3);
  });

  it("suggests only eligible queued Tickets for the same Customer and exact Work Location without side effects", async () => {
    const { customer, location } = await createCustomerWithLocation("BATSUG");
    const location2 = await createLocation(customer.customerId, "BATSUG2");
    const otherCust = await createCustomer("BATSUGO");

    const source = await createOperationalTicket(USERS.tech1, { vehicleId: "SUG-SRC" }, { customer, location });
    const queuedSame = await createOperationalTicket(USERS.tech1, { vehicleId: "SUG-Q" }, { customer, location });
    const pendingSame = await createOperationalTicket(USERS.tech1, { vehicleId: "SUG-P" }, { customer, location });
    const revisionSame = await createOperationalTicket(USERS.tech1, { vehicleId: "SUG-R" }, { customer, location });
    await createOperationalTicket(USERS.tech1, { vehicleId: "SUG-L2" }, { customer, location: location2 });
    await createOperationalTicket(USERS.tech1, { vehicleId: "SUG-OC" }, { customer: otherCust, location: await createLocation(otherCust.customerId, "BATSUGO") });
    await createReportTicket(USERS.tech1, {}, { customer });
    await createOperationalTicket(USERS.tech1, { vehicleId: "SUG-CLOSED" }, { customer, location });
    // Make one ticket pending and one revision; one ticket is already in another active batch.
    await claim(pendingSame.ticketId, USERS.tech1);
    await start(pendingSame.ticketId, USERS.tech1);
    await submitPending(pendingSame.ticketId, USERS.tech1, "RAINING");

    // Return revision ticket through full lifecycle.
    const revTicket = revisionSame.ticketId;
    await claim(revTicket, USERS.tech1);
    await start(revTicket, USERS.tech1);
    const t = await getTicket(revTicket);
    await apiRequest(`/api/v1/tickets/${revTicket}/completion`, {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody({ evidenceRefs: ["rev.jpg"] }, { expectedVersion: t.version })
    });
    const awaiting = await getTicket(revTicket);
    await apiRequest(`/api/v1/tickets/${revTicket}/verification`, {
      method: "POST",
      actor: USERS.supervisor1,
      body: commandBody({ decision: "RETURN", reasonCode: "WRONG_SETTING" }, { expectedVersion: awaiting.version })
    });

    const alreadyMemberTicket = await createOperationalTicket(USERS.tech1, { vehicleId: "SUG-MEM" }, { customer, location });
    const otherBatch = await createBatchOk(USERS.tech1, {
      customerId: customer.customerId,
      workLocationId: location.workLocationId,
      ticketIds: [alreadyMemberTicket.ticketId]
    });
    expect(otherBatch.status).toBe("OPEN");

    const res = await apiRequest(
      `/api/v1/mobilization-batches/suggestions?ticketId=${encodeURIComponent(source.ticketId)}`,
      { actor: USERS.tech1 }
    );
    expect(res.status).toBe(200);
    expect(res.data.autoClaimed).toBe(false);
    expect(res.data.autoAttached).toBe(false);
    expect(res.data.sourceTicket.ticketId).toBe(source.ticketId);
    const ids = res.data.items.map((i) => i.ticketId);
    expect(ids).toContain(queuedSame.ticketId);
    expect(ids).toContain(pendingSame.ticketId);
    expect(ids).toContain(revisionSame.ticketId);
    expect(ids).not.toContain(source.ticketId);
    expect(ids).not.toContain(alreadyMemberTicket.ticketId);
    // No report, other-location, or other-customer tickets appear.
    expect(res.data.items.every((i) => i.ticketKind === "OPERATIONAL")).toBe(true);
    expect(res.data.items.every((i) => i.customerId === customer.customerId)).toBe(true);
    expect(res.data.items.every((i) => i.workLocationId === location.workLocationId)).toBe(true);

    // Reading suggestions did not claim or attach anything.
    const sourceDetail = await getTicket(source.ticketId);
    expect(sourceDetail.status).toBe("QUEUED");
    expect(sourceDetail.activeClaim).toBeNull();
    const queuedDetail = await getTicket(queuedSame.ticketId);
    expect(queuedDetail.status).toBe("QUEUED");
    expect(queuedDetail.activeClaim).toBeNull();
    const batchRows = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM mobilization_ticket_memberships WHERE ticket_id IN (?, ?)`
    )
      .bind(source.ticketId, queuedSame.ticketId)
      .first();
    expect(batchRows.total).toBe(0);

    // Proceed with only the original Ticket.
    const onlyOriginal = await createBatchOk(USERS.tech1, {
      customerId: customer.customerId,
      workLocationId: location.workLocationId,
      ticketIds: [source.ticketId]
    });
    const detail = await getBatch(onlyOriginal.batchId);
    expect(detail.activeMembers.map((m) => m.ticketId)).toEqual([source.ticketId]);
  });

  it("keeps batching optional and preserves independent claim and execution ownership", async () => {
    const { ticket1, ticket2, batch } = await setupBatchScenario("BATOPT");

    // Ticket 2 is never in a Batch and remains fully usable.
    const noBatchClaim = await claim(ticket2.ticketId, USERS.tech1);
    expect(noBatchClaim.status).toBe(200);
    const noBatchStart = await start(ticket2.ticketId, USERS.tech1);
    expect(noBatchStart.status).toBe(200);

    // Ticket 1 is claimed first, then attached. Membership does not change ownership/status.
    const claimed = await claim(ticket1.ticketId, USERS.tech1);
    expect(claimed.status).toBe(200);
    const attach = await attachTicket(batch.batchId, ticket1.ticketId, USERS.tech1);
    expect(attach.status).toBe(200);
    const detail = await getTicket(ticket1.ticketId);
    expect(detail.status).toBe("QUEUED");
    expect(detail.activeClaim.assignedTo).toBe(USERS.tech1.userId);

    // Another Technician cannot start the Ticket just because it is in the Batch.
    const detailForTech2 = await getTicket(ticket1.ticketId, USERS.tech2);
    const wrongStart = await runBatchCommand(
      batch.batchId,
      "start",
      { departurePhotoRef: "d.jpg" },
      USERS.tech2,
      batch.version
    );
    expect(wrongStart.status).toBe(403);
    const startTicket2 = await apiRequest(`/api/v1/tickets/${ticket1.ticketId}/start`, {
      method: "POST",
      actor: USERS.tech2,
      body: commandBody({}, { expectedVersion: detailForTech2.version })
    });
    expect(startTicket2.status).toBe(403);
    expect(startTicket2.data.errorCode).toBe("CLAIM_NOT_OWNED");

    // The claim owner can start through the normal Ticket API while the Ticket is in a Batch.
    const ownerStart = await apiRequest(`/api/v1/tickets/${ticket1.ticketId}/start`, {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody({}, { expectedVersion: detail.version })
    });
    expect(ownerStart.status).toBe(200);
    expect(ownerStart.data.entity.status).toBe("IN_PROGRESS");
  });

  it("rejects ineligible Tickets and Tickets already assigned to another active Batch", async () => {
    const { customer, location, ticket1, batch } = await setupBatchScenario("BATINEL");
    const location2 = await createLocation(customer.customerId, "BATINEL2");
    const otherLocTicket = await createOperationalTicket(USERS.tech1, {}, { customer, location: location2 });
    const report = await createReportTicket(USERS.tech1, {}, { customer });
    const closedCandidate = await createOperationalTicket(USERS.tech1, {}, { customer, location });
    await advanceToSubmitted(USERS.tech1, closedCandidate);
    const submitted = await getTicket(closedCandidate.ticketId);
    const verifyRes = await apiRequest(`/api/v1/tickets/${closedCandidate.ticketId}/verification`, {
      method: "POST",
      actor: USERS.supervisor1,
      body: commandBody({ decision: "APPROVE" }, { expectedVersion: submitted.version })
    });
    expect(verifyRes.status).toBe(200);

    for (const ticketId of [otherLocTicket.ticketId, report.ticketId, closedCandidate.ticketId]) {
      const res = await attachTicket(batch.batchId, ticketId, USERS.tech1);
      expect(res.status).toBe(409);
      expect(res.data.errorCode).toBe("TICKET_NOT_ELIGIBLE_FOR_BATCH");
    }

    // Ticket already attached to this Batch cannot join another Batch.
    await attachTicket(batch.batchId, ticket1.ticketId, USERS.tech1);
    const secondBatch = await createBatchOk(USERS.tech1, {
      customerId: customer.customerId,
      workLocationId: location.workLocationId
    });
    const conflict = await attachTicket(secondBatch.batchId, ticket1.ticketId, USERS.tech1);
    expect(conflict.status).toBe(409);
    expect(conflict.data.errorCode).toBe("TICKET_ALREADY_IN_ACTIVE_BATCH");

    const nonexistent = await attachTicket(batch.batchId, "tkt-does-not-exist", USERS.tech1);
    expect(nonexistent.status).toBe(404);
    expect(nonexistent.data.errorCode).toBe("TICKET_NOT_FOUND");
  });

  it("handles concurrent attach operations with one consistent membership", async () => {
    const { customer, location } = await createCustomerWithLocation("BATRACE");
    const ticket = await createOperationalTicket(USERS.tech1, { vehicleId: "RACE-1" }, { customer, location });
    const batchA = await createBatchOk(USERS.tech1, {
      customerId: customer.customerId,
      workLocationId: location.workLocationId
    });
    const batchB = await createBatchOk(USERS.tech1, {
      customerId: customer.customerId,
      workLocationId: location.workLocationId
    });

    const [a, b] = await Promise.all([
      attachTicket(batchA.batchId, ticket.ticketId, USERS.tech1, 1),
      attachTicket(batchB.batchId, ticket.ticketId, USERS.tech1, 1)
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const active = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM mobilization_ticket_memberships WHERE ticket_id = ? AND ended_at IS NULL`
    )
      .bind(ticket.ticketId)
      .first();
    expect(active.total).toBe(1);

    // Same Ticket to same Batch concurrently using same expected version.
    const ticket2 = await createOperationalTicket(USERS.tech1, { vehicleId: "RACE-2" }, { customer, location });
    const batchC = await createBatchOk(USERS.tech1, {
      customerId: customer.customerId,
      workLocationId: location.workLocationId
    });
    const [c, d] = await Promise.all([
      attachTicket(batchC.batchId, ticket2.ticketId, USERS.tech1, 1),
      attachTicket(batchC.batchId, ticket2.ticketId, USERS.tech1, 1)
    ]);
    expect([c.status, d.status].sort()).toEqual([200, 409]);
    const active2 = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM mobilization_ticket_memberships WHERE ticket_id = ? AND ended_at IS NULL`
    )
      .bind(ticket2.ticketId)
      .first();
    expect(active2.total).toBe(1);
  });

  it("detaches unstarted Tickets with preserved history and blocks detach during active execution", async () => {
    const { ticket1, ticket2, batch } = await setupBatchScenario("BATDET");
    await attachTicket(batch.batchId, ticket1.ticketId, USERS.tech1);
    await attachTicket(batch.batchId, ticket2.ticketId, USERS.tech1);
    await claim(ticket1.ticketId, USERS.tech1);
    await claim(ticket2.ticketId, USERS.tech1);
    await start(ticket2.ticketId, USERS.tech1);

    let detail = await getBatch(batch.batchId);
    const activeExecutionBlocked = await detachTicket(batch.batchId, ticket2.ticketId, USERS.tech1, "NO_LONGER_NEEDED", detail.version);
    expect(activeExecutionBlocked.status).toBe(409);
    expect(activeExecutionBlocked.data.errorCode).toBe("EXECUTION_ACTIVE");

    // Claimed but unstarted Ticket can be detached; its claim stays with the owner.
    const detach = await detachTicket(batch.batchId, ticket1.ticketId, USERS.tech1, "REASSIGNED", detail.version);
    expect(detach.status).toBe(200);
    const ticketDetail = await getTicket(ticket1.ticketId);
    expect(ticketDetail.status).toBe("QUEUED");
    expect(ticketDetail.activeClaim.assignedTo).toBe(USERS.tech1.userId);

    detail = await getBatch(batch.batchId);
    expect(detail.activeMembers.map((m) => m.ticketId)).toEqual([ticket2.ticketId]);
    const historyRow = detail.memberships.find((m) => m.ticketId === ticket1.ticketId);
    expect(historyRow.endType).toBe("DETACHED");
    expect(historyRow.endReasonCode).toBe("REASSIGNED");
    expect(historyRow.endedBy).toBe(USERS.tech1.userId);

    const notMember = await detachTicket(batch.batchId, "tkt-missing", USERS.tech1);
    expect(notMember.status).toBe(404);
  });

  it("keeps one customer/location scope and history while rejecting cross-Batch moves after close", async () => {
    const { ticket1, ticket2, customer, location, batch } = await setupBatchScenario("BATHIST");
    await attachTicket(batch.batchId, ticket1.ticketId, USERS.tech1);
    await attachTicket(batch.batchId, ticket2.ticketId, USERS.tech1);
    const detail = await getBatch(batch.batchId);

    const startRes = await runBatchCommand(batch.batchId, "start", { departurePhotoRef: "dep.jpg" }, USERS.tech1, detail.version);
    expect(startRes.status).toBe(200);
    const retRes = await runBatchCommand(
      batch.batchId,
      "return",
      { returnPhotoRef: "ret.jpg" },
      USERS.tech1,
      startRes.data.entity.version
    );
    expect(retRes.status).toBe(200);
    const closeRes = await runBatchCommand(batch.batchId, "close", {}, USERS.tech1, retRes.data.entity.version);
    expect(closeRes.status).toBe(200);
    expect(closeRes.data.entity.status).toBe("CLOSED");

    const closed = await getBatch(batch.batchId);
    expect(closed.activeMembers.length).toBe(0);
    expect(closed.memberships.length).toBe(2);
    expect(closed.memberships.every((m) => m.endType === "BATCH_CLOSED")).toBe(true);
    const closedEvent = closed.events.find((e) => e.eventType === "CLOSED");
    expect(closedEvent.metadata.endedMembershipCount).toBe(2);

    const detachClosed = await detachTicket(batch.batchId, ticket1.ticketId, USERS.tech1);
    expect(detachClosed.status).toBe(409);

    // A later physical trip uses a new Batch; the Ticket is free to join it.
    const nextBatch = await createBatchOk(USERS.tech1, {
      customerId: customer.customerId,
      workLocationId: location.workLocationId
    });
    const reattach = await attachTicket(nextBatch.batchId, ticket1.ticketId, USERS.tech1);
    expect(reattach.status).toBe(200);
  });
});
