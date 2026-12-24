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
  const now = Date.now();
  const customerId = "customer-" + suffix;
  const locationId = "location-" + suffix;
  const userId = "user-" + suffix;
  const subject = "subject-" + suffix;
  const deviceId = "device-" + suffix;
  const installationTypeId = "ticket-type-installation";
  const reportTypeId = "ticket-type-report";
  await db.batch([
    db.prepare("INSERT INTO customers (customer_id,customer_code,customer_name,status,created_at,updated_at) VALUES (?,?,?,'ACTIVE',?,?)")
      .bind(customerId, "C-" + suffix, "Queue Customer", now, now),
    db.prepare("INSERT INTO work_locations (work_location_id,customer_id,location_code,location_name,status,created_at,updated_at) VALUES (?,?,?,'Queue Location','ACTIVE',?,?)")
      .bind(locationId, customerId, "L-" + suffix, now, now),
    db.prepare("INSERT INTO users (user_id,auth_subject,display_name,role,status,created_at,updated_at) VALUES (?,?,?,'TECHNICIAN','ACTIVE',?,?)")
      .bind(userId, subject, "Queue User", now, now),
    db.prepare("INSERT INTO devices (device_id,user_id,status,registered_at) VALUES (?,?,'ACTIVE',?)")
      .bind(deviceId, userId, now),
    db.prepare("INSERT INTO user_location_scopes (scope_id,user_id,work_location_id,valid_from,status,granted_by,reason_code,created_at,updated_at) VALUES (?,?,?,?,'ACTIVE',?,'TEST_SCOPE',?,?)")
      .bind("scope-" + suffix, userId, locationId, now - 1000, userId, now, now),
    db.prepare("INSERT OR IGNORE INTO ticket_types (ticket_type_id,type_code,type_name,status,created_at,updated_at) VALUES (?,?,'Installation','ACTIVE',?,?)")
      .bind(installationTypeId, "INSTALLATION", now, now),
    db.prepare("INSERT OR IGNORE INTO ticket_types (ticket_type_id,type_code,type_name,status,created_at,updated_at) VALUES (?,?,'Report','ACTIVE',?,?)")
      .bind(reportTypeId, "REPORT", now, now)
  ]);
  return { suffix, now, customerId, locationId, userId, subject, deviceId, installationTypeId, reportTypeId };
}

async function insertTicket(identity, {
  id = crypto.randomUUID(), status = "QUEUED", priority = "NORMAL",
  createdAt = identity.now, locationId = identity.locationId, customerId = identity.customerId,
  report = false
} = {}) {
  const pendingReason = status === "PENDING" ? "RAINING" : null;
  const revisionReason = status === "REVISION" ? "DETAIL_INCOMPLETE" : null;
  await db.prepare(`
    INSERT INTO tickets (
      ticket_id,ticket_ref,customer_id,work_location_id,vehicle_id,ticket_type_id,
      priority,status,summary,created_by,created_at,updated_at,due_at,version,
      pending_reason_code,revision_reason_code,closed_at,cancelled_at
    ) VALUES (?,NULL,?,?,?, ?,?,?, 'Queue test ticket', ?,?,?,NULL,1,?,?,NULL,NULL)
  `).bind(
    id, customerId, report ? null : locationId, report ? null : "LV-002",
    report ? identity.reportTypeId : identity.installationTypeId,
    priority, status, identity.userId, createdAt, createdAt, pendingReason, revisionReason
  ).run();
  return id;
}

async function queue(identity, query = "") {
  const token = await createFirebaseTestToken(identity.subject);
  return worker.fetch(new Request("https://local.test/api/v1/tickets" + query, {
    method: "GET",
    headers: {
      authorization: "Bearer " + token,
      "x-device-id": identity.deviceId
    }
  }), {
    DDL_DB: db,
    ENVIRONMENT: "test",
    FIREBASE_PROJECT_ID: firebaseTestProjectId,
    AUTH_TEST_JWKS: JSON.stringify(jwks),
    TICKET_QUEUE_API_ENABLED: "true"
  });
}

describe("authenticated Ticket Queue API", () => {
  it("returns only actionable Tickets within the actor's location scope and includes customer-scoped Reports", async () => {
    const identity = await seed("queue-scope");
    const revisionId = await insertTicket(identity, { status: "REVISION", priority: "LOW" });
    const pendingId = await insertTicket(identity, { status: "PENDING" });
    await insertTicket(identity, { status: "AWAITING_VERIFICATION" });
    const otherLocation = "other-location-" + identity.suffix;
    await db.prepare("INSERT INTO work_locations (work_location_id,customer_id,location_code,location_name,status,created_at,updated_at) VALUES (?,?,?,'Other Location','ACTIVE',?,?)")
      .bind(otherLocation, identity.customerId, "OTHER-" + identity.suffix, identity.now, identity.now).run();
    const outsideId = await insertTicket(identity, { locationId: otherLocation });
    const reportId = await insertTicket(identity, { report: true, status: "QUEUED" });

    const response = await queue(identity);
    expect(response.status).toBe(200);
    const body = await response.json();
    const ids = body.items.map(item => item.ticketId);
    expect(ids).toContain(revisionId);
    expect(ids).toContain(pendingId);
    expect(ids).toContain(reportId);
    expect(ids).not.toContain(outsideId);
    expect(body.items.every(item => ["REVISION", "QUEUED", "PENDING"].includes(item.status))).toBe(true);
    expect(body.items[0].ticketId).toBe(revisionId);
  });

  it("uses a fixed page size of ten and returns a stable keyset cursor", async () => {
    const identity = await seed("queue-pages");
    const expected = [];
    for (let i = 0; i < 12; i++) {
      expected.push(await insertTicket(identity, {
        createdAt: identity.now + i,
        priority: "NORMAL"
      }));
    }
    const first = await queue(identity);
    const firstBody = await first.json();
    expect(first.status).toBe(200);
    expect(firstBody.items).toHaveLength(10);
    expect(firstBody.pageSize).toBe(10);
    expect(firstBody.nextCursor).toBeTruthy();

    const second = await queue(identity, "?cursor=" + encodeURIComponent(firstBody.nextCursor));
    const secondBody = await second.json();
    expect(second.status).toBe(200);
    expect(secondBody.items).toHaveLength(2);
    const combined = [...firstBody.items, ...secondBody.items].map(item => item.ticketId);
    expect(new Set(combined).size).toBe(12);
    expect(combined).toEqual(expected);
    expect(secondBody.nextCursor).toBeNull();
  });

  it("supports only the Customer filter and rejects search/status parameters", async () => {
    const identity = await seed("queue-filter");
    await insertTicket(identity);
    const filtered = await queue(identity, "?customerId=" + encodeURIComponent(identity.customerId));
    expect(filtered.status).toBe(200);
    const invalidQuery = await queue(identity, "?status=QUEUED");
    expect(invalidQuery.status).toBe(400);
    expect((await invalidQuery.json()).code).toBe("UNSUPPORTED_QUEUE_QUERY");
  });

  it("rejects unauthenticated requests", async () => {
    const response = await worker.fetch(new Request("https://local.test/api/v1/tickets"), {
      DDL_DB: db,
      ENVIRONMENT: "test",
      FIREBASE_PROJECT_ID: firebaseTestProjectId,
      AUTH_TEST_JWKS: JSON.stringify(jwks),
      TICKET_QUEUE_API_ENABLED: "true"
    });
    expect(response.status).toBe(401);
  });
});
