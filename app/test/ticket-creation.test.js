import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  USERS,
  apiRequest,
  claim,
  commandBody,
  createCustomer,
  createCustomerWithLocation,
  createLocation,
  createOperationalTicket,
  createReportTicket,
  getTicket,
  operationalPayload,
  reportPayload,
  uniqueCode
} from "./ticket-helpers.js";

describe("Task 02 Ticket Creation & Auto Numbering", () => {
  it("creates all five Operational Ticket types with server-generated reference", async () => {
    const { customer, location } = await createCustomerWithLocation("OPTYPES");
    const types = [
      "INSTALLATION",
      "MAINTENANCE_PM",
      "MAINTENANCE_UNPLANNED",
      "DISMANTLE",
      "DOWNLOAD_LOG_DATA"
    ];
    const refs = new Set();
    for (const ticketType of types) {
      const res = await createOperationalTicket(USERS.tech1, { ticketType }, { customer, location });
      expect(res.ok).toBe(true);
      expect(res.outcome).toBe("ACCEPTED");
      expect(res.entity.status).toBe("QUEUED");
      expect(res.entity.version).toBe(1);
      expect(res.entity.ticketRef).toMatch(/^TPB-TKT-\d{4}-\d{6}$/);
      expect(refs.has(res.entity.ticketRef)).toBe(false);
      refs.add(res.entity.ticketRef);

      const detail = await getTicket(res.ticketId, USERS.tech1);
      expect(detail.ticketType).toBe(ticketType);
      expect(detail.status).toBe("QUEUED");
      expect(detail.customerId).toBe(customer.customerId);
      expect(detail.workLocationId).toBe(location.workLocationId);
      expect(detail.activeClaim).toBeNull();
      expect(detail.activeExecution).toBeNull();
      expect(detail.events.map((e) => e.eventType)).toEqual(["TICKET_CREATED"]);
    }
  });

  it("creates a Report Ticket with Customer only and without Vehicle ID or Work Location", async () => {
    const res = await createReportTicket(USERS.tech1);
    expect(res.entity.status).toBe("QUEUED");
    const detail = await getTicket(res.ticketId);
    expect(detail.ticketKind).toBe("REPORT");
    expect(detail.ticketType).toBe("REPORT");
    expect(detail.customerId).toBe(res.customer.customerId);
    expect(detail.workLocationId).toBeNull();
    expect(detail.vehicleId).toBeNull();
    expect(detail.reportTitle).toBe("Synthetic Daily Report");
    expect(detail.reportCategory).toBe("DAILY");
    expect(detail.periodStart).toBe("2026-12-24");
    expect(detail.periodEnd).toBe("2026-12-24");
  });

  it("rejects missing Customer, Work Location, or Vehicle ID for Operational Tickets", async () => {
    const { customer, location } = await createCustomerWithLocation("MISSING");

    const noCustomer = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(operationalPayload(customer, location, { customerId: "" }))
    });
    expect(noCustomer.status).toBe(400);
    expect(noCustomer.data.errorCode).toBe("VALIDATION_ERROR");
    expect(noCustomer.data.fieldErrors.customerId).toBeTruthy();

    const noLocation = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(operationalPayload(customer, location, { workLocationId: "" }))
    });
    expect(noLocation.status).toBe(400);
    expect(noLocation.data.fieldErrors.workLocationId).toBeTruthy();

    const noVehicle = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(operationalPayload(customer, location, { vehicleId: "   " }))
    });
    expect(noVehicle.status).toBe(400);
    expect(noVehicle.data.fieldErrors.vehicleId).toBeTruthy();

    const badType = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(operationalPayload(customer, location, { ticketType: "REPORT" }))
    });
    expect(badType.status).toBe(400);
    expect(badType.data.fieldErrors.ticketType).toBeTruthy();
  });

  it("rejects Report Ticket without Customer and with hidden mandatory Vehicle/Location fields", async () => {
    const customer = await createCustomer("RPVAL");

    const noCustomer = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(reportPayload(customer, { customerId: "" }))
    });
    expect(noCustomer.status).toBe(400);
    expect(noCustomer.data.fieldErrors.customerId).toBeTruthy();

    const withLocation = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(reportPayload(customer, { workLocationId: "loc-x" }))
    });
    expect(withLocation.status).toBe(400);

    const badPeriod = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(
        reportPayload(customer, { reportingPeriod: { startDate: "2026-12-25", endDate: "2026-12-24" } })
      )
    });
    expect(badPeriod.status).toBe(400);
    expect(badPeriod.data.fieldErrors.periodEnd).toBeTruthy();

    const badCategory = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(reportPayload(customer, { reportingCategory: "CUSTOM" }))
    });
    expect(badCategory.status).toBe(400);
  });

  it("rejects invalid Customer and Work Location from another Customer", async () => {
    const custA = await createCustomer("CUSTA");
    const locA = await createLocation(custA.customerId, "LOCA");
    const custB = await createCustomer("CUSTB");

    const badCustomer = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(operationalPayload(custA, locA, { customerId: "cust-does-not-exist" }))
    });
    expect(badCustomer.status).toBe(404);
    expect(badCustomer.data.errorCode).toBe("CUSTOMER_NOT_FOUND");

    const mismatch = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(operationalPayload(custB, locA))
    });
    expect(mismatch.status).toBe(400);
    expect(mismatch.data.errorCode).toBe("CUSTOMER_LOCATION_MISMATCH");

    const badLocation = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(operationalPayload(custA, locA, { workLocationId: "loc-does-not-exist" }))
    });
    expect(badLocation.status).toBe(404);
    expect(badLocation.data.errorCode).toBe("LOCATION_NOT_FOUND");
  });

  it("accepts free-text Vehicle ID without any Vehicle Master validation", async () => {
    const { customer, location } = await createCustomerWithLocation("FREEVEH");
    const oddVehicle = "TRUCK/BEBAS #123 (Unit-Alpha) !!";
    const res = await createOperationalTicket(USERS.tech1, { vehicleId: oddVehicle }, { customer, location });
    const detail = await getTicket(res.ticketId);
    expect(detail.vehicleId).toBe(oddVehicle);

    // Same free-text Vehicle ID can repeat across tickets and Customers (no unique identity).
    const res2 = await createOperationalTicket(USERS.tech1, { vehicleId: oddVehicle }, { customer, location });
    expect(res2.ticketId).not.toBe(res.ticketId);
  });

  it("rejects ineligible, self-selected, and inactive-Customer Ticket creation", async () => {
    const { customer, location } = await createCustomerWithLocation("ELIG");

    const ineligible = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(operationalPayload(customer, location, { verifierUserId: "not-a-supervisor" }))
    });
    expect(ineligible.status).toBe(400);
    expect(ineligible.data.fieldErrors.verifierUserId).toBeTruthy();

    const selfVerifier = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.supervisor1,
      body: commandBody(operationalPayload(customer, location, { verifierUserId: USERS.supervisor1.userId }))
    });
    expect(selfVerifier.status).toBe(400);
    expect(selfVerifier.data.errorCode).toBe("VERIFIER_FORBIDDEN");

    const archive = await apiRequest(`/api/v1/customers/${customer.customerId}`, {
      method: "PATCH",
      actor: USERS.superuser,
      body: { status: "INACTIVE", expectedVersion: customer.version, reason: "Synthetic archive" }
    });
    expect(archive.status).toBe(200);

    const inactiveCustomer = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(operationalPayload(customer, location))
    });
    expect(inactiveCustomer.status).toBe(400);
    expect(inactiveCustomer.data.errorCode).toBe("CUSTOMER_INACTIVE");
  });

  it("generates unique ticket numbers under concurrent creation and never reuses them", async () => {
    const { customer, location } = await createCustomerWithLocation("CONC");
    const count = 12;
    const results = await Promise.all(
      Array.from({ length: count }, (_, i) =>
        apiRequest("/api/v1/tickets", {
          method: "POST",
          actor: USERS.tech1,
          body: commandBody(operationalPayload(customer, location, { vehicleId: `CONC-${i}` }))
        })
      )
    );
    for (const res of results) {
      expect(res.status).toBe(201);
      expect(res.data.entity.ticketRef).toMatch(/^TPB-TKT-\d{4}-\d{6}$/);
    }
    const refs = results.map((r) => r.data.entity.ticketRef);
    expect(new Set(refs).size).toBe(count);
    const ids = results.map((r) => r.data.entity.id);
    expect(new Set(ids).size).toBe(count);

    // DB uniqueness is enforced as well.
    const rows = await env.DB.prepare(`SELECT COUNT(*) AS total, COUNT(DISTINCT ticket_ref) AS refs FROM tickets`).first();
    expect(rows.total).toBe(rows.refs);
  });

  it("replays an identical command idempotently and rejects reused commandId with different payload", async () => {
    const { customer, location } = await createCustomerWithLocation("IDEM");
    const commandId = crypto.randomUUID();
    const payload = operationalPayload(customer, location, { summary: "Idempotent create" });

    const first = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: { commandId, schemaVersion: 1, payload }
    });
    expect(first.status).toBe(201);
    const ticketId = first.data.entity.id;

    const replay = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: { commandId, schemaVersion: 1, payload }
    });
    expect(replay.status).toBe(201);
    expect(replay.data.entity.id).toBe(ticketId);
    expect(replay.data.entity.ticketRef).toBe(first.data.entity.ticketRef);

    const rows = await env.DB.prepare(`SELECT COUNT(*) AS total FROM tickets WHERE ticket_id = ?`).bind(ticketId).first();
    expect(rows.total).toBe(1);

    const different = await apiRequest("/api/v1/tickets", {
      method: "POST",
      actor: USERS.tech1,
      body: { commandId, schemaVersion: 1, payload: { ...payload, summary: "Changed payload" } }
    });
    expect(different.status).toBe(409);
    expect(different.data.errorCode).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(different.data.preserveLocalPayload).toBe(true);
  });

  it("allows all four roles to create Tickets online, but requires authentication", async () => {
    const { customer, location } = await createCustomerWithLocation("ROLES");
    for (const actor of [USERS.tech1, USERS.supervisor2, USERS.manager, USERS.superuser]) {
      const res = await apiRequest("/api/v1/tickets", {
        method: "POST",
        actor,
        body: commandBody(operationalPayload(customer, location, { verifierUserId: USERS.supervisor1.userId }))
      });
      expect(res.status).toBe(201);
    }

    const unauth = await apiRequest("/api/v1/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: commandBody(operationalPayload(customer, location))
    });
    expect(unauth.status).toBe(401);

    const strictEnv = { ...env, ENVIRONMENT: "production", ALLOW_DEV_AUTH_ADAPTER: "false" };
    const strict = await apiRequest("/api/v1/tickets", {
      method: "GET",
      actor: USERS.superuser,
      runtimeEnv: strictEnv
    });
    expect(strict.status).toBe(401);
    expect(strict.data.errorCode).toBe("UNAUTHENTICATED");
  });
});
