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
  runBatchCommand,
  setupBatchScenario
} from "./batch-helpers.js";
import {
  claim,
  getTicket,
  start,
  submitCompletion,
  verify
} from "./ticket-helpers.js";

describe("Task 03 Batch Authorization, Validation & Ticket Regression", () => {
  it("enforces role and PIC boundaries for every Batch action while allowing scoped read-only viewing", async () => {
    const { customer, location, ticket1 } = await createCustomerWithLocation("BATAUTH").then(async (ctx) => {
      const t1 = await createOperationalTicket(USERS.tech1, { vehicleId: "AUTH-V1" }, ctx);
      const t2 = await createOperationalTicket(USERS.tech1, { vehicleId: "AUTH-V2" }, ctx);
      return { ...ctx, ticket1: t1, ticket2: t2 };
    });
    const batch = await createBatchOk(USERS.tech1, {
      customerId: customer.customerId,
      workLocationId: location.workLocationId
    });

    // Every authenticated role can view the Batch list, detail, and suggestions.
    for (const actor of [USERS.tech1, USERS.supervisor1, USERS.manager, USERS.superuser]) {
      const list = await apiRequest("/api/v1/mobilization-batches", { actor });
      expect(list.status).toBe(200);
      const detail = await apiRequest(`/api/v1/mobilization-batches/${batch.batchId}`, { actor });
      expect(detail.status).toBe(200);
      const sugg = await apiRequest(
        `/api/v1/mobilization-batches/suggestions?ticketId=${encodeURIComponent(ticket1.ticketId)}`,
        { actor }
      );
      expect(sugg.status).toBe(200);
    }

    // Supervisor and PIC see open-state actions; Manager sees none.
    const supOpen = await apiRequest(`/api/v1/mobilization-batches/${batch.batchId}`, { actor: USERS.supervisor1 });
    expect(supOpen.data.data.allowedActions).toEqual(
      expect.arrayContaining(["ADD_TICKET", "START", "REASSIGN_PIC"])
    );
    expect(supOpen.data.data.allowedActions).not.toContain("CANCEL");
    const superOpen = await apiRequest(`/api/v1/mobilization-batches/${batch.batchId}`, { actor: USERS.superuser });
    expect(superOpen.data.data.allowedActions).toEqual(expect.arrayContaining(["CANCEL", "REASSIGN_PIC"]));
    const managerOpen = await apiRequest(`/api/v1/mobilization-batches/${batch.batchId}`, { actor: USERS.manager });
    expect(managerOpen.data.data.allowedActions).toEqual([]);

    // Manager is view-only for all mutations.
    let detail = await getBatch(batch.batchId);
    const managerAttach = await attachTicket(batch.batchId, ticket1.ticketId, USERS.manager);
    expect(managerAttach.status).toBe(403);
    const managerStart = await runBatchCommand(
      batch.batchId,
      "start",
      { departurePhotoRef: "d.jpg" },
      USERS.manager,
      detail.version
    );
    expect(managerStart.status).toBe(403);
    const managerPic = await runBatchCommand(
      batch.batchId,
      "pic",
      { picUserId: USERS.tech2.userId },
      USERS.manager,
      detail.version
    );
    expect(managerPic.status).toBe(403);

    // Another Technician (not PIC) cannot modify the Batch.
    const otherTechAttach = await attachTicket(batch.batchId, ticket1.ticketId, USERS.tech2);
    expect(otherTechAttach.status).toBe(403);
    expect(otherTechAttach.data.errorCode).toBe("BATCH_MODIFY_FORBIDDEN");
    const otherTechStart = await runBatchCommand(
      batch.batchId,
      "start",
      { departurePhotoRef: "d.jpg" },
      USERS.tech2,
      detail.version
    );
    expect(otherTechStart.status).toBe(403);

    // PIC Technician can add, start, return, close.
    const add = await attachTicket(batch.batchId, ticket1.ticketId, USERS.tech1);
    expect(add.status).toBe(200);
    const startRes = await runBatchCommand(
      batch.batchId,
      "start",
      { departurePhotoRef: "d.jpg" },
      USERS.tech1,
      add.data.entity.version
    );
    expect(startRes.status).toBe(200);

    // Non-PIC Technician still cannot return or close.
    const otherTechReturn = await runBatchCommand(
      batch.batchId,
      "return",
      { returnPhotoRef: "r.jpg" },
      USERS.tech2,
      startRes.data.entity.version
    );
    expect(otherTechReturn.status).toBe(403);
    const otherTechClose = await runBatchCommand(batch.batchId, "close", {}, USERS.tech2, startRes.data.entity.version);
    expect(otherTechClose.status).toBe(403);

    const returnRes = await runBatchCommand(
      batch.batchId,
      "return",
      { returnPhotoRef: "r.jpg" },
      USERS.tech1,
      startRes.data.entity.version
    );
    expect(returnRes.status).toBe(200);

    // Supervisor may close a RETURNING Batch.
    detail = await getBatch(batch.batchId);
    const supClose = await runBatchCommand(batch.batchId, "close", {}, USERS.supervisor1, detail.version);
    expect(supClose.status).toBe(200);

    // Detail allowedActions reflects role/state for closed Batch.
    const managerView = await apiRequest(`/api/v1/mobilization-batches/${batch.batchId}`, { actor: USERS.manager });
    expect(managerView.data.data.allowedActions).toEqual([]);
    const supView = await apiRequest(`/api/v1/mobilization-batches/${batch.batchId}`, { actor: USERS.supervisor1 });
    expect(supView.data.data.allowedActions).toEqual([]);
  });

  it("denies anonymous access, malformed envelopes and invalid query parameters with flat errors", async () => {
    const { batch } = await setupBatchScenario("BATVAL");

    const unauthList = await apiRequest("/api/v1/mobilization-batches", {
      headers: { "Content-Type": "application/json" },
      actor: { userId: "ignored", role: "SUPERUSER" },
      runtimeEnv: { ...env, ENVIRONMENT: "production", ALLOW_DEV_AUTH_ADAPTER: "false" }
    });
    expect(unauthList.status).toBe(401);
    expect(unauthList.data.ok).toBe(false);
    expect(unauthList.data.errorCode).toBe("UNAUTHENTICATED");
    expect(unauthList.data.preserveLocalPayload).toBe(false);

    const badEnvelope = await apiRequest(`/api/v1/mobilization-batches/${batch.batchId}/start`, {
      method: "POST",
      actor: USERS.tech1,
      body: { schemaVersion: 1, payload: { departurePhotoRef: "d.jpg" } }
    });
    expect(badEnvelope.status).toBe(400);
    expect(badEnvelope.data.ok).toBe(false);
    expect(badEnvelope.data.errorCode).toBe("VALIDATION_ERROR");

    const missingVersion = await apiRequest(`/api/v1/mobilization-batches/${batch.batchId}/start`, {
      method: "POST",
      actor: USERS.tech1,
      body: { commandId: crypto.randomUUID(), schemaVersion: 1, payload: { departurePhotoRef: "d.jpg" } }
    });
    expect(missingVersion.status).toBe(400);

    const badJson = await apiRequest("/api/v1/mobilization-batches", {
      method: "POST",
      actor: USERS.tech1,
      headers: { "Content-Type": "application/json", "X-Dev-User-Id": USERS.tech1.userId, "X-Dev-User-Role": USERS.tech1.role },
      body: "{bad json"
    });
    expect(badJson.status).toBe(400);

    const unknownParam = await apiRequest("/api/v1/mobilization-batches?q=test", { actor: USERS.tech1 });
    expect(unknownParam.status).toBe(400);
    const duplicateParam = await apiRequest("/api/v1/mobilization-batches?status=OPEN&status=CLOSED", {
      actor: USERS.tech1
    });
    expect(duplicateParam.status).toBe(400);
    const badStatus = await apiRequest("/api/v1/mobilization-batches?status=UNKNOWN", { actor: USERS.tech1 });
    expect(badStatus.status).toBe(400);
    const injectionStatus = await apiRequest(
      `/api/v1/mobilization-batches?status=${encodeURIComponent("OPEN' OR 1=1 --")}`,
      { actor: USERS.tech1 }
    );
    expect(injectionStatus.status).toBe(400);
    expect(JSON.stringify(injectionStatus.data)).not.toMatch(/SQL|SELECT|stack/i);

    const badLimit = await apiRequest("/api/v1/mobilization-batches?limit=999", { actor: USERS.tech1 });
    expect(badLimit.status).toBe(400);

    const bothSuggestionParams = await apiRequest(
      `/api/v1/mobilization-batches/suggestions?ticketId=x&batchId=${batch.batchId}`,
      { actor: USERS.tech1 }
    );
    expect(bothSuggestionParams.status).toBe(400);

    const wrongMethod = await apiRequest(`/api/v1/mobilization-batches/${batch.batchId}/tickets`, {
      method: "PUT",
      actor: USERS.tech1
    });
    expect(wrongMethod.status).toBe(405);
  });

  it("handles nonexistent resources, IDOR-shaped IDs and stale updates safely without leaking internals", async () => {
    const { batch, ticket1 } = await setupBatchScenario("BAT404");

    const missingGet = await apiRequest("/api/v1/mobilization-batches/bat-does-not-exist", { actor: USERS.tech1 });
    expect(missingGet.status).toBe(404);
    expect(missingGet.data.errorCode).toBe("BATCH_NOT_FOUND");
    expect(JSON.stringify(missingGet.data)).not.toMatch(/SQL|SELECT|stack/i);

    const missingStart = await runBatchCommand(
      "bat-does-not-exist",
      "start",
      { departurePhotoRef: "d.jpg" },
      USERS.superuser,
      1
    );
    expect(missingStart.status).toBe(404);
    expect(missingStart.data.errorCode).toBe("BATCH_NOT_FOUND");

    const missingAttach = await attachTicket(batch.batchId, "tkt-does-not-exist", USERS.tech1);
    expect(missingAttach.status).toBe(404);
    expect(missingAttach.data.errorCode).toBe("TICKET_NOT_FOUND");

    const missingSuggestions = await apiRequest("/api/v1/mobilization-batches/suggestions?ticketId=tkt-missing", {
      actor: USERS.tech1
    });
    expect(missingSuggestions.status).toBe(404);

    const injectionId = "'; DROP TABLE mobilization_batches; --";
    const injectionDetail = await apiRequest(`/api/v1/mobilization-batches/${encodeURIComponent(injectionId)}`, {
      actor: USERS.superuser
    });
    expect(injectionDetail.status).toBe(404);

    const report = await apiRequest(`/api/v1/mobilization-batches/suggestions?ticketId=${encodeURIComponent("tkt-missing")}`, {
      actor: USERS.tech1
    });
    expect(report.status).toBe(404);

    const stale = await runBatchCommand(
      batch.batchId,
      "start",
      { departurePhotoRef: "d.jpg" },
      USERS.tech1,
      batch.version + 10
    );
    expect(stale.status).toBe(409);
    expect(stale.data.errorCode).toBe("STALE_VERSION");
    expect(stale.data.preserveLocalPayload).toBe(true);
    expect(stale.data.canonical.entityType).toBe("MOBILIZATION_BATCH");
    expect(stale.data.canonical.entityId).toBe(batch.batchId);

    const doesNotExist = await apiRequest("/api/v1/unknown-route", { actor: USERS.superuser });
    expect(doesNotExist.status).toBe(404);
  });

  it("rejects non-Superuser cancellation and protects Ticket lifecycle while attached to a Batch", async () => {
    const { customer, location, ticket1, ticket2, batch } = await setupBatchScenario("BATTKTREG");
    await attachTicket(batch.batchId, ticket1.ticketId, USERS.tech1);
    await attachTicket(batch.batchId, ticket2.ticketId, USERS.tech1);

    // Ticket lifecycle works normally with active Batch membership.
    expect((await claim(ticket1.ticketId, USERS.tech1)).status).toBe(200);
    expect((await start(ticket1.ticketId, USERS.tech1)).status).toBe(200);
    let detail = await getBatch(batch.batchId);
    const startBatchRes = await runBatchCommand(batch.batchId, "start", { departurePhotoRef: "d.jpg" }, USERS.tech1, detail.version);
    expect(startBatchRes.status).toBe(200);
    const retRes = await runBatchCommand(
      batch.batchId,
      "return",
      { returnPhotoRef: "r.jpg" },
      USERS.tech1,
      startBatchRes.data.entity.version
    );
    expect(retRes.status).toBe(200);

    // Active Ticket execution blocks close while Ticket work continues.
    const closeBlocked = await runBatchCommand(batch.batchId, "close", {}, USERS.tech1, retRes.data.entity.version);
    expect(closeBlocked.status).toBe(409);

    // Completion ends execution/claim and moves Ticket to AWAITING_VERIFICATION.
    const completion = await submitCompletion(ticket1.ticketId, USERS.tech1, { evidenceRefs: ["handover.jpg"] });
    expect(completion.status).toBe(200);
    expect(completion.data.entity.status).toBe("AWAITING_VERIFICATION");

    // Detach of ticket2 (unstarted, unclaimed) is allowed, then Batch closes.
    detail = await getBatch(batch.batchId);
    const detach = await detachTicket(batch.batchId, ticket2.ticketId, USERS.tech1, "NOT_NEEDED", detail.version);
    expect(detach.status).toBe(200);
    const close = await runBatchCommand(batch.batchId, "close", {}, USERS.tech1, detach.data.entity.version);
    expect(close.status).toBe(200);

    // Ticket verification remains available after Batch close and closes only the Ticket.
    const verified = await verify(ticket1.ticketId, USERS.supervisor1, "APPROVE");
    expect(verified.status).toBe(200);
    expect(verified.data.entity.status).toBe("CLOSED");
    const ticketAfter = await getTicket(ticket1.ticketId);
    expect(ticketAfter.status).toBe("CLOSED");
    const batchAfter = await getBatch(batch.batchId);
    expect(batchAfter.status).toBe("CLOSED");

    // Ticket cancellation remains Superuser-only even when a Ticket was in a Batch.
    const { ticket1: t3, batch: batch2 } = await setupBatchScenario("BATTCANCEL");
    await attachTicket(batch2.batchId, t3.ticketId, USERS.tech1);
    let b2 = await getBatch(batch2.batchId);
    const techCancel = await apiRequest(`/api/v1/tickets/${t3.ticketId}/cancel`, {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody({ reason: "Try" }, { expectedVersion: (await getTicket(t3.ticketId)).version })
    });
    expect(techCancel.status).toBe(403);
    // Cancel Batch does not cancel the Ticket.
    const cancelBatch = await runBatchCommand(
      batch2.batchId,
      "cancel",
      { reason: "Synthetic trip cancel" },
      USERS.superuser,
      b2.version
    );
    expect(cancelBatch.status).toBe(200);
    expect((await getTicket(t3.ticketId)).status).toBe("QUEUED");
  });

  it("exposes Batch capabilities on /me and keeps Batch reference numbering independent of Ticket numbering", async () => {
    const meTech = await apiRequest("/api/v1/me", { actor: USERS.tech1 });
    expect(meTech.data.batchCapabilities.canCreateBatch).toBe(true);
    expect(meTech.data.batchCapabilities.canCancelBatch).toBe(false);
    expect(meTech.data.batchCapabilities.canReassignPic).toBe(false);
    const meManager = await apiRequest("/api/v1/me", { actor: USERS.manager });
    expect(meManager.data.batchCapabilities.canCreateBatch).toBe(false);
    expect(meManager.data.batchCapabilities.canViewBatches).toBe(true);
    const meSuper = await apiRequest("/api/v1/me", { actor: USERS.superuser });
    expect(meSuper.data.batchCapabilities.canCancelBatch).toBe(true);
    expect(meSuper.data.batchCapabilities.canReassignPic).toBe(true);

    const { customer, location } = await createCustomerWithLocation("BATNUM");
    const ticket = await createOperationalTicket(USERS.tech1, {}, { customer, location });
    const batch = await createBatchOk(USERS.tech1, {
      customerId: customer.customerId,
      workLocationId: location.workLocationId
    });
    expect(ticket.entity.ticketRef).toMatch(/^TPB-TKT-/);
    expect(batch.entity.batchRef).toMatch(/^TPB-BAT-/);
    const ticketCount = await env.DB.prepare(`SELECT COUNT(*) AS total FROM tickets`).first();
    const batchCount = await env.DB.prepare(`SELECT COUNT(*) AS total FROM mobilization_batches`).first();
    expect(ticketCount.total).toBeGreaterThan(0);
    expect(batchCount.total).toBeGreaterThan(0);
  });
});
