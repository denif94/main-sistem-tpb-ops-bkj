import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { generateId, nowUtcMs } from "../src/lib/ids.js";
import {
  apiRequest,
  commandBody,
  createBatchAs,
  createCustomerAs,
  createLocationAs,
  createTicketAs,
  insertUser,
  loginOk,
  uniqueName
} from "./auth-helpers.js";

let ctx;

async function cancelTicketAs(cookie, ticketId, reason) {
  const res = await apiRequest(`/api/v1/tickets/${ticketId}/cancel`, {
    method: "POST",
    cookie,
    body: commandBody({ reason }, { expectedVersion: 1 })
  });
  if (res.status !== 200) throw new Error(`cancel failed: ${res.status} ${res.text}`);
  return res.data;
}

describe("Task 04 Location Scope Enforcement", () => {
  beforeAll(async () => {
    const suName = uniqueName("scope-su");
    const su = await insertUser({ username: suName, role: "SUPERUSER", password: "SuperPass123" });
    const suSession = await loginOk(suName, "SuperPass123");
    const suCookie = suSession.cookie;

    const customerA = await createCustomerAs(suCookie, "SCOPE-A");
    const locA1 = await createLocationAs(suCookie, customerA.customerId, "A1");
    const locA2 = await createLocationAs(suCookie, customerA.customerId, "A2");
    const customerB = await createCustomerAs(suCookie, "SCOPE-B");
    const locB1 = await createLocationAs(suCookie, customerB.customerId, "B1");

    const techName = uniqueName("scope-tech");
    const tech = await insertUser({
      username: techName,
      role: "TECHNICIAN",
      password: "Password123",
      locationIds: [locA1.workLocationId]
    });
    const supName = uniqueName("scope-sup");
    const supervisor = await insertUser({
      username: supName,
      role: "SUPERVISOR",
      password: "Password123",
      locationIds: [locA1.workLocationId]
    });
    const mgrName = uniqueName("scope-mgr");
    const manager = await insertUser({
      username: mgrName,
      role: "MANAGER",
      password: "Password123",
      locationIds: [locA1.workLocationId]
    });

    const techSession = await loginOk(techName, "Password123");
    const supervisorSession = await loginOk(supName, "Password123");
    const managerSession = await loginOk(mgrName, "Password123");

    const verifier = supervisor.userId;
    const tA1 = await createTicketAs(suCookie, {
      customerId: customerA.customerId,
      workLocationId: locA1.workLocationId,
      verifierUserId: verifier,
      overrides: { vehicleId: "SCOPE-A1-VEH", summary: "Scoped ticket A1" }
    });
    const tA2 = await createTicketAs(suCookie, {
      customerId: customerA.customerId,
      workLocationId: locA2.workLocationId,
      verifierUserId: verifier,
      overrides: { vehicleId: "SCOPE-A2-VEH", summary: "Scoped ticket A2" }
    });
    const tB1 = await createTicketAs(suCookie, {
      customerId: customerB.customerId,
      workLocationId: locB1.workLocationId,
      verifierUserId: verifier,
      overrides: { vehicleId: "SCOPE-B1-VEH", summary: "Scoped ticket B1" }
    });
    const tA2c = await createTicketAs(suCookie, {
      customerId: customerA.customerId,
      workLocationId: locA2.workLocationId,
      verifierUserId: verifier,
      overrides: { vehicleId: "SCOPE-A2-C", summary: "Scoped cancelled A2" }
    });
    const tB1c = await createTicketAs(suCookie, {
      customerId: customerB.customerId,
      workLocationId: locB1.workLocationId,
      verifierUserId: verifier,
      overrides: { vehicleId: "SCOPE-B1-C", summary: "Scoped cancelled B1" }
    });
    await cancelTicketAs(suCookie, tA2c.ticketId, "Synthetic cancel A2");
    await cancelTicketAs(suCookie, tB1c.ticketId, "Synthetic cancel B1");

    // Report Tickets are scoped by Customer scope (any assigned location under that Customer).
    const reportA = await apiRequest("/api/v1/tickets", {
      method: "POST",
      cookie: suCookie,
      body: commandBody({
        ticketKind: "REPORT",
        customerId: customerA.customerId,
        reportTitle: "Synthetic Report A",
        reportingCategory: "DAILY",
        reportingPeriod: { startDate: "2026-12-24", endDate: "2026-12-24" },
        summary: "Scoped report A",
        verifierUserId: verifier
      })
    });
    const reportB = await apiRequest("/api/v1/tickets", {
      method: "POST",
      cookie: suCookie,
      body: commandBody({
        ticketKind: "REPORT",
        customerId: customerB.customerId,
        reportTitle: "Synthetic Report B",
        reportingCategory: "DAILY",
        reportingPeriod: { startDate: "2026-12-24", endDate: "2026-12-24" },
        summary: "Scoped report B",
        verifierUserId: verifier
      })
    });
    if (reportA.status !== 201 || reportB.status !== 201) {
      throw new Error(`report create failed: ${reportA.status}/${reportB.status}`);
    }

    const bA1 = await createBatchAs(suCookie, {
      customerId: customerA.customerId,
      workLocationId: locA1.workLocationId
    });
    const bB1 = await createBatchAs(suCookie, {
      customerId: customerB.customerId,
      workLocationId: locB1.workLocationId
    });

    // User with an expired scope must lose access.
    const expiredName = uniqueName("scope-expired");
    const expiredUser = await insertUser({ username: expiredName, role: "TECHNICIAN", password: "Password123" });
    const now = nowUtcMs();
    await env.DB.prepare(
      `INSERT INTO user_location_scopes (
         scope_id, user_id, work_location_id, valid_from, valid_until, status,
         granted_by, reason_code, version, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, 'EXPIRED_TEST', 1, ?, ?)`
    )
      .bind(generateId("scope"), expiredUser.userId, locA1.workLocationId, now - 20000, now - 10000, su.userId, now, now)
      .run();
    const expiredSession = await loginOk(expiredName, "Password123");

    ctx = {
      superuser: { ...su, cookie: suCookie },
      customerA,
      customerB,
      locA1,
      locA2,
      locB1,
      tech: { ...tech, cookie: techSession.cookie },
      supervisor: { ...supervisor, cookie: supervisorSession.cookie },
      manager: { ...manager, cookie: managerSession.cookie },
      expired: { ...expiredUser, cookie: expiredSession.cookie },
      tA1,
      tA2,
      tB1,
      tA2c,
      tB1c,
      reportA: { ticketId: reportA.data.entity.id },
      reportB: { ticketId: reportB.data.entity.id },
      bA1,
      bB1
    };
  });

  it("allows assigned-location access and hides out-of-scope records on reads, search, pagination and IDOR", async () => {
    const { tech, customerA, customerB, locA1, locA2, locB1, tA1, tA2, tB1, reportA, reportB, bA1, bB1 } = ctx;

    const customers = await apiRequest("/api/v1/customers", { cookie: tech.cookie });
    expect(customers.status).toBe(200);
    expect(customers.data.items.map((c) => c.customerId)).toEqual([customerA.customerId]);
    const searchB = await apiRequest(`/api/v1/customers?q=${encodeURIComponent(customerB.customerName)}`, {
      cookie: tech.cookie
    });
    expect(searchB.data.items).toHaveLength(0);

    const custA = await apiRequest(`/api/v1/customers/${customerA.customerId}`, { cookie: tech.cookie });
    expect(custA.status).toBe(200);
    expect(custA.data.data.workLocations.map((l) => l.workLocationId)).toEqual([locA1.workLocationId]);
    const custB = await apiRequest(`/api/v1/customers/${customerB.customerId}`, { cookie: tech.cookie });
    expect(custB.status).toBe(404);
    expect(custB.data.error.code).toBe("CUSTOMER_NOT_FOUND");

    const locsA = await apiRequest(`/api/v1/customers/${customerA.customerId}/locations`, { cookie: tech.cookie });
    expect(locsA.status).toBe(200);
    expect(locsA.data.items.map((l) => l.workLocationId)).toEqual([locA1.workLocationId]);
    const locA1Res = await apiRequest(`/api/v1/locations/${locA1.workLocationId}`, { cookie: tech.cookie });
    expect(locA1Res.status).toBe(200);
    const locA2Res = await apiRequest(`/api/v1/locations/${locA2.workLocationId}`, { cookie: tech.cookie });
    expect(locA2Res.status).toBe(404);
    const locB1Res = await apiRequest(`/api/v1/locations/${locB1.workLocationId}`, { cookie: tech.cookie });
    expect(locB1Res.status).toBe(404);

    const queue = await apiRequest("/api/v1/tickets", { cookie: tech.cookie });
    expect(queue.status).toBe(200);
    const queueIds = queue.data.items.map((t) => t.ticketId);
    expect(queueIds).toContain(tA1.ticketId);
    expect(queueIds).not.toContain(tA2.ticketId);
    expect(queueIds).not.toContain(tB1.ticketId);

    const history = await apiRequest("/api/v1/tickets/history?q=Synthetic&limit=100", { cookie: tech.cookie });
    expect(history.status).toBe(200);
    expect(history.data.total).toBe(0);
    expect(history.data.items).toHaveLength(0);

    const detailA1 = await apiRequest(`/api/v1/tickets/${tA1.ticketId}`, { cookie: tech.cookie });
    expect(detailA1.status).toBe(200);
    const detailA2 = await apiRequest(`/api/v1/tickets/${tA2.ticketId}`, { cookie: tech.cookie });
    expect(detailA2.status).toBe(404);
    const detailB1 = await apiRequest(`/api/v1/tickets/${tB1.ticketId}`, { cookie: tech.cookie });
    expect(detailB1.status).toBe(404);
    const eventsA2 = await apiRequest(`/api/v1/tickets/${tA2.ticketId}/events`, { cookie: tech.cookie });
    expect(eventsA2.status).toBe(404);

    // Report Tickets follow Customer scope.
    const reportARead = await apiRequest(`/api/v1/tickets/${reportA.ticketId}`, { cookie: tech.cookie });
    expect(reportARead.status).toBe(200);
    const reportBRead = await apiRequest(`/api/v1/tickets/${reportB.ticketId}`, { cookie: tech.cookie });
    expect(reportBRead.status).toBe(404);

    // Batch list/detail/suggestions are scoped by exact Work Location.
    const batches = await apiRequest("/api/v1/mobilization-batches", { cookie: tech.cookie });
    expect(batches.status).toBe(200);
    expect(batches.data.items.map((b) => b.batchId)).toEqual([bA1.batchId]);
    const batchBDetail = await apiRequest(`/api/v1/mobilization-batches/${bB1.batchId}`, { cookie: tech.cookie });
    expect(batchBDetail.status).toBe(404);
    const batchBSuggestions = await apiRequest(`/api/v1/mobilization-batches/${bB1.batchId}/suggestions`, {
      cookie: tech.cookie
    });
    expect(batchBSuggestions.status).toBe(404);
    const ticketA2Suggestions = await apiRequest(
      `/api/v1/mobilization-batches/suggestions?ticketId=${encodeURIComponent(tA2.ticketId)}`,
      { cookie: tech.cookie }
    );
    expect(ticketA2Suggestions.status).toBe(404);

    // Direct write attempts on out-of-scope records are rejected before state/version checks.
    const claimA2 = await apiRequest(`/api/v1/tickets/${tA2.ticketId}/claim`, {
      method: "POST",
      cookie: tech.cookie,
      body: commandBody({}, { expectedVersion: 1 })
    });
    expect(claimA2.status).toBe(404);
    expect(claimA2.data.errorCode).toBe("TICKET_NOT_FOUND");

    const startB = await apiRequest(`/api/v1/mobilization-batches/${bB1.batchId}/start`, {
      method: "POST",
      cookie: tech.cookie,
      body: commandBody({ departurePhotoRef: "synthetic-photo-ref" }, { expectedVersion: bB1.entity.version })
    });
    expect(startB.status).toBe(404);
    expect(startB.data.errorCode).toBe("BATCH_NOT_FOUND");

    const createTicketA2 = await apiRequest("/api/v1/tickets", {
      method: "POST",
      cookie: tech.cookie,
      body: commandBody({
        ticketKind: "OPERATIONAL",
        customerId: customerA.customerId,
        workLocationId: locA2.workLocationId,
        vehicleId: "SCOPE-NEW",
        ticketType: "INSTALLATION",
        priority: "NORMAL",
        summary: "Out of scope create",
        verifierUserId: ctx.supervisor.userId
      })
    });
    expect(createTicketA2.status).toBe(404);
    expect(createTicketA2.data.errorCode).toBe("LOCATION_NOT_FOUND");

    const createBatchB = await apiRequest("/api/v1/mobilization-batches", {
      method: "POST",
      cookie: tech.cookie,
      body: commandBody({
        customerId: customerB.customerId,
        workLocationId: locB1.workLocationId
      })
    });
    expect(createBatchB.status).toBe(404);
    expect(createBatchB.data.errorCode).toBe("LOCATION_NOT_FOUND");

    // Expired scope grants nothing.
    const expiredCustomers = await apiRequest("/api/v1/customers", { cookie: ctx.expired.cookie });
    expect(expiredCustomers.status).toBe(200);
    expect(expiredCustomers.data.items).toHaveLength(0);
    const expiredLoc = await apiRequest(`/api/v1/locations/${locA1.workLocationId}`, { cookie: ctx.expired.cookie });
    expect(expiredLoc.status).toBe(404);
  });

  it("applies the approved cross-location role matrix", async () => {
    const { superuser, supervisor, manager, tech, customerA, customerB, locA1, locB1, tA1, tA2, tB1, tA2c, tB1c, bB1 } = ctx;

    // Superuser has global access.
    const suCustomers = await apiRequest("/api/v1/customers", { cookie: superuser.cookie });
    expect(suCustomers.data.items.map((c) => c.customerId).sort()).toEqual(
      [customerA.customerId, customerB.customerId].sort()
    );
    const suQueue = await apiRequest("/api/v1/tickets", { cookie: superuser.cookie });
    const suQueueIds = suQueue.data.items.map((t) => t.ticketId);
    expect(suQueueIds).toContain(tA1.ticketId);
    expect(suQueueIds).toContain(tA2.ticketId);
    expect(suQueueIds).toContain(tB1.ticketId);
    const suHistory = await apiRequest("/api/v1/tickets/history?q=Synthetic&limit=100", { cookie: superuser.cookie });
    expect(suHistory.data.items.map((t) => t.ticketId)).toEqual(
      expect.arrayContaining([tA2c.ticketId, tB1c.ticketId])
    );
    const suBatchB = await apiRequest(`/api/v1/mobilization-batches/${bB1.batchId}`, { cookie: superuser.cookie });
    expect(suBatchB.status).toBe(200);

    // Supervisor and Manager are scope-limited, not global.
    for (const actor of [supervisor, manager]) {
      const customers = await apiRequest("/api/v1/customers", { cookie: actor.cookie });
      expect(customers.data.items.map((c) => c.customerId)).toEqual([customerA.customerId]);
      const queue = await apiRequest("/api/v1/tickets", { cookie: actor.cookie });
      const ids = queue.data.items.map((t) => t.ticketId);
      expect(ids).toContain(tA1.ticketId);
      expect(ids).not.toContain(tA2.ticketId);
      expect(ids).not.toContain(tB1.ticketId);
      const batchB = await apiRequest(`/api/v1/mobilization-batches/${bB1.batchId}`, { cookie: actor.cookie });
      expect(batchB.status).toBe(404);
      const ticketB = await apiRequest(`/api/v1/tickets/${tB1.ticketId}`, { cookie: actor.cookie });
      expect(ticketB.status).toBe(404);
    }

    // Manager remains monitoring-only inside scope.
    const mgrClaim = await apiRequest(`/api/v1/tickets/${tA1.ticketId}/claim`, {
      method: "POST",
      cookie: manager.cookie,
      body: commandBody({}, { expectedVersion: 1 })
    });
    expect(mgrClaim.status).toBe(403);
    const mgrCreateBatch = await apiRequest("/api/v1/mobilization-batches", {
      method: "POST",
      cookie: manager.cookie,
      body: commandBody({ customerId: customerA.customerId, workLocationId: locA1.workLocationId })
    });
    expect(mgrCreateBatch.status).toBe(403);

    // Supervisor inside scope cannot operate an out-of-scope batch.
    const supStartOut = await apiRequest(`/api/v1/mobilization-batches/${bB1.batchId}/start`, {
      method: "POST",
      cookie: supervisor.cookie,
      body: commandBody({ departurePhotoRef: "synthetic-photo-ref" }, { expectedVersion: bB1.entity.version })
    });
    expect(supStartOut.status).toBe(404);

    // In-scope Technician can create a batch and attach an in-scope ticket; membership never claims it.
    const created = await apiRequest("/api/v1/mobilization-batches", {
      method: "POST",
      cookie: tech.cookie,
      body: commandBody({ customerId: customerA.customerId, workLocationId: locA1.workLocationId })
    });
    expect(created.status).toBe(201);
    const newBatchId = created.data.entity.id;
    const attach = await apiRequest(`/api/v1/mobilization-batches/${newBatchId}/tickets`, {
      method: "POST",
      cookie: tech.cookie,
      body: commandBody({ ticketId: tA1.ticketId }, { expectedVersion: 1 })
    });
    expect(attach.status).toBe(200);
    const afterAttach = await apiRequest(`/api/v1/tickets/${tA1.ticketId}`, { cookie: tech.cookie });
    expect(afterAttach.data.data.activeClaimUserId).toBeNull();
    expect(afterAttach.data.data.status).toBe("QUEUED");

    // Ticket in another location of the same Customer is not eligible for this Batch.
    const attachOther = await apiRequest(`/api/v1/mobilization-batches/${newBatchId}/tickets`, {
      method: "POST",
      cookie: tech.cookie,
      body: commandBody({ ticketId: tA2.ticketId }, { expectedVersion: 2 })
    });
    expect(attachOther.status).toBe(409);
    expect(attachOther.data.errorCode).toBe("TICKET_NOT_ELIGIBLE_FOR_BATCH");

    // Out-of-scope detach is hidden as 404.
    const detachOut = await apiRequest(`/api/v1/mobilization-batches/${bB1.batchId}/tickets/anything`, {
      method: "DELETE",
      cookie: supervisor.cookie,
      body: commandBody({}, { expectedVersion: 1 })
    });
    expect(detachOut.status).toBe(404);
    void locB1;
  });
});
