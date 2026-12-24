import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import worker from "../src/architecture-sync-worker.js";
import {
  createFirebaseTestToken,
  firebaseTestProjectId,
  getFirebaseTestJwks
} from "./helpers/firebase-token.js";

const db = env.DDL_DB;
const jwks = await getFirebaseTestJwks();

async function seed(prefix) {
  const suffix = prefix + "-" + crypto.randomUUID();
  const customerId = "customer-" + suffix;
  const locationId = "location-" + suffix;
  const creatorId = "creator-" + suffix;
  const verifierId = "verifier-" + suffix;
  const deviceId = "device-" + suffix;
  const creatorSubject = "subject-" + suffix;
  const verifierSubject = "verifier-subject-" + suffix;
  const installationTypeId = "ticket-type-installation";
  const reportTypeId = "ticket-type-report";
  const now = Date.now();

  await db.batch([
    db.prepare("INSERT INTO customers (customer_id,customer_code,customer_name,status,created_at,updated_at) VALUES (?,?,?,'ACTIVE',?,?)")
      .bind(customerId, "C-" + suffix, "Synthetic Customer", now, now),
    db.prepare("INSERT INTO work_locations (work_location_id,customer_id,location_code,location_name,status,created_at,updated_at) VALUES (?,?,?,'Synthetic Location','ACTIVE',?,?)")
      .bind(locationId, customerId, "L-" + suffix, now, now),
    db.prepare("INSERT INTO users (user_id,auth_subject,display_name,role,status,created_at,updated_at) VALUES (?,?,?,'TECHNICIAN','ACTIVE',?,?)")
      .bind(creatorId, creatorSubject, "Synthetic Creator", now, now),
    db.prepare("INSERT INTO users (user_id,auth_subject,display_name,role,status,created_at,updated_at) VALUES (?,?,?,'SUPERVISOR','ACTIVE',?,?)")
      .bind(verifierId, verifierSubject, "Synthetic Verifier", now, now),
    db.prepare("INSERT INTO devices (device_id,user_id,status,registered_at) VALUES (?,?,'ACTIVE',?)")
      .bind(deviceId, creatorId, now),
    db.prepare("INSERT INTO user_location_scopes (scope_id,user_id,work_location_id,valid_from,status,granted_by,reason_code,created_at,updated_at) VALUES (?,?,?,?,'ACTIVE',?,'TEST_SCOPE',?,?)")
      .bind("scope-creator-" + suffix, creatorId, locationId, now - 1000, creatorId, now, now),
    db.prepare("INSERT INTO user_location_scopes (scope_id,user_id,work_location_id,valid_from,status,granted_by,reason_code,created_at,updated_at) VALUES (?,?,?,?,'ACTIVE',?,'TEST_SCOPE',?,?)")
      .bind("scope-verifier-" + suffix, verifierId, locationId, now - 1000, creatorId, now, now),
    db.prepare("INSERT OR IGNORE INTO ticket_types (ticket_type_id,type_code,type_name,status,created_at,updated_at) VALUES (?,?,'Installation','ACTIVE',?,?)")
      .bind(installationTypeId, "INSTALLATION", now, now),
    db.prepare("INSERT OR IGNORE INTO ticket_types (ticket_type_id,type_code,type_name,status,created_at,updated_at) VALUES (?,?,'Report','ACTIVE',?,?)")
      .bind(reportTypeId, "REPORT", now, now)
  ]);
  return { customerId, locationId, creatorId, verifierId, deviceId, creatorSubject, verifierSubject };
}

async function send(identity, body, idempotencyKey) {
  const token = await createFirebaseTestToken(identity.creatorSubject);
  return worker.fetch(new Request("https://local.test/api/v1/tickets", {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      "x-device-id": identity.deviceId,
      "idempotency-key": idempotencyKey,
      "content-type": "application/json"
    },
    body: JSON.stringify(body)
  }), {
    DDL_DB: db,
    ENVIRONMENT: "test",
    FIREBASE_PROJECT_ID: firebaseTestProjectId,
    AUTH_TEST_JWKS: JSON.stringify(jwks),
    TICKET_CREATE_API_ENABLED: "true"
  });
}

function operational(identity, overrides = {}) {
  return {
    ticketTypeCode: "INSTALLATION",
    customerId: identity.customerId,
    workLocationId: identity.locationId,
    vehicleId: "LV-002",
    priority: "NORMAL",
    summary: "Install GPS unit",
    verifierUserId: identity.verifierId,
    ...overrides
  };
}

describe("authenticated Ticket create API — local D1-compatible runtime", () => {
  it("creates an operational Ticket with online reference and Supervisor verifier", async () => {
    const identity = await seed("create-operational");
    const response = await send(identity, operational(identity), crypto.randomUUID());
    const debugBody = await response.clone().json();
    const debug = await db.prepare(`
      SELECT
        (SELECT status FROM customers WHERE customer_id=?) AS customer_status,
        (SELECT status FROM ticket_types WHERE type_code='INSTALLATION') AS type_status,
        (SELECT status FROM work_locations WHERE work_location_id=?) AS location_status,
        (SELECT role FROM users WHERE user_id=?) AS creator_role,
        (SELECT COUNT(*) FROM user_location_scopes WHERE user_id=? AND work_location_id=? AND status='ACTIVE' AND valid_from<=? AND (valid_until IS NULL OR valid_until>?)) AS creator_scope,
        (SELECT role FROM users WHERE user_id=?) AS verifier_role,
        (SELECT COUNT(*) FROM user_location_scopes WHERE user_id=? AND work_location_id=? AND status='ACTIVE' AND valid_from<=? AND (valid_until IS NULL OR valid_until>?)) AS verifier_scope
    `).bind(identity.customerId,identity.locationId,identity.creatorId,identity.creatorId,identity.locationId,Date.now(),Date.now(),identity.verifierId,identity.verifierId,identity.locationId,Date.now(),Date.now()).first();
    console.log("TICKET_CREATE_DEBUG", JSON.stringify({status:response.status,body:debugBody,debug}));
    expect(response.status).toBe(201);
    const body = debugBody;
    expect(body).toMatchObject({ ok: true, outcome: "ACCEPTED", status: "QUEUED", version: 1 });
    expect(body.ticketRef).toMatch(/^TPB-TKT-2026-[0-9]{6}$/);

    const ticket = await db.prepare("SELECT customer_id,work_location_id,vehicle_id,status,created_by FROM tickets WHERE ticket_id=?")
      .bind(body.ticketId).first();
    expect(ticket).toEqual({
      customer_id: identity.customerId,
      work_location_id: identity.locationId,
      vehicle_id: "LV-002",
      status: "QUEUED",
      created_by: identity.creatorId
    });
    const verifier = await db.prepare("SELECT verifier_user_id FROM ticket_verifier_assignments WHERE ticket_id=? AND ended_at IS NULL")
      .bind(body.ticketId).first();
    expect(verifier.verifier_user_id).toBe(identity.verifierId);
  });

  it("creates a Report Ticket with Customer only and no Vehicle or Work Location", async () => {
    const identity = await seed("create-report");
    const response = await send(identity, operational(identity, {
      ticketTypeCode: "REPORT",
      workLocationId: null,
      vehicleId: null,
      summary: "Prepare monthly report"
    }), crypto.randomUUID());
    expect(response.status).toBe(201);
    const body = await response.json();
    const ticket = await db.prepare("SELECT customer_id,work_location_id,vehicle_id FROM tickets WHERE ticket_id=?")
      .bind(body.ticketId).first();
    expect(ticket).toEqual({ customer_id: identity.customerId, work_location_id: null, vehicle_id: null });
  });

  it("replays an identical idempotency key and rejects reuse with changed payload", async () => {
    const identity = await seed("create-replay");
    const key = crypto.randomUUID();
    const payload = operational(identity);
    const first = await send(identity, payload, key);
    const second = await send(identity, payload, key);
    const firstBody = await first.json();
    const secondBody = await second.json();
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(secondBody.ticketId).toBe(firstBody.ticketId);
    expect(secondBody.replayed).toBe(true);

    const changed = await send(identity, { ...payload, summary: "Different payload" }, key);
    expect(changed.status).toBe(409);
    expect((await changed.json()).code).toBe("IDEMPOTENCY_KEY_REUSED");
    const count = await db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE ticket_id=?").bind(firstBody.ticketId).first();
    expect(count.n).toBe(1);
  });

  it("rejects operational Tickets without Vehicle ID and rejects a non-Supervisor verifier", async () => {
    const identity = await seed("create-validation");
    const missingVehicle = await send(identity, operational(identity, { vehicleId: null }), crypto.randomUUID());
    expect(missingVehicle.status).toBe(422);
    expect((await missingVehicle.json()).code).toBe("OPERATIONAL_TICKET_REQUIRES_CUSTOMER_LOCATION_VEHICLE");

    const wrongVerifier = await send(identity, operational(identity, { verifierUserId: identity.creatorId }), crypto.randomUUID());
    expect(wrongVerifier.status).toBe(422);
    expect((await wrongVerifier.json()).code).toBe("VERIFIER_MUST_BE_ACTIVE_SUPERVISOR");
  });
});
