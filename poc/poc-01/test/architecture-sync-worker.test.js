import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import syncWorker from "../src/architecture-sync-worker.js";
import { computeCommandHash } from "../src/sync-command-handler.js";
import {
  createFirebaseTestToken,
  firebaseTestProjectId,
  getFirebaseTestJwks
} from "./helpers/firebase-token.js";

const db = env.DDL_DB;
const testJwks = await getFirebaseTestJwks();

async function tokenFor(subject) {
  return createFirebaseTestToken(subject);
}

async function seedTicket(ticketId, suffix = ticketId) {
  const userId = "sync-user-" + suffix;
  const deviceId = "sync-device-" + suffix;
  const customerId = "sync-customer-" + suffix;
  const locationId = "sync-location-" + suffix;
  const typeId = "sync-type-" + suffix;
  await db.batch([
    db.prepare("INSERT INTO customers (customer_id, customer_code, customer_name, status, created_at, updated_at) VALUES (?,?,?,'ACTIVE',1,1)")
      .bind(customerId, "C-" + suffix, "Synthetic Sync Customer"),
    db.prepare("INSERT INTO users (user_id, auth_subject, display_name, role, status, created_at, updated_at) VALUES (?,?,?,'TECHNICIAN','ACTIVE',1,1)")
      .bind(userId, "subject-" + suffix, "Synthetic Sync Technician"),
    db.prepare("INSERT INTO work_locations (work_location_id, customer_id, location_code, location_name, site_name, area_name, status, created_at, updated_at) VALUES (?,?,?,?,'Synthetic Site','Synthetic Area','ACTIVE',1,1)")
      .bind(locationId, customerId, "L-" + suffix, "Synthetic Location"),
    db.prepare("INSERT INTO ticket_types (ticket_type_id, type_code, type_name, status, created_at, updated_at) VALUES (?,?,?,'ACTIVE',1,1)")
      .bind(typeId, "T-" + suffix, "Synthetic Work"),
    db.prepare("INSERT INTO user_location_scopes (scope_id, user_id, work_location_id, valid_from, status, granted_by, reason_code, created_at, updated_at) VALUES (?,?,?,1,'ACTIVE',?,'TEST_SCOPE',1,1)")
      .bind("scope-" + suffix, userId, locationId, userId),
    db.prepare("INSERT INTO devices (device_id, user_id, status, registered_at) VALUES (?,?,'ACTIVE',1)")
      .bind(deviceId, userId),
    db.prepare("INSERT INTO tickets (ticket_id, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, version) VALUES (?,?,?,?,?,'IN_PROGRESS',?,?,1,1,1)")
      .bind(ticketId, customerId, locationId, typeId, "NORMAL", "Synthetic Ticket " + suffix, userId),
    db.prepare("INSERT INTO ticket_claims (claim_id, ticket_id, claim_mode, requested_by, assigned_to, state, created_at) VALUES (?,?, 'SELF_CLAIM', ?, ?, 'ACTIVE', 1)")
      .bind("claim-" + suffix, ticketId, userId, userId),
    db.prepare("INSERT INTO ticket_executions (execution_id, claim_id, ticket_id, technician_id, started_by, started_at) VALUES (?,?,?,?,?,1)")
      .bind("execution-" + suffix, "claim-" + suffix, ticketId, userId, userId)
  ]);
  return { userId, deviceId, subject: "subject-" + suffix };
}

async function command(ticketId, commandId, reasonCode = "WAITING_PARTS", expectedVersion = 1) {
  const value = {
    commandId, commandType: "SUBMIT_PENDING", ticketId, expectedVersion,
    payload: { reasonCode }
  };
  value.payloadSha256 = await computeCommandHash(value);
  return value;
}

async function send(identity, commands) {
  const token = await tokenFor(identity.subject);
  return syncWorker.fetch(new Request("https://local.test/api/v1/sync/commands", {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      "x-device-id": identity.deviceId,
      "content-type": "application/json"
    },
    body: JSON.stringify({ commands })
  }), {
    DDL_DB: db,
    ENVIRONMENT: "test",
    ENABLE_TEST_METRICS: "true",
    SYNC_API_ENABLED: "true",
    FIREBASE_PROJECT_ID: firebaseTestProjectId,
    AUTH_TEST_JWKS: JSON.stringify(testJwks)
  });
}


describe("architecture sync Worker endpoint — local D1-compatible runtime", () => {
  it("accepts one valid pending command and atomically releases execution and claim", async () => {
    const identity = await seedTicket("sync-ticket-accepted");
    const cmd = await command("sync-ticket-accepted", "test-sync-accepted");
    const response = await send(identity, [cmd]);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.results[0].outcome).toBe("ACCEPTED");
    expect(body.results[0].version).toBe(2);
    const ticket = await db.prepare("SELECT status, version, pending_reason_code, updated_at FROM tickets WHERE ticket_id = ?")
      .bind("sync-ticket-accepted").first();
    expect(ticket.status).toBe("PENDING");
    expect(ticket.version).toBe(2);
    expect(ticket.pending_reason_code).toBe("WAITING_PARTS");
    expect(ticket.updated_at).toBeGreaterThan(1_000_000_000_000);
    const execution = await db.prepare("SELECT ended_at, end_reason_code FROM ticket_executions WHERE ticket_id = ?")
      .bind("sync-ticket-accepted").first();
    expect(execution.end_reason_code).toBe("SUBMIT_PENDING");
    expect(execution.ended_at).toBeGreaterThan(1_000_000_000_000);
    const claim = await db.prepare("SELECT state, end_reason_code FROM ticket_claims WHERE ticket_id = ?")
      .bind("sync-ticket-accepted").first();
    expect(claim).toEqual({ state: "RELEASED", end_reason_code: "SUBMIT_PENDING" });
    const claimTimestamp = await db.prepare("SELECT ended_at FROM ticket_claims WHERE ticket_id = ?")
      .bind("sync-ticket-accepted").first();
    expect(claimTimestamp.ended_at).toBeGreaterThan(1_000_000_000_000);
    const events = await db.prepare("SELECT COUNT(*) AS n, MAX(occurred_at) AS occurred_at FROM ticket_events WHERE command_id = ?")
      .bind("test-sync-accepted").first();
    const receipts = await db.prepare("SELECT COUNT(*) AS n, MAX(created_at) AS created_at FROM command_receipts WHERE command_id = ?")
      .bind("test-sync-accepted").first();
    expect(events.n).toBe(1);
    expect(events.occurred_at).toBeGreaterThan(1_000_000_000_000);
    expect(receipts.n).toBe(1);
    expect(receipts.created_at).toBeGreaterThan(1_000_000_000_000);
  });

  it("replays an identical command without duplicate state, event, or receipt writes", async () => {
    const identity = await seedTicket("sync-ticket-replay");
    const cmd = await command("sync-ticket-replay", "test-sync-replay");
    const first = await (await send(identity, [cmd])).json();
    const second = await (await send(identity, [cmd])).json();
    expect(first.results[0].outcome).toBe("ACCEPTED");
    expect(second.results[0].outcome).toBe("ACCEPTED");
    expect(second.results[0].replayed).toBe(true);
    const events = await db.prepare("SELECT COUNT(*) AS n FROM ticket_events WHERE command_id = ?")
      .bind("test-sync-replay").first();
    const receipts = await db.prepare("SELECT COUNT(*) AS n FROM command_receipts WHERE command_id = ?")
      .bind("test-sync-replay").first();
    expect(events.n).toBe(1);
    expect(receipts.n).toBe(1);
  });

  it("rejects command ID reuse with a different payload hash", async () => {
    const identity = await seedTicket("sync-ticket-reuse");
    const original = await command("sync-ticket-reuse", "test-sync-reuse");
    await send(identity, [original]);
    const altered = await command("sync-ticket-reuse", "test-sync-reuse", "WEATHER_DELAY");
    const response = await (await send(identity, [altered])).json();
    expect(response.results[0].outcome).toBe("REJECTED");
    expect(response.results[0].code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("records a stale version as a conflict without changing the Ticket or releasing its claim", async () => {
    const identity = await seedTicket("sync-ticket-stale");
    const stale = await command("sync-ticket-stale", "test-sync-stale", "WAITING_PARTS", 7);
    const response = await (await send(identity, [stale])).json();
    expect(response.results[0].outcome).toBe("CONFLICT");
    expect(response.results[0].code).toBe("STALE_VERSION_OR_STATE");
    const ticket = await db.prepare("SELECT status, version FROM tickets WHERE ticket_id = ?")
      .bind("sync-ticket-stale").first();
    expect(ticket).toEqual({ status: "IN_PROGRESS", version: 1 });
    const execution = await db.prepare("SELECT ended_at FROM ticket_executions WHERE ticket_id = ?")
      .bind("sync-ticket-stale").first();
    expect(execution.ended_at).toBeNull();
    const events = await db.prepare("SELECT COUNT(*) AS n FROM ticket_events WHERE command_id = ?")
      .bind("test-sync-stale").first();
    expect(events.n).toBe(0);
  });

  it("rejects revoked devices and invalid session tokens before processing commands", async () => {
    const identity = await seedTicket("sync-ticket-revoked");
    await db.prepare("UPDATE devices SET status='REVOKED', revoked_at=2, revoked_by=?, revoke_reason_code='DEVICE_LOST' WHERE device_id=?")
      .bind(identity.userId, identity.deviceId).run();
    const cmd = await command("sync-ticket-revoked", "test-sync-revoked");
    const revoked = await send(identity, [cmd]);
    expect(revoked.status).toBe(403);
    const invalid = await syncWorker.fetch(new Request("https://local.test/api/v1/sync/commands", {
      method: "POST", headers: {
        authorization: "Bearer invalid",
        "x-device-id": identity.deviceId,
        "content-type": "application/json"
      },
      body: JSON.stringify({ commands: [cmd] })
    }), {
      DDL_DB: db,
      ENVIRONMENT: "test",
      FIREBASE_PROJECT_ID: firebaseTestProjectId,
      AUTH_TEST_JWKS: JSON.stringify(testJwks),
      SYNC_API_ENABLED: "true"
    });
    expect(invalid.status).toBe(401);
  });

  it("processes each Ticket independently within a bounded batch", async () => {
    const a = await seedTicket("sync-ticket-batch-a");
    const b = await seedTicket("sync-ticket-batch-b");
    const accepted = await command("sync-ticket-batch-a", "test-sync-batch-a");
    const conflict = await command("sync-ticket-batch-b", "test-sync-batch-b", "WAITING_PARTS", 9);
    const response = await (await send(a, [accepted, conflict])).json();
    expect(response.results.map(item => item.outcome)).toEqual(["ACCEPTED", "CONFLICT"]);
    const ticketA = await db.prepare("SELECT status FROM tickets WHERE ticket_id = ?").bind("sync-ticket-batch-a").first();
    const ticketB = await db.prepare("SELECT status FROM tickets WHERE ticket_id = ?").bind("sync-ticket-batch-b").first();
    expect(ticketA.status).toBe("PENDING");
    expect(ticketB.status).toBe("IN_PROGRESS");
  });

  it("allows only one distinct concurrent command to transition the same Ticket version", async () => {
    const identity = await seedTicket("sync-ticket-concurrent-distinct");
    const first = await command("sync-ticket-concurrent-distinct", "test-sync-concurrent-a");
    const second = await command("sync-ticket-concurrent-distinct", "test-sync-concurrent-b");
    const responses = await Promise.all([
      send(identity, [first]),
      send(identity, [second])
    ]);
    const bodies = await Promise.all(responses.map(response => response.json()));
    const outcomes = bodies.map(body => body.results[0].outcome).sort();
    expect(outcomes).toEqual(["ACCEPTED", "CONFLICT"]);

    const ticket = await db.prepare(
      "SELECT status, version FROM tickets WHERE ticket_id=?"
    ).bind("sync-ticket-concurrent-distinct").first();
    expect(ticket).toEqual({ status: "PENDING", version: 2 });

    const events = await db.prepare(
      "SELECT COUNT(*) AS n FROM ticket_events WHERE ticket_id=? AND event_type='SUBMIT_PENDING'"
    ).bind("sync-ticket-concurrent-distinct").first();
    const receipts = await db.prepare(
      "SELECT COUNT(*) AS n, SUM(CASE WHEN outcome='ACCEPTED' THEN 1 ELSE 0 END) AS accepted FROM command_receipts WHERE entity_id=?"
    ).bind("sync-ticket-concurrent-distinct").first();
    const activeClaims = await db.prepare(
      "SELECT COUNT(*) AS n FROM ticket_claims WHERE ticket_id=? AND state='ACTIVE'"
    ).bind("sync-ticket-concurrent-distinct").first();
    const activeExecutions = await db.prepare(
      "SELECT COUNT(*) AS n FROM ticket_executions WHERE ticket_id=? AND ended_at IS NULL"
    ).bind("sync-ticket-concurrent-distinct").first();
    expect(events.n).toBe(1);
    expect(receipts).toEqual({ n: 2, accepted: 1 });
    expect(activeClaims.n).toBe(0);
    expect(activeExecutions.n).toBe(0);
  });

  it("replays identical concurrent command IDs without duplicate events or receipts", async () => {
    const identity = await seedTicket("sync-ticket-concurrent-identical");
    const cmd = await command("sync-ticket-concurrent-identical", "test-sync-concurrent-identical");
    const responses = await Promise.all([
      send(identity, [cmd]),
      send(identity, [cmd])
    ]);
    const bodies = await Promise.all(responses.map(response => response.json()));
    expect(bodies.every(body => body.results[0].outcome === "ACCEPTED")).toBe(true);

    const events = await db.prepare(
      "SELECT COUNT(*) AS n FROM ticket_events WHERE command_id=?"
    ).bind("test-sync-concurrent-identical").first();
    const receipts = await db.prepare(
      "SELECT COUNT(*) AS n FROM command_receipts WHERE command_id=?"
    ).bind("test-sync-concurrent-identical").first();
    expect(events.n).toBe(1);
    expect(receipts.n).toBe(1);
  });

});


describe("device registration invariant", () => {
  it("allows only one active device per user and requires explicit revocation before replacement", async () => {
    const identity = await seedTicket("sync-device-single-active");
    await expect(db.prepare(
      "INSERT INTO devices (device_id, user_id, status, registered_at) VALUES (?,?,'ACTIVE',3)"
    ).bind("second-active-device", identity.userId).run()).rejects.toThrow();

    await db.prepare(
      "UPDATE devices SET status='REVOKED', revoked_at=4, revoked_by=?, revoke_reason_code='DEVICE_REPLACED' WHERE device_id=?"
    ).bind(identity.userId, identity.deviceId).run();

    await db.prepare(
      "INSERT INTO devices (device_id, user_id, status, registered_at) VALUES (?,?,'ACTIVE',5)"
    ).bind("replacement-active-device", identity.userId).run();

    const active = await db.prepare(
      "SELECT device_id FROM devices WHERE user_id=? AND status='ACTIVE'"
    ).bind(identity.userId).all();
    expect(active.results.map(row => row.device_id)).toEqual(["replacement-active-device"]);
  });
});


describe("test-only diagnostic route exposure", () => {
  it("does not expose authentication diagnostics even when test metrics are enabled", async () => {
    const response = await syncWorker.fetch(
      new Request("https://local.test/api/v1/test/auth"),
      {
        ENVIRONMENT: "test",
        AUTH_MODE: "test-hs256",
        ENABLE_TEST_METRICS: "true"
      }
    );
    expect(response.status).toBe(404);
  });

  it("exposes only minimal canonical Ticket state through authenticated test-only inspection", async () => {
    const identity = await seedTicket("sync-ticket-test-inspect");
    const token = await tokenFor(identity.subject);
    const response = await syncWorker.fetch(new Request(
      "https://local.test/api/v1/test/inspect?ticketId=sync-ticket-test-inspect",
      { headers: { authorization: "Bearer " + token, "x-device-id": identity.deviceId } }
    ), {
      DDL_DB: db,
      ENVIRONMENT: "test",
      ENABLE_TEST_METRICS: "true",
      FIREBASE_PROJECT_ID: firebaseTestProjectId,
      AUTH_TEST_JWKS: JSON.stringify(testJwks)
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ticket).toEqual({
      ticket_id: "sync-ticket-test-inspect",
      status: "IN_PROGRESS",
      version: 1,
      active_claims: 1,
      active_executions: 1,
      event_count: 0
    });
    expect(Object.keys(body.ticket).sort()).toEqual([
      "active_claims", "active_executions", "event_count", "status", "ticket_id", "version"
    ]);
  });

  it("keeps test-only Ticket inspection disabled outside test environment", async () => {
    const response = await syncWorker.fetch(
      new Request("https://local.test/api/v1/test/inspect?ticketId=any"),
      { ENVIRONMENT: "production", ENABLE_TEST_METRICS: "true" }
    );
    expect(response.status).toBe(404);
  });
});
