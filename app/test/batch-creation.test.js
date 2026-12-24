import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  USERS,
  apiRequest,
  attachTicket,
  commandBody,
  createBatch,
  createBatchOk,
  createCustomerWithLocation,
  createLocation,
  createOperationalTicket,
  createReportTicket,
  getBatch,
  runBatchCommand
} from "./batch-helpers.js";
import { createCustomer, getTicket } from "./ticket-helpers.js";

describe("Task 03 Batch Creation & Numbering", () => {
  it("creates an OPEN Batch with server reference, default PIC and no forced Ticket claim", async () => {
    const { customer, location } = await createCustomerWithLocation("BATCREATE");
    const ticket = await createOperationalTicket(USERS.tech1, { vehicleId: "BAT-VEH-1" }, { customer, location });

    const res = await createBatch(USERS.tech1, {
      customerId: customer.customerId,
      workLocationId: location.workLocationId,
      ticketIds: [ticket.ticketId]
    });
    expect(res.status).toBe(201);
    expect(res.data.ok).toBe(true);
    expect(res.data.outcome).toBe("ACCEPTED");
    expect(res.data.entity.status).toBe("OPEN");
    expect(res.data.entity.version).toBe(1);
    expect(res.data.entity.batchRef).toMatch(/^TPB-BAT-\d{4}-\d{6}$/);
    expect(res.data.entity.picUserId).toBe(USERS.tech1.userId);

    const batch = await getBatch(res.data.entity.id);
    expect(batch.status).toBe("OPEN");
    expect(batch.customerId).toBe(customer.customerId);
    expect(batch.workLocationId).toBe(location.workLocationId);
    expect(batch.createdBy).toBe(USERS.tech1.userId);
    expect(batch.activeMembers.length).toBe(1);
    expect(batch.activeMembers[0].ticketId).toBe(ticket.ticketId);
    expect(batch.events.map((e) => e.eventType)).toEqual(["BATCH_CREATED"]);
    expect(batch.progress.activeMembers).toBe(1);

    // Membership is separate from claim and execution.
    const ticketDetail = await getTicket(ticket.ticketId);
    expect(ticketDetail.status).toBe("QUEUED");
    expect(ticketDetail.activeClaim).toBeNull();
    expect(ticketDetail.activeExecution).toBeNull();
  });

  it("supports creating an empty OPEN Batch and then attaching tickets", async () => {
    const { customer, location } = await createCustomerWithLocation("BATEMPTY");
    const ticket = await createOperationalTicket(USERS.tech1, {}, { customer, location });
    const res = await createBatch(USERS.tech1, {
      customerId: customer.customerId,
      workLocationId: location.workLocationId
    });
    expect(res.status).toBe(201);
    const batchId = res.data.entity.id;
    let batch = await getBatch(batchId);
    expect(batch.activeMembers.length).toBe(0);

    const add = await attachTicket(batchId, ticket.ticketId, USERS.tech1);
    expect(add.status).toBe(200);
    expect(add.data.entity.version).toBe(2);
    batch = await getBatch(batchId);
    expect(batch.activeMembers.length).toBe(1);
  });

  it("rejects mismatched, inactive or missing Customer/Work Location and invalid initial Tickets", async () => {
    const custA = await createCustomer("BATMIS");
    const locA = await createLocation(custA.customerId, "BATMIS");
    const custB = await createCustomer("BATMISB");
    const locB = await createLocation(custB.customerId, "BATMISB");

    const mismatch = await createBatch(USERS.tech1, {
      customerId: custA.customerId,
      workLocationId: locB.workLocationId
    });
    expect(mismatch.status).toBe(400);
    expect(mismatch.data.errorCode).toBe("CUSTOMER_LOCATION_MISMATCH");

    const missingCustomer = await createBatch(USERS.tech1, { workLocationId: locA.workLocationId });
    expect(missingCustomer.status).toBe(400);
    expect(missingCustomer.data.fieldErrors.customerId).toBeTruthy();

    const missingLocation = await createBatch(USERS.tech1, { customerId: custA.customerId });
    expect(missingLocation.status).toBe(400);
    expect(missingLocation.data.fieldErrors.workLocationId).toBeTruthy();

    const badCustomer = await createBatch(USERS.tech1, {
      customerId: "cust-missing",
      workLocationId: locA.workLocationId
    });
    expect(badCustomer.status).toBe(404);
    expect(badCustomer.data.errorCode).toBe("CUSTOMER_NOT_FOUND");

    const report = await createReportTicket(USERS.tech1, {}, { customer: custA });
    const withReport = await createBatch(USERS.tech1, {
      customerId: custA.customerId,
      workLocationId: locA.workLocationId,
      ticketIds: [report.ticketId]
    });
    expect(withReport.status).toBe(409);
    expect(withReport.data.errorCode).toBe("TICKET_NOT_ELIGIBLE_FOR_BATCH");

    const locA2 = await createLocation(custA.customerId, "BATMIS2");
    const otherLocTicket = await createOperationalTicket(USERS.tech1, {}, { customer: custA, location: locA2 });
    const wrongLocation = await createBatch(USERS.tech1, {
      customerId: custA.customerId,
      workLocationId: locA.workLocationId,
      ticketIds: [otherLocTicket.ticketId]
    });
    expect(wrongLocation.status).toBe(409);
    expect(wrongLocation.data.errorCode).toBe("TICKET_NOT_ELIGIBLE_FOR_BATCH");

    const duplicateIds = await createBatch(USERS.tech1, {
      customerId: custA.customerId,
      workLocationId: locA.workLocationId,
      ticketIds: ["tkt-x", "tkt-x"]
    });
    expect(duplicateIds.status).toBe(400);
    expect(duplicateIds.data.fieldErrors.ticketIds).toBeTruthy();

    const extraField = await createBatch(USERS.tech1, {
      customerId: custA.customerId,
      workLocationId: locA.workLocationId,
      teamId: "not-supported"
    });
    expect(extraField.status).toBe(400);
  });

  it("replays identical create command and rejects reused commandId with different payload", async () => {
    const { customer, location } = await createCustomerWithLocation("BATIDEM");
    const payload = { customerId: customer.customerId, workLocationId: location.workLocationId };
    const commandId = crypto.randomUUID();
    const first = await apiRequest("/api/v1/mobilization-batches", {
      method: "POST",
      actor: USERS.tech1,
      body: { commandId, schemaVersion: 1, payload }
    });
    expect(first.status).toBe(201);
    const replay = await apiRequest("/api/v1/mobilization-batches", {
      method: "POST",
      actor: USERS.tech1,
      body: { commandId, schemaVersion: 1, payload }
    });
    expect(replay.status).toBe(201);
    expect(replay.data.entity.id).toBe(first.data.entity.id);
    expect(replay.data.entity.batchRef).toBe(first.data.entity.batchRef);
    const count = await env.DB.prepare(`SELECT COUNT(*) AS total FROM mobilization_batches WHERE batch_id = ?`)
      .bind(first.data.entity.id)
      .first();
    expect(count.total).toBe(1);

    const changed = await apiRequest("/api/v1/mobilization-batches", {
      method: "POST",
      actor: USERS.tech1,
      body: { commandId, schemaVersion: 1, payload: { ...payload, picUserId: USERS.supervisor1.userId } }
    });
    expect(changed.status).toBe(409);
    expect(changed.data.errorCode).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(changed.data.preserveLocalPayload).toBe(true);
  });

  it("allocates unique Batch references under concurrent creation", async () => {
    const { customer, location } = await createCustomerWithLocation("BATCONC");
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        createBatch(USERS.tech1, {
          customerId: customer.customerId,
          workLocationId: location.workLocationId
        })
      )
    );
    for (const res of results) {
      expect(res.status).toBe(201);
      expect(res.data.entity.batchRef).toMatch(/^TPB-BAT-\d{4}-\d{6}$/);
    }
    const refs = results.map((r) => r.data.entity.batchRef);
    expect(new Set(refs).size).toBe(10);
    const rows = await env.DB.prepare(
      `SELECT COUNT(*) AS total, COUNT(DISTINCT batch_ref) AS refs FROM mobilization_batches`
    ).first();
    expect(rows.total).toBe(rows.refs);
  });

  it("enforces creation role rules, anonymous denial and PIC assignment guard", async () => {
    const { customer, location } = await createCustomerWithLocation("BATROLE");
    const base = { customerId: customer.customerId, workLocationId: location.workLocationId };

    for (const actor of [USERS.tech2, USERS.supervisor2, USERS.superuser]) {
      const res = await createBatch(actor, base);
      expect(res.status).toBe(201);
    }

    const manager = await createBatch(USERS.manager, base);
    expect(manager.status).toBe(403);
    expect(manager.data.errorCode).toBe("FORBIDDEN");

    const techOtherPic = await createBatch(USERS.tech1, { ...base, picUserId: USERS.tech2.userId });
    expect(techOtherPic.status).toBe(403);
    expect(techOtherPic.data.errorCode).toBe("PIC_FORBIDDEN");

    const supervisorPic = await createBatch(USERS.supervisor1, { ...base, picUserId: USERS.tech2.userId });
    expect(supervisorPic.status).toBe(201);
    expect(supervisorPic.data.entity.picUserId).toBe(USERS.tech2.userId);

    const unauth = await apiRequest("/api/v1/mobilization-batches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: commandBody(base)
    });
    expect(unauth.status).toBe(401);
    expect(unauth.data.errorCode).toBe("UNAUTHENTICATED");

    const strictEnv = { ...env, ENVIRONMENT: "production", ALLOW_DEV_AUTH_ADAPTER: "false" };
    const strict = await apiRequest("/api/v1/mobilization-batches", {
      method: "GET",
      actor: USERS.superuser,
      runtimeEnv: strictEnv
    });
    expect(strict.status).toBe(401);
    expect(strict.data.errorCode).toBe("UNAUTHENTICATED");
  });
});
