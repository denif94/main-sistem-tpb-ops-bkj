// Local protocol model only; not an implemented production Worker handler. Tests run under vitest.ddl.config.js.
import { beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";

const db = env.DDL_DB;
const receiptLookup = `
  SELECT payload_sha256, outcome, response_json
  FROM command_receipts
  WHERE actor_user_id=? AND device_id=? AND command_id=?
`;

async function seed() {
  await db.batch([
    db.prepare("INSERT INTO customers (customer_id, customer_code, customer_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)")
      .bind("idem-c1", "IDEM-C1", "Idempotency Customer", "ACTIVE", 1, 1),
    db.prepare("INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)")
      .bind("idem-u1", "idem-auth-u1", "IDEM-001", "Idempotency User", "TECHNICIAN", "ACTIVE", 1, 1),
    db.prepare("INSERT INTO devices (device_id, user_id, device_label, status, registered_at, last_seen_at, revoked_at, revoked_by, revoke_reason_code) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind("idem-dev1", "idem-u1", "Idempotency Device", "ACTIVE", 1, null, null, null, null),
    db.prepare("INSERT INTO work_locations (work_location_id, customer_id, location_code, location_name, site_name, area_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind("idem-loc1", "idem-c1", "IDEM-LOC1", "Idempotency Location", "Site", "Area", "ACTIVE", 1, 1),
    db.prepare("INSERT INTO ticket_types (ticket_type_id, type_code, type_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)")
      .bind("idem-type1", "IDEM-TYPE1", "General", "ACTIVE", 1, 1),
    db.prepare("INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind("idem-ticket1", null, "idem-c1", "idem-loc1", "idem-type1", "NORMAL", "QUEUED", "Idempotency fixture", "idem-u1", 1, 1, null, 1, null, null, null, null)
  ]);
}

async function submitCommand({ commandId, payloadHash, expectedVersion, injectFailure = false }) {
  const existing = await db.prepare(receiptLookup)
    .bind("idem-u1", "idem-dev1", commandId).first();

  if (existing) {
    if (existing.payload_sha256 !== payloadHash) {
      return { kind: "IDEMPOTENCY_KEY_REUSED", replayed: false };
    }
    return { kind: "REPLAY", replayed: true, response: JSON.parse(existing.response_json) };
  }

  const response = {
    ok: true,
    ticketId: "idem-ticket1",
    status: "IN_PROGRESS",
    version: expectedVersion + 1
  };
  const eventId = injectFailure ? "idem-duplicate-event" : "idem-event-" + commandId;
  const receiptId = "idem-receipt-" + commandId;
  const statements = [
    db.prepare("UPDATE tickets SET status='IN_PROGRESS', updated_at=10, version=version+1 WHERE ticket_id='idem-ticket1' AND status='QUEUED' AND version=?")
      .bind(expectedVersion),
    db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) SELECT ?, ticket_id, 'WORK_STARTED', 'idem-u1', 10, 'QUEUED', 'IN_PROGRESS', version, ?, NULL, NULL FROM tickets WHERE ticket_id='idem-ticket1' AND status='IN_PROGRESS' AND version=?")
      .bind(eventId, commandId, expectedVersion + 1),
    db.prepare("INSERT INTO command_receipts (receipt_id, actor_user_id, device_id, command_id, command_type, payload_sha256, outcome, entity_type, entity_id, response_json, created_at) SELECT ?, 'idem-u1', 'idem-dev1', ?, 'START_WORK', ?, 'ACCEPTED', 'TICKET', 'idem-ticket1', ?, 10 WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id='idem-ticket1' AND status='IN_PROGRESS' AND version=?)")
      .bind(receiptId, commandId, payloadHash, JSON.stringify(response), expectedVersion + 1)
  ];

  try {
    const results = await db.batch(statements);
    const changed = Number(results[0]?.meta?.changes ?? 0);
    if (changed !== 1) return { kind: "STALE_VERSION", replayed: false };
    const stored = await db.prepare(receiptLookup)
      .bind("idem-u1", "idem-dev1", commandId).first();
    return { kind: "ACCEPTED", replayed: false, response: JSON.parse(stored.response_json) };
  } catch (error) {
    if (injectFailure) throw error;
    throw error;
  }
}

describe("PT TPB command receipt protocol — local Workers D1-compatible model", () => {
  beforeAll(seed);

  it("replays the stored response for the same command ID and payload without duplicate writes", async () => {
    const first = await submitCommand({
      commandId: "idem-cmd-1",
      payloadHash: "a".repeat(64),
      expectedVersion: 1
    });
    expect(first.kind).toBe("ACCEPTED");
    const before = await db.prepare("SELECT COUNT(*) AS n FROM ticket_events WHERE command_id='idem-cmd-1'").first();

    const replay = await submitCommand({
      commandId: "idem-cmd-1",
      payloadHash: "a".repeat(64),
      expectedVersion: 1
    });
    const after = await db.prepare("SELECT COUNT(*) AS n FROM ticket_events WHERE command_id='idem-cmd-1'").first();
    expect(replay.kind).toBe("REPLAY");
    expect(replay.response).toEqual(first.response);
    expect(Number(after.n)).toBe(Number(before.n));
    const ticket = await db.prepare("SELECT status, version FROM tickets WHERE ticket_id='idem-ticket1'").first();
    expect(ticket.status).toBe("IN_PROGRESS");
    expect(Number(ticket.version)).toBe(2);
  });

  it("rejects reuse of the same command ID with a different payload hash", async () => {
    const result = await submitCommand({
      commandId: "idem-cmd-1",
      payloadHash: "b".repeat(64),
      expectedVersion: 1
    });
    expect(result.kind).toBe("IDEMPOTENCY_KEY_REUSED");
    const receipts = await db.prepare("SELECT COUNT(*) AS n FROM command_receipts WHERE command_id='idem-cmd-1'").first();
    expect(Number(receipts.n)).toBe(1);
  });

  it("does not create a receipt when the expected Ticket version is stale", async () => {
    const result = await submitCommand({
      commandId: "idem-cmd-stale",
      payloadHash: "c".repeat(64),
      expectedVersion: 1
    });
    expect(result.kind).toBe("STALE_VERSION");
    const receipt = await db.prepare("SELECT COUNT(*) AS n FROM command_receipts WHERE command_id='idem-cmd-stale'").first();
    expect(Number(receipt.n)).toBe(0);
  });

  it("rolls back Ticket state, event, and receipt together when a batch statement fails", async () => {
    await db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
      .bind("idem-duplicate-event", "idem-ticket1", "FIXTURE", "idem-u1", 2, null, null, 1, "fixture", null, null).run();

    await expect(submitCommand({
      commandId: "idem-cmd-rollback",
      payloadHash: "d".repeat(64),
      expectedVersion: 1,
      injectFailure: true
    })).rejects.toThrow();

    const ticket = await db.prepare("SELECT status, version FROM tickets WHERE ticket_id='idem-ticket1'").first();
    const receipt = await db.prepare("SELECT COUNT(*) AS n FROM command_receipts WHERE command_id='idem-cmd-rollback'").first();
    const event = await db.prepare("SELECT COUNT(*) AS n FROM ticket_events WHERE command_id='idem-cmd-rollback'").first();
    expect(ticket.status).toBe("QUEUED");
    expect(Number(ticket.version)).toBe(1);
    expect(Number(receipt.n)).toBe(0);
    expect(Number(event.n)).toBe(0);
  });
});
