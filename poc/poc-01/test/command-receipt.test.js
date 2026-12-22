// Local protocol model only; not an implemented production Worker handler. Tests run under vitest.ddl.config.js.
import { beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";

const db = env.DDL_DB;
const receiptLookup = `
  SELECT payload_sha256, outcome, response_json
  FROM command_receipts
  WHERE actor_user_id=? AND device_id=? AND command_id=?
`;

async function seedMaster() {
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
      .bind("idem-type1", "IDEM-TYPE1", "General", "ACTIVE", 1, 1)
  ]);
}

async function seedTicket(ticketId, { status = "QUEUED", version = 1 } = {}) {
  await db.prepare("INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(ticketId, null, "idem-c1", "idem-loc1", "idem-type1", "NORMAL", status, "Idempotency fixture", "idem-u1", 1, 1, null, version, null, null, null, null).run();
}

async function submitCommand({ ticketId, commandId, payloadHash, expectedVersion, injectFailure = false }) {
  // Authenticate the bound user/device before either executing or replaying a receipt.
  const principal = await db.prepare(`
    SELECT u.status AS user_status, d.status AS device_status
    FROM users u
    JOIN devices d ON d.user_id = u.user_id
    WHERE u.user_id = 'idem-u1' AND d.device_id = 'idem-dev1'
  `).first();
  if (!principal || principal.user_status !== "ACTIVE" || principal.device_status !== "ACTIVE") {
    return { kind: "UNAUTHORIZED", replayed: false };
  }

  const existing = await db.prepare(receiptLookup)
    .bind("idem-u1", "idem-dev1", commandId).first();

  if (existing) {
    if (existing.payload_sha256 !== payloadHash) {
      return { kind: "IDEMPOTENCY_KEY_REUSED", replayed: false };
    }
    return existing.outcome === "CONFLICT"
      ? { kind: "CONFLICT_REPLAY", replayed: true, response: JSON.parse(existing.response_json) }
      : { kind: "REPLAY", replayed: true, response: JSON.parse(existing.response_json) };
  }

  const response = {
    ok: true,
    ticketId,
    status: "IN_PROGRESS",
    version: expectedVersion + 1
  };
  const eventId = injectFailure ? "idem-duplicate-event" : "idem-event-" + commandId;
  const receiptId = "idem-receipt-" + commandId;
  const statements = [
    db.prepare("UPDATE tickets SET status='IN_PROGRESS', updated_at=10, version=version+1 WHERE ticket_id=? AND status='QUEUED' AND version=?")
      .bind(ticketId, expectedVersion),
    // changes() must be 1 from the immediately preceding Ticket UPDATE.
    // Checking only the resulting Ticket state is unsafe: a competing command
    // may already have produced that state after this command's UPDATE lost.
    db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) SELECT ?, ticket_id, 'WORK_STARTED', 'idem-u1', 10, 'QUEUED', 'IN_PROGRESS', version, ?, NULL, NULL FROM tickets WHERE ticket_id=? AND status='IN_PROGRESS' AND version=? AND changes()=1")
      .bind(eventId, commandId, ticketId, expectedVersion + 1),
    // This receipt is inserted only if the event insert above succeeded.
    db.prepare("INSERT INTO command_receipts (receipt_id, actor_user_id, device_id, command_id, command_type, payload_sha256, outcome, entity_type, entity_id, response_json, created_at) SELECT ?, 'idem-u1', 'idem-dev1', ?, 'START_WORK', ?, 'ACCEPTED', 'TICKET', ?, ?, 10 WHERE changes()=1")
      .bind(receiptId, commandId, payloadHash, ticketId, JSON.stringify(response))
  ];

  const results = await db.batch(statements);
  const changed = Number(results[0]?.meta?.changes ?? 0);
  if (changed !== 1) {
    // A concurrent request may have won with this same idempotency key.
    // Re-read the canonical receipt before returning a stale-version result.
    const racedReceipt = await db.prepare(receiptLookup)
      .bind("idem-u1", "idem-dev1", commandId).first();
    if (racedReceipt) {
      if (racedReceipt.payload_sha256 !== payloadHash) {
        return { kind: "IDEMPOTENCY_KEY_REUSED", replayed: false };
      }
      return racedReceipt.outcome === "CONFLICT"
        ? { kind: "CONFLICT_REPLAY", replayed: true, response: JSON.parse(racedReceipt.response_json) }
        : { kind: "REPLAY", replayed: true, response: JSON.parse(racedReceipt.response_json) };
    }

    const current = await db.prepare(
      "SELECT status, version FROM tickets WHERE ticket_id=?"
    ).bind(ticketId).first();

    // Missing entities and same-version invalid transitions are not stale-version
    // conflicts; do not persist them as terminal command receipts.
    if (!current) return { kind: "NOT_FOUND", replayed: false };
    if (Number(current.version) === Number(expectedVersion)) {
      return {
        kind: "INVALID_STATE",
        replayed: false,
        currentStatus: current.status,
        currentVersion: Number(current.version)
      };
    }

    const conflictResponse = {
      ok: false,
      code: "STALE_VERSION",
      ticketId,
      expectedVersion,
      currentVersion: Number(current.version),
      currentStatus: current.status
    };
    await db.prepare(`
      INSERT OR IGNORE INTO command_receipts (
        receipt_id, actor_user_id, device_id, command_id, command_type,
        payload_sha256, outcome, entity_type, entity_id, response_json, created_at
      )
      VALUES (?, 'idem-u1', 'idem-dev1', ?, 'START_WORK', ?, 'CONFLICT',
        'TICKET', ?, ?, 10)
    `).bind(
      "idem-receipt-" + commandId, commandId, payloadHash, ticketId,
      JSON.stringify(conflictResponse)
    ).run();

    const canonical = await db.prepare(receiptLookup)
      .bind("idem-u1", "idem-dev1", commandId).first();
    if (canonical.payload_sha256 !== payloadHash) {
      return { kind: "IDEMPOTENCY_KEY_REUSED", replayed: false };
    }
    return canonical.outcome === "CONFLICT"
      ? { kind: "STALE_VERSION", replayed: false, response: JSON.parse(canonical.response_json) }
      : { kind: "REPLAY", replayed: true, response: JSON.parse(canonical.response_json) };
  }
  const stored = await db.prepare(receiptLookup)
    .bind("idem-u1", "idem-dev1", commandId).first();
  return { kind: "ACCEPTED", replayed: false, response: JSON.parse(stored.response_json) };
}

describe("PT TPB command receipt protocol — local Workers D1-compatible model", () => {
  beforeAll(seedMaster);

  it("replays the stored response for the same command ID and payload without duplicate writes", async () => {
    const ticketId = "idem-ticket-replay";
    await seedTicket(ticketId);
    const first = await submitCommand({
      ticketId, commandId: "idem-cmd-1", payloadHash: "a".repeat(64), expectedVersion: 1
    });
    expect(first.kind).toBe("ACCEPTED");
    const before = await db.prepare("SELECT COUNT(*) AS n FROM ticket_events WHERE command_id='idem-cmd-1'").first();

    const replay = await submitCommand({
      ticketId, commandId: "idem-cmd-1", payloadHash: "a".repeat(64), expectedVersion: 1
    });
    const after = await db.prepare("SELECT COUNT(*) AS n FROM ticket_events WHERE command_id='idem-cmd-1'").first();
    expect(replay.kind).toBe("REPLAY");
    expect(replay.response).toEqual(first.response);
    expect(Number(after.n)).toBe(Number(before.n));
    const ticket = await db.prepare("SELECT status, version FROM tickets WHERE ticket_id=?").bind(ticketId).first();
    expect(ticket.status).toBe("IN_PROGRESS");
    expect(Number(ticket.version)).toBe(2);
  });

  it("rejects reuse of the same command ID with a different payload hash", async () => {
    const result = await submitCommand({
      ticketId: "idem-ticket-replay", commandId: "idem-cmd-1",
      payloadHash: "b".repeat(64), expectedVersion: 1
    });
    expect(result.kind).toBe("IDEMPOTENCY_KEY_REUSED");
    const receipts = await db.prepare("SELECT COUNT(*) AS n FROM command_receipts WHERE command_id='idem-cmd-1'").first();
    expect(Number(receipts.n)).toBe(1);
  });

  it("persists a terminal conflict receipt when the Ticket version has advanced", async () => {
    const ticketId = "idem-ticket-stale";
    await seedTicket(ticketId, { status: "IN_PROGRESS", version: 2 });
    const result = await submitCommand({
      ticketId, commandId: "idem-cmd-stale", payloadHash: "c".repeat(64), expectedVersion: 1
    });
    expect(result.kind).toBe("STALE_VERSION");
    const receipt = await db.prepare("SELECT outcome, response_json FROM command_receipts WHERE command_id='idem-cmd-stale'").first();
    const event = await db.prepare("SELECT COUNT(*) AS n FROM ticket_events WHERE command_id='idem-cmd-stale'").first();
    expect(receipt.outcome).toBe("CONFLICT");
    expect(JSON.parse(receipt.response_json)).toEqual(result.response);
    expect(Number(event.n)).toBe(0);
  });

  it("does not persist a receipt for a missing Ticket or a same-version invalid state", async () => {
    const missing = await submitCommand({
      ticketId: "idem-ticket-does-not-exist", commandId: "idem-cmd-not-found",
      payloadHash: "4".repeat(64), expectedVersion: 1
    });
    expect(missing.kind).toBe("NOT_FOUND");

    const invalidTicketId = "idem-ticket-invalid-state";
    await seedTicket(invalidTicketId, { status: "IN_PROGRESS", version: 1 });
    const invalid = await submitCommand({
      ticketId: invalidTicketId, commandId: "idem-cmd-invalid-state",
      payloadHash: "5".repeat(64), expectedVersion: 1
    });
    expect(invalid.kind).toBe("INVALID_STATE");

    const receipts = await db.prepare(
      "SELECT COUNT(*) AS n FROM command_receipts WHERE command_id IN ('idem-cmd-not-found','idem-cmd-invalid-state')"
    ).first();
    expect(Number(receipts.n)).toBe(0);
  });

  it("does not execute or replay commands from a revoked device", async () => {
    await db.prepare(
      "UPDATE devices SET status='REVOKED', revoked_at=20, revoked_by='idem-u1', revoke_reason_code='TEST_REVOKE' WHERE device_id='idem-dev1'"
    ).run();

    const result = await submitCommand({
      ticketId: "idem-ticket-revoked-device", commandId: "idem-cmd-revoked-device",
      payloadHash: "6".repeat(64), expectedVersion: 1
    });
    expect(result.kind).toBe("UNAUTHORIZED");

    const receipt = await db.prepare(
      "SELECT COUNT(*) AS n FROM command_receipts WHERE command_id='idem-cmd-revoked-device'"
    ).first();
    expect(Number(receipt.n)).toBe(0);

    await db.prepare(
      "UPDATE devices SET status='ACTIVE', revoked_at=NULL, revoked_by=NULL, revoke_reason_code=NULL WHERE device_id='idem-dev1'"
    ).run();
  });

  it("rolls back Ticket state, event, and receipt together when a batch statement fails", async () => {
    const ticketId = "idem-ticket-rollback";
    await seedTicket(ticketId);
    await db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
      .bind("idem-duplicate-event", ticketId, "FIXTURE", "idem-u1", 2, null, null, 1, "fixture", null, null).run();

    await expect(submitCommand({
      ticketId, commandId: "idem-cmd-rollback", payloadHash: "d".repeat(64),
      expectedVersion: 1, injectFailure: true
    })).rejects.toThrow();

    const ticket = await db.prepare("SELECT status, version FROM tickets WHERE ticket_id=?").bind(ticketId).first();
    const receipt = await db.prepare("SELECT COUNT(*) AS n FROM command_receipts WHERE command_id='idem-cmd-rollback'").first();
    const event = await db.prepare("SELECT COUNT(*) AS n FROM ticket_events WHERE command_id='idem-cmd-rollback'").first();
    expect(ticket.status).toBe("QUEUED");
    expect(Number(ticket.version)).toBe(1);
    expect(Number(receipt.n)).toBe(0);
    expect(Number(event.n)).toBe(0);
  });

  it("returns the same stored response when identical command IDs race concurrently", async () => {
    const ticketId = "idem-ticket-race-same";
    await seedTicket(ticketId);
    const input = {
      ticketId,
      commandId: "idem-cmd-race-same",
      payloadHash: "e".repeat(64),
      expectedVersion: 1
    };

    const outcomes = await Promise.all([
      submitCommand(input),
      submitCommand(input)
    ]);
    expect(outcomes.map(x => x.kind).sort()).toEqual(["ACCEPTED", "REPLAY"]);
    expect(outcomes[0].response).toEqual(outcomes[1].response);

    const ticket = await db.prepare("SELECT status, version FROM tickets WHERE ticket_id=?").bind(ticketId).first();
    const receipt = await db.prepare("SELECT COUNT(*) AS n FROM command_receipts WHERE command_id=?").bind(input.commandId).first();
    const events = await db.prepare("SELECT COUNT(*) AS n FROM ticket_events WHERE command_id=?").bind(input.commandId).first();
    expect(ticket.status).toBe("IN_PROGRESS");
    expect(Number(ticket.version)).toBe(2);
    expect(Number(receipt.n)).toBe(1);
    expect(Number(events.n)).toBe(1);
  });

  it("rejects a concurrent reuse of one command ID with different payload hashes", async () => {
    const ticketId = "idem-ticket-race-different";
    await seedTicket(ticketId);
    const commandId = "idem-cmd-race-different";
    const outcomes = await Promise.all([
      submitCommand({
        ticketId, commandId, payloadHash: "f".repeat(64), expectedVersion: 1
      }),
      submitCommand({
        ticketId, commandId, payloadHash: "0".repeat(64), expectedVersion: 1
      })
    ]);

    expect(outcomes.filter(x => x.kind === "ACCEPTED")).toHaveLength(1);
    expect(outcomes.filter(x => x.kind === "IDEMPOTENCY_KEY_REUSED")).toHaveLength(1);
    const receipt = await db.prepare("SELECT payload_sha256 FROM command_receipts WHERE command_id=?").bind(commandId).first();
    expect(["f".repeat(64), "0".repeat(64)]).toContain(receipt.payload_sha256);
    const events = await db.prepare("SELECT COUNT(*) AS n FROM ticket_events WHERE command_id=?").bind(commandId).first();
    expect(Number(events.n)).toBe(1);
  });

  it("syncs independent Ticket commands separately and preserves a stale offline work packet", async () => {
    const acceptedTicketId = "idem-ticket-sync-accepted";
    const conflictedTicketId = "idem-ticket-sync-conflict";
    await seedTicket(acceptedTicketId, { status: "QUEUED", version: 1 });
    // Simulate another authorized actor changing this Ticket while the device is offline.
    await seedTicket(conflictedTicketId, { status: "IN_PROGRESS", version: 2 });

    // Client-side durable-outbox model. Evidence stays attached to the local packet
    // until the server returns an acknowledgement for that exact Ticket command.
    const localOutbox = [
      {
        ticketId: acceptedTicketId,
        commandId: "idem-sync-accepted",
        payloadHash: "1".repeat(64),
        expectedVersion: 1,
        evidence: [{ localId: "photo-a", sha256: "a".repeat(64) }]
      },
      {
        ticketId: conflictedTicketId,
        commandId: "idem-sync-conflict",
        payloadHash: "2".repeat(64),
        expectedVersion: 1,
        evidence: [{ localId: "photo-b", sha256: "b".repeat(64) }]
      }
    ];

    const acknowledgements = [];
    const conflicts = [];
    for (const packet of [...localOutbox]) {
      const result = await submitCommand({
        ticketId: packet.ticketId,
        commandId: packet.commandId,
        payloadHash: packet.payloadHash,
        expectedVersion: packet.expectedVersion
      });
      if (result.kind === "ACCEPTED" || result.kind === "REPLAY") {
        acknowledgements.push({ ticketId: packet.ticketId, response: result.response });
        const index = localOutbox.findIndex(x => x.commandId === packet.commandId);
        if (index >= 0) localOutbox.splice(index, 1);
      } else {
        conflicts.push({ ticketId: packet.ticketId, kind: result.kind });
      }
    }

    expect(acknowledgements).toHaveLength(1);
    expect(acknowledgements[0].ticketId).toBe(acceptedTicketId);
    expect(conflicts).toEqual([{ ticketId: conflictedTicketId, kind: "STALE_VERSION" }]);
    expect(localOutbox).toHaveLength(1);
    expect(localOutbox[0].ticketId).toBe(conflictedTicketId);
    expect(localOutbox[0].evidence).toEqual([
      { localId: "photo-b", sha256: "b".repeat(64) }
    ]);

    const accepted = await db.prepare("SELECT status, version FROM tickets WHERE ticket_id=?")
      .bind(acceptedTicketId).first();
    const conflicted = await db.prepare("SELECT status, version FROM tickets WHERE ticket_id=?")
      .bind(conflictedTicketId).first();
    expect(accepted.status).toBe("IN_PROGRESS");
    expect(Number(accepted.version)).toBe(2);
    expect(conflicted.status).toBe("IN_PROGRESS");
    expect(Number(conflicted.version)).toBe(2);

    const conflictReceipt = await db.prepare(
      "SELECT outcome FROM command_receipts WHERE command_id='idem-sync-conflict'"
    ).first();
    expect(conflictReceipt.outcome).toBe("CONFLICT");

  });


  it("replays a terminal STALE_VERSION conflict without re-evaluating or deleting local evidence", async () => {
    const ticketId = "idem-ticket-conflict-replay";
    const commandId = "idem-cmd-conflict-replay";
    await seedTicket(ticketId, { status: "QUEUED", version: 2 });
    const packet = {
      ticketId, commandId, payloadHash: "9".repeat(64), expectedVersion: 1,
      evidence: [{ localId: "conflict-photo", sha256: "d".repeat(64) }]
    };

    const first = await submitCommand(packet);
    expect(first.kind).toBe("STALE_VERSION");
    const retry = await submitCommand(packet);
    expect(retry.kind).toBe("CONFLICT_REPLAY");
    expect(retry.response).toEqual(first.response);
    expect(packet.evidence).toHaveLength(1);

    const receipt = await db.prepare(
      "SELECT outcome FROM command_receipts WHERE command_id=?"
    ).bind(commandId).first();
    expect(receipt.outcome).toBe("CONFLICT");

    const reused = await submitCommand({ ...packet, payloadHash: "8".repeat(64) });
    expect(reused.kind).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("allows reconciliation only through a new command ID and the current Ticket version", async () => {
    const ticketId = "idem-ticket-conflict-resolved";
    await seedTicket(ticketId, { status: "QUEUED", version: 2 });
    const stale = await submitCommand({
      ticketId, commandId: "idem-cmd-before-reconcile",
      payloadHash: "7".repeat(64), expectedVersion: 1
    });
    expect(stale.kind).toBe("STALE_VERSION");

    const reconciled = await submitCommand({
      ticketId, commandId: "idem-cmd-after-reconcile",
      payloadHash: "6".repeat(64), expectedVersion: 2
    });
    expect(reconciled.kind).toBe("ACCEPTED");
    expect(reconciled.response.version).toBe(3);

    const oldReceipt = await db.prepare(
      "SELECT outcome FROM command_receipts WHERE command_id='idem-cmd-before-reconcile'"
    ).first();
    const newReceipt = await db.prepare(
      "SELECT outcome FROM command_receipts WHERE command_id='idem-cmd-after-reconcile'"
    ).first();
    expect(oldReceipt.outcome).toBe("CONFLICT");
    expect(newReceipt.outcome).toBe("ACCEPTED");
  });

  it("replays an accepted command after a simulated lost acknowledgement without duplicate writes", async () => {
    const ticketId = "idem-ticket-lost-ack";
    const commandId = "idem-cmd-lost-ack";
    await seedTicket(ticketId);

    const localOutbox = [{
      ticketId,
      commandId,
      payloadHash: "3".repeat(64),
      expectedVersion: 1,
      evidence: [{ localId: "photo-lost-ack", sha256: "c".repeat(64) }]
    }];

    // Server commits, but the client simulates a dropped response and keeps its outbox item.
    const firstServerResult = await submitCommand(localOutbox[0]);
    expect(firstServerResult.kind).toBe("ACCEPTED");
    expect(localOutbox).toHaveLength(1);

    const eventBeforeRetry = await db.prepare(
      "SELECT COUNT(*) AS n FROM ticket_events WHERE command_id=?"
    ).bind(commandId).first();
    const receiptBeforeRetry = await db.prepare(
      "SELECT COUNT(*) AS n FROM command_receipts WHERE command_id=?"
    ).bind(commandId).first();

    // Client retries the exact same command after reconnecting.
    const retryResult = await submitCommand(localOutbox[0]);
    expect(retryResult.kind).toBe("REPLAY");
    expect(retryResult.response).toEqual(firstServerResult.response);

    const eventAfterRetry = await db.prepare(
      "SELECT COUNT(*) AS n FROM ticket_events WHERE command_id=?"
    ).bind(commandId).first();
    const receiptAfterRetry = await db.prepare(
      "SELECT COUNT(*) AS n FROM command_receipts WHERE command_id=?"
    ).bind(commandId).first();
    const ticket = await db.prepare(
      "SELECT status, version FROM tickets WHERE ticket_id=?"
    ).bind(ticketId).first();

    expect(Number(eventAfterRetry.n)).toBe(Number(eventBeforeRetry.n));
    expect(Number(receiptAfterRetry.n)).toBe(Number(receiptBeforeRetry.n));
    expect(ticket.status).toBe("IN_PROGRESS");
    expect(Number(ticket.version)).toBe(2);

    // Only a confirmed acknowledgement permits local outbox removal.
    if (retryResult.kind === "ACCEPTED" || retryResult.kind === "REPLAY") {
      localOutbox.splice(0, 1);
    }
    expect(localOutbox).toHaveLength(0);
  });
});
