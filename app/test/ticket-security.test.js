import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  USERS,
  advanceToSubmitted,
  apiRequest,
  claim,
  commandBody,
  createCustomerWithLocation,
  createOperationalTicket,
  createReportTicket,
  getTicket,
  operationalPayload,
  runCommand,
  start,
  submitCompletion,
  verify
} from "./ticket-helpers.js";

describe("Task 02 Queue, History, Authorization & Security", () => {
  it("lists only actionable statuses in canonical queue order with fixed 10-row keyset pagination", async () => {
    const { customer, location } = await createCustomerWithLocation("QUEUE");
    const created = [];
    for (let i = 0; i < 12; i += 1) {
      const res = await createOperationalTicket(USERS.tech1, { vehicleId: `Q-${i}` }, { customer, location });
      created.push(res.ticketId);
    }

    // Put one Ticket into REVISION (it must sort first).
    const revTarget = await createOperationalTicket(USERS.tech1, { vehicleId: "Q-REV" }, { customer, location });
    await claim(revTarget.ticketId, USERS.tech1);
    await start(revTarget.ticketId, USERS.tech1);
    await submitCompletion(revTarget.ticketId, USERS.tech1, { evidenceRefs: ["rev.jpg"] });
    const returned = await verify(revTarget.ticketId, USERS.supervisor1, "RETURN", "WRONG_PARTS");
    expect(returned.status).toBe(200);

    // PENDING and AWAITING_VERIFICATION / CLOSED / CANCELLED behavior.
    const pendingTarget = await createOperationalTicket(USERS.tech1, { vehicleId: "Q-PEND" }, { customer, location });
    await claim(pendingTarget.ticketId, USERS.tech1);
    await start(pendingTarget.ticketId, USERS.tech1);
    const pd = await getTicket(pendingTarget.ticketId);
    const pendingRes = await runCommand(
      pendingTarget.ticketId,
      "pending",
      { reasonCode: "RAINING" },
      USERS.tech1,
      pd.version
    );
    expect(pendingRes.status).toBe(200);

    const cancelledTarget = await createOperationalTicket(USERS.tech1, { vehicleId: "Q-CANCEL" }, { customer, location });
    const cd = await getTicket(cancelledTarget.ticketId);
    await runCommand(cancelledTarget.ticketId, "cancel", { reason: "Queue exclusion" }, USERS.superuser, cd.version);

    const page1 = await apiRequest(`/api/v1/tickets?customerId=${customer.customerId}`, { actor: USERS.tech1 });
    expect(page1.status).toBe(200);
    expect(page1.data.pageSize).toBe(10);
    expect(page1.data.items.length).toBe(10);
    expect(page1.data.nextCursor).toBeTruthy();
    expect(page1.data.items[0].ticketId).toBe(revTarget.ticketId);
    expect(page1.data.items[0].status).toBe("REVISION");
    expect(page1.data.items.every((t) => ["REVISION", "QUEUED", "PENDING"].includes(t.status))).toBe(true);
    expect(page1.data.items.some((t) => t.ticketId === cancelledTarget.ticketId)).toBe(false);

    // Revision first, then created_at ascending, then ticket_id ascending.
    const rest = page1.data.items.slice(1);
    for (let i = 1; i < rest.length; i += 1) {
      const prev = rest[i - 1];
      const cur = rest[i];
      expect(prev.createdAt < cur.createdAt || (prev.createdAt === cur.createdAt && prev.ticketId < cur.ticketId)).toBe(
        true
      );
    }

    const page2 = await apiRequest(
      `/api/v1/tickets?customerId=${customer.customerId}&cursor=${encodeURIComponent(page1.data.nextCursor)}`,
      { actor: USERS.tech1 }
    );
    expect(page2.status).toBe(200);
    const allIds = [...page1.data.items, ...page2.data.items].map((t) => t.ticketId);
    expect(new Set(allIds).size).toBe(allIds.length);
    expect(allIds).toContain(revTarget.ticketId);
    expect(allIds).toContain(pendingTarget.ticketId);
    // 12 queued + revision + pending = 14 actionable; cancelled excluded.
    expect(allIds.length).toBe(14);

    // Queue rejects search / status / sort / unknown / duplicate parameters.
    for (const bad of [
      "q=abc",
      "status=QUEUED",
      "search=abc",
      "ticketType=INSTALLATION",
      "sort=oldest",
      "limit=100",
      "customerId=a&customerId=b"
    ]) {
      const res = await apiRequest(`/api/v1/tickets?${bad}`, { actor: USERS.tech1 });
      expect(res.status).toBe(400);
      expect(res.data.ok).toBe(false);
    }

    const badCursor = await apiRequest(`/api/v1/tickets?cursor=not-a-cursor`, { actor: USERS.tech1 });
    expect(badCursor.status).toBe(400);
    expect(badCursor.data.errorCode).toBe("CURSOR_INVALID");
  });

  it("supports Closed/History filters, search, pagination and My Work view", async () => {
    const { customer, location } = await createCustomerWithLocation("HIST");
    const t1 = await createOperationalTicket(USERS.tech1, { vehicleId: "HIST-VEH-ALPHA" }, { customer, location });
    await claim(t1.ticketId, USERS.tech1);
    await start(t1.ticketId, USERS.tech1);
    await submitCompletion(t1.ticketId, USERS.tech1, { evidenceRefs: ["h1.jpg"] });
    await verify(t1.ticketId, USERS.supervisor1, "APPROVE");

    const t2 = await createReportTicket(USERS.tech1, { reportTitle: "History Report Unique" }, { customer });
    const t2d = await getTicket(t2.ticketId);
    await runCommand(t2.ticketId, "cancel", { reason: "History cancel" }, USERS.superuser, t2d.version);

    const all = await apiRequest(`/api/v1/tickets/history?customerId=${customer.customerId}`, {
      actor: USERS.manager
    });
    expect(all.status).toBe(200);
    expect(all.data.total).toBe(2);
    expect(all.data.items.map((t) => t.status).sort()).toEqual(["CANCELLED", "CLOSED"]);

    const closed = await apiRequest(
      `/api/v1/tickets/history?customerId=${customer.customerId}&status=CLOSED&ticketType=INSTALLATION&q=HIST-VEH-ALPHA&limit=1&offset=0`,
      { actor: USERS.manager }
    );
    expect(closed.status).toBe(200);
    expect(closed.data.items.length).toBe(1);
    expect(closed.data.items[0].ticketId).toBe(t1.ticketId);
    expect(closed.data.nextOffset).toBeNull();

    const cancelled = await apiRequest(
      `/api/v1/tickets/history?customerId=${customer.customerId}&status=CANCELLED&ticketType=REPORT&q=History%20Report`,
      { actor: USERS.manager }
    );
    expect(cancelled.status).toBe(200);
    expect(cancelled.data.items.map((t) => t.ticketId)).toEqual([t2.ticketId]);

    // History validation and parameterized search safety.
    const badStatus = await apiRequest("/api/v1/tickets/history?status=QUEUED", { actor: USERS.manager });
    expect(badStatus.status).toBe(400);
    const injection = await apiRequest(
      `/api/v1/tickets/history?q=${encodeURIComponent("%' OR 1=1 --")}`,
      { actor: USERS.manager }
    );
    expect(injection.status).toBe(200);
    expect(injection.data.items).toEqual([]);
    expect(injection.text).not.toMatch(/SQLITE|SELECT|stack/i);

    // My Work shows only the actor's claimed/executing/verification Tickets.
    const mineTicket = await createOperationalTicket(USERS.tech2, {}, { customer, location });
    await claim(mineTicket.ticketId, USERS.tech2);
    const tech2Mine = await apiRequest("/api/v1/tickets/mine", { actor: USERS.tech2 });
    expect(tech2Mine.status).toBe(200);
    expect(tech2Mine.data.items.some((t) => t.ticketId === mineTicket.ticketId)).toBe(true);
    expect(tech2Mine.data.items.some((t) => t.ticketId === t1.ticketId)).toBe(false);

    const tech1Mine = await apiRequest("/api/v1/tickets/mine", { actor: USERS.tech1 });
    expect(tech1Mine.data.items.some((t) => t.ticketId === mineTicket.ticketId)).toBe(false);

    const checkerMine = await apiRequest("/api/v1/tickets/mine", { actor: USERS.supervisor1 });
    expect(checkerMine.status).toBe(200);
  });

  it("enforces role permissions on claim, execute, verify and cancel", async () => {
    const created = await createOperationalTicket(USERS.tech1);
    const ticketId = created.ticketId;
    const v1 = (await getTicket(ticketId)).version;

    const managerClaim = await runCommand(ticketId, "claim", {}, USERS.manager, v1);
    expect(managerClaim.status).toBe(403);
    expect(managerClaim.data.errorCode).toBe("FORBIDDEN");

    // Supervisor can claim a Ticket where they are not the selected verifier.
    const supClaim = await runCommand(ticketId, "claim", {}, USERS.supervisor2, v1);
    expect(supClaim.status).toBe(200);
    const supStart = await start(ticketId, USERS.supervisor2);
    expect(supStart.status).toBe(200);
    expect((await submitCompletion(ticketId, USERS.supervisor2, { evidenceRefs: ["sup.jpg"] })).status).toBe(200);

    // Technician and Manager cannot verify.
    const techVerify = await verify(ticketId, USERS.tech1, "APPROVE");
    expect(techVerify.status).toBe(403);
    const managerVerify = await verify(ticketId, USERS.manager, "APPROVE");
    expect(managerVerify.status).toBe(403);

    // The selected Supervisor verifier cannot claim/execute their own verification Ticket.
    const supCreated = await createOperationalTicket(USERS.tech1, {}, await createCustomerWithLocation("SUPC"));
    const supCreatedDetail = await getTicket(supCreated.ticketId);
    const selfClaim = await runCommand(supCreated.ticketId, "claim", {}, USERS.supervisor1, supCreatedDetail.version);
    expect(selfClaim.status).toBe(403);
    expect(selfClaim.data.errorCode).toBe("VERIFIER_FORBIDDEN");

    // Cancellation role guard: tech, manager, supervisor denied; superuser allowed.
    const tCancel = await createOperationalTicket(USERS.tech1);
    const tv = (await getTicket(tCancel.ticketId)).version;
    for (const actor of [USERS.tech1, USERS.manager, USERS.supervisor1]) {
      const res = await runCommand(tCancel.ticketId, "cancel", { reason: "Denied" }, actor, tv);
      expect(res.status).toBe(403);
    }
    const superCancel = await runCommand(tCancel.ticketId, "cancel", { reason: "Superuser cancel" }, USERS.superuser, tv);
    expect(superCancel.status).toBe(200);

    // Read access is authenticated; unauthenticated requests fail closed with flat error.
    const unauth = await apiRequest(`/api/v1/tickets/${ticketId}`, {
      headers: { "Content-Type": "application/json" }
    });
    expect(unauth.status).toBe(401);
    expect(unauth.data.ok).toBe(false);
    expect(unauth.data.errorCode).toBe("UNAUTHENTICATED");
    expect(unauth.data.preserveLocalPayload).toBe(false);

    const strict = await apiRequest("/api/v1/tickets", {
      actor: USERS.superuser,
      runtimeEnv: { ...env, ENVIRONMENT: "production", ALLOW_DEV_AUTH_ADAPTER: "false" }
    });
    expect(strict.status).toBe(401);
    expect(strict.data.errorCode).toBe("UNAUTHENTICATED");

    const supervisors = await apiRequest("/api/v1/supervisors", { actor: USERS.tech1 });
    expect(supervisors.status).toBe(200);
    expect(supervisors.data.items.some((s) => s.userId === USERS.supervisor1.userId)).toBe(true);

    const meTech = await apiRequest("/api/v1/me", { actor: USERS.tech1 });
    expect(meTech.data.ticketCapabilities.canClaimTicket).toBe(true);
    expect(meTech.data.ticketCapabilities.canVerifyTicket).toBe(false);
    const meManager = await apiRequest("/api/v1/me", { actor: USERS.manager });
    expect(meManager.data.ticketCapabilities.canClaimTicket).toBe(false);
    expect(meManager.data.ticketCapabilities.canCreateTicket).toBe(true);
    const meSuper = await apiRequest("/api/v1/me", { actor: USERS.superuser });
    expect(meSuper.data.ticketCapabilities.canCancelTicket).toBe(true);
  });

  it("prevents IDOR, unauthorized state transitions, stale overwrite and duplicate command reuse", async () => {
    const created = await createOperationalTicket(USERS.tech1);
    const ticketId = created.ticketId;
    await claim(ticketId, USERS.tech1);
    await start(ticketId, USERS.tech1);
    const detail = await getTicket(ticketId);

    // Another authenticated user cannot submit progress/completion or release.
    for (const action of ["pending", "completion"]) {
      const payload = action === "pending" ? { reasonCode: "RAINING" } : { evidenceRefs: ["x.jpg"] };
      const res = await runCommand(ticketId, action, payload, USERS.tech2, detail.version);
      expect(res.status).toBe(403);
      expect(res.data.errorCode).toBe("CLAIM_NOT_OWNED");
    }
    const otherRelease = await runCommand(
      ticketId,
      "release",
      { reasonCode: "HIJACK" },
      USERS.tech2,
      detail.version
    );
    expect(otherRelease.status).toBe(403);

    // Unauthorized transition: verification before completion.
    const earlyVerify = await verify(ticketId, USERS.supervisor1, "APPROVE");
    expect(earlyVerify.status).toBe(409);
    expect(earlyVerify.data.errorCode).toBe("INVALID_STATE_TRANSITION");

    // Stale version conflict exposes canonical state and preserves local payload instruction.
    const stale = await runCommand(
      ticketId,
      "completion",
      { evidenceRefs: ["x.jpg"] },
      USERS.tech1,
      detail.version - 1
    );
    expect(stale.status).toBe(409);
    expect(stale.data.errorCode).toBe("STALE_VERSION");
    expect(stale.data.preserveLocalPayload).toBe(true);
    expect(stale.data.canonical).toEqual({ entityId: ticketId, version: detail.version, status: "IN_PROGRESS" });

    // Same commandId from a different actor is rejected, not replayed.
    const commandId = crypto.randomUUID();
    const v = detail.version;
    const first = await apiRequest(`/api/v1/tickets/${ticketId}/pending`, {
      method: "POST",
      actor: USERS.tech1,
      body: { commandId, schemaVersion: 1, expectedVersion: v, payload: { reasonCode: "RAINING" } }
    });
    expect(first.status).toBe(200);
    const otherActor = await apiRequest(`/api/v1/tickets/${ticketId}/pending`, {
      method: "POST",
      actor: USERS.tech2,
      body: { commandId, schemaVersion: 1, expectedVersion: v, payload: { reasonCode: "RAINING" } }
    });
    expect(otherActor.status).toBe(409);
    expect(otherActor.data.errorCode).toBe("IDEMPOTENCY_KEY_REUSED");

    // SQL-injection-shaped IDs and search values are treated as data, never SQL.
    const injectionId = encodeURIComponent("' OR 1=1 --");
    const badTicket = await apiRequest(`/api/v1/tickets/${injectionId}`, { actor: USERS.superuser });
    expect(badTicket.status).toBe(404);
    expect(badTicket.data.errorCode).toBe("TICKET_NOT_FOUND");
    expect(badTicket.text).not.toMatch(/SQLITE|SELECT|stack/i);

    const badHistory = await apiRequest(
      `/api/v1/tickets/history?customerId=${encodeURIComponent("' OR '1'='1")}&q=${encodeURIComponent("' OR 1=1 --")}`,
      { actor: USERS.superuser }
    );
    expect(badHistory.status).toBe(200);
    expect(badHistory.data.items).toEqual([]);

    // No hard-delete endpoint; DB triggers protect history.
    const del = await apiRequest(`/api/v1/tickets/${ticketId}`, { method: "DELETE", actor: USERS.superuser });
    expect(del.status).toBe(405);
    expect(del.data.errorCode).toBe("TICKET_HARD_DELETE_FORBIDDEN");
    await expect(env.DB.prepare(`DELETE FROM tickets WHERE ticket_id = ?`).bind(ticketId).run()).rejects.toThrow(
      /TICKET_HARD_DELETE_FORBIDDEN/
    );
    await expect(
      env.DB.prepare(`UPDATE tickets SET ticket_ref = 'TPB-TKT-1999-000001' WHERE ticket_id = ?`).bind(ticketId).run()
    ).rejects.toThrow(/TICKET_REF_IMMUTABLE/);
    await expect(env.DB.prepare(`DELETE FROM ticket_events WHERE ticket_id = ?`).bind(ticketId).run()).rejects.toThrow(
      /TICKET_EVENT_IMMUTABLE/
    );
  });

  it("blocks closed and cancelled tickets from further lifecycle progress", async () => {
    const closedId = await advanceToSubmitted(USERS.tech1);
    const closed = await verify(closedId, USERS.supervisor1, "APPROVE");
    expect(closed.data.entity.status).toBe("CLOSED");
    const closedDetail = await getTicket(closedId);

    const cancelledTicket = await createOperationalTicket(USERS.tech1);
    const cDetail = await getTicket(cancelledTicket.ticketId);
    await runCommand(cancelledTicket.ticketId, "cancel", { reason: "Terminal test" }, USERS.superuser, cDetail.version);
    const cancelledDetail = await getTicket(cancelledTicket.ticketId);

    for (const [id, detail] of [
      [closedId, closedDetail],
      [cancelledTicket.ticketId, cancelledDetail]
    ]) {
      const attempts = [
        await runCommand(id, "claim", {}, USERS.tech1, detail.version),
        await runCommand(id, "start", {}, USERS.tech1, detail.version),
        await runCommand(id, "pending", { reasonCode: "RAINING" }, USERS.tech1, detail.version),
        await runCommand(id, "completion", { evidenceRefs: ["x.jpg"] }, USERS.tech1, detail.version),
        await runCommand(id, "cancel-request", { reason: "Late request" }, USERS.tech1, detail.version)
      ];
      for (const res of attempts) {
        expect([403, 409]).toContain(res.status);
        expect(res.data.ok).toBe(false);
      }
    }
  });

  it("validates command envelope shape and schemaVersion strictly", async () => {
    const { customer, location } = await createCustomerWithLocation("ENV");
    const payload = operationalPayload(customer, location);

    const missingId = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: { schemaVersion: 1, payload }
    });
    expect(missingId.status).toBe(400);
    expect(missingId.data.errorCode).toBe("VALIDATION_ERROR");

    const wrongSchema = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(payload, { commandId: "cmd-schema-test" })
    });
    expect(wrongSchema.status).toBe(201);

    const schema2 = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: { commandId: "cmd-schema-2", schemaVersion: 2, payload }
    });
    expect(schema2.status).toBe(400);

    const badJson = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: "{bad json"
    });
    expect(badJson.status).toBe(400);
    expect(badJson.data.ok).toBe(false);
    expect(badJson.text).not.toMatch(/stack|SQLITE/i);

    const created = await createOperationalTicket(USERS.tech1);
    const noExpected = await apiRequest(`/api/v1/tickets/${created.ticketId}/claim`, {
      method: "POST",
      actor: USERS.tech1,
      body: { commandId: crypto.randomUUID(), schemaVersion: 1, payload: {} }
    });
    expect(noExpected.status).toBe(400);
    expect(noExpected.data.errorCode).toBe("VALIDATION_ERROR");

    const unknownPayload = await apiRequest(`/api/v1/tickets/${created.ticketId}/claim`, {
      method: "POST",
      actor: USERS.tech1,
      body: {
        commandId: crypto.randomUUID(),
        schemaVersion: 1,
        expectedVersion: 1,
        payload: { status: "CLOSED" }
      }
    });
    expect(unknownPayload.status).toBe(400);
  });
});
