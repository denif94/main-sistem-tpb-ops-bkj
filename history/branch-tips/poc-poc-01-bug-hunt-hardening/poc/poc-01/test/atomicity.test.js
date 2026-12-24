import { beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import {
  claimGroup, startWork, registerIdentity, closeIdentityAndDeactivate,
  allocateTicket, createGroupWithFirstTicket, cancelGroup, completeTicket, injectAtomicFailure
} from "../src/operations.js";
import worker from "../src/index.js";

const db = env.DB;
const id = (prefix) => prefix + "-" + crypto.randomUUID();

async function seedGroup(ticketCount = 3) {
  const groupId = id("group");
  const first = await createGroupWithFirstTicket(db, {
    groupId, ticketId: id("ticket")
  });
  const ticketIds = [first.ticket.ticket_id];
  for (let i = 1; i < ticketCount; i++) {
    const ticketId = id("ticket");
    await allocateTicket(db, { ticketId, groupId });
    ticketIds.push(ticketId);
  }
  return { groupId, ticketIds };
}

async function concurrentMap(items, limit, mapper) {
  const output = [];
  for (let i = 0; i < items.length; i += limit) {
    output.push(...await Promise.all(items.slice(i, i + limit).map(mapper)));
  }
  return output;
}

async function count(sql, ...values) {
  const row = await db.prepare(sql).bind(...values).first();
  return row?.n ?? 0;
}

describe("POC-01 D1 atomicity and concurrency", () => {
  beforeEach(async () => {
    await db.exec(`
      DROP TRIGGER IF EXISTS force_group_claim_link_miss;
      DROP TRIGGER IF EXISTS force_start_status_miss;
      DROP TRIGGER IF EXISTS force_first_ticket_insert_miss;
      DROP TRIGGER IF EXISTS force_api_claim_link_miss;
    `);
    await db.exec("DELETE FROM audit_events; DELETE FROM processor_locks; DELETE FROM group_claim_tickets; DELETE FROM group_claims; DELETE FROM device_identity_registry; DELETE FROM devices; DELETE FROM tickets; DELETE FROM ticket_groups;");
    await db.exec("INSERT OR IGNORE INTO reference_sequences(sequence_name, next_value) VALUES ('TICKET', 1), ('GROUP', 1); UPDATE reference_sequences SET next_value = 1;");
  });

  it("A: allows exactly one winner across 20 simultaneous Group Batch Claims, repeated 100 rounds", async () => {
    for (let round = 0; round < 100; round++) {
      const { groupId } = await seedGroup(4);
      const attempts = await Promise.allSettled(
        Array.from({ length: 20 }, (_, i) =>
          claimGroup(db, {
            groupId, claimId: id("claim"), actorId: "actor-" + i
          })
        )
      );
      const winners = attempts.filter(x => x.status === "fulfilled");
      const rejected = attempts.filter(x => x.status === "rejected");
      expect(winners).toHaveLength(1);
      expect(rejected.every(x => x.reason?.code === "CONFLICT")).toBe(true);
      expect(await count(
        "SELECT COUNT(*) AS n FROM group_claims WHERE ticket_group_id = ? AND released_at IS NULL",
        groupId
      )).toBe(1);
      expect(await count(
        "SELECT COUNT(*) AS n FROM group_claim_tickets gct JOIN tickets t ON t.ticket_id = gct.ticket_id WHERE t.ticket_group_id = ?",
        groupId
      )).toBe(4);
      expect(await count(
        "SELECT COUNT(*) AS n FROM (SELECT ticket_id FROM group_claim_tickets GROUP BY ticket_id HAVING COUNT(*) > 1)"
      )).toBe(0);
    }
  }, 300000);

  it("B: permits exactly one active Processor Lock under 20 simultaneous Start Work attempts, repeated 100 rounds", async () => {
    for (let round = 0; round < 100; round++) {
      const { groupId, ticketIds } = await seedGroup(1);
      await claimGroup(db, { groupId, claimId: id("claim"), actorId: "batch-claimer" });
      const ticketId = ticketIds[0];
      const attempts = await Promise.allSettled(
        Array.from({ length: 20 }, (_, i) =>
          startWork(db, { ticketId, lockId: id("lock"), actorId: "processor-" + i })
        )
      );
      const winners = attempts.filter(x => x.status === "fulfilled");
      const rejected = attempts.filter(x => x.status === "rejected");
      expect(winners).toHaveLength(1);
      expect(rejected.every(x => x.reason?.code === "CONFLICT")).toBe(true);
      expect(await count(
        "SELECT COUNT(*) AS n FROM processor_locks WHERE ticket_id = ? AND released_at IS NULL",
        ticketId
      )).toBe(1);
      const winner = await db.prepare(
        "SELECT actor_id FROM processor_locks WHERE ticket_id = ? AND released_at IS NULL"
      ).bind(ticketId).first();
      const ticket = await db.prepare(
        "SELECT status FROM tickets WHERE ticket_id = ?"
      ).bind(ticketId).first();
      expect(ticket.status).toBe("IN_PROGRESS");
      expect(winner.actor_id).toBeTruthy();
    }
  }, 300000);

  it("C: enforces same-type identity uniqueness across GPS/Dashcam and permits reuse only after closure", async () => {
    for (const identityType of ["IMEI", "SN", "UNIT_ID", "GSM"]) {
      const value = identityType + "-SHARED-001";
      const originalDeviceId = id("gps");
      const originalIdentityId = id("identity");
      await registerIdentity(db, {
        identityId: originalIdentityId, deviceId: originalDeviceId, category: "GPS",
        identityType, value: " " + value.toLowerCase() + " "
      });
      const duplicateDeviceId = id("dashcam");
      await expect(registerIdentity(db, {
        identityId: id("identity"), deviceId: duplicateDeviceId, category: "DASHCAM",
        identityType, value
      })).rejects.toBeTruthy();

      expect(await count(
        "SELECT COUNT(*) AS n FROM devices WHERE device_id = ?",
        duplicateDeviceId
      )).toBe(0);

      await closeIdentityAndDeactivate(db, {
        deviceId: originalDeviceId, identityId: originalIdentityId
      });
      await expect(registerIdentity(db, {
        identityId: id("identity"), deviceId: id("replacement"), category: "DASHCAM",
        identityType, value
      })).resolves.toBeTruthy();
    }

    await db.prepare(
      "INSERT INTO devices(device_id, device_category, status) VALUES (?, 'GPS', 'ACTIVE'), (?, 'DASHCAM', 'ACTIVE')"
    ).bind(id("optional-null-1"), id("optional-null-2")).run();
    expect(await count(
      "SELECT COUNT(*) AS n FROM devices WHERE status = 'ACTIVE'"
    )).toBe(6);
  });

  it("D: allocates 10,000 Ticket and 2,000 Group references concurrently without duplicates", async () => {
    const groupIds = Array.from({ length: 2000 }, () => id("group"));
    const groups = await concurrentMap(groupIds, 50, groupId =>
      createGroupWithFirstTicket(db, { groupId, ticketId: id("ticket") })
    );
    expect(new Set(groups.map(x => x.group.ticket_group_number)).size).toBe(2000);

    const firstTickets = groups.map(x => x.ticket);
    const extraTicketIds = Array.from({ length: 8000 }, () => id("ticket"));
    const extraTickets = await concurrentMap(extraTicketIds, 50, ticketId =>
      allocateTicket(db, { ticketId, groupId: groupIds[0] })
    );
    const tickets = [...firstTickets, ...extraTickets];
    expect(new Set(tickets.map(x => x.ticket_number)).size).toBe(10000);
    expect(tickets).toHaveLength(10000);
    const firstTicket = tickets[0];
    const originalReference = firstTicket.ticket_number;
    await db.prepare(`
      UPDATE tickets
      SET provisional_customer_input = ?, resolved_customer_id = ?, resolved_location_id = ?
      WHERE ticket_id = ?
    `).bind("Legacy Customer Input", "customer-resolved-1", "location-resolved-1", firstTicket.ticket_id).run();
    const afterResolution = await db.prepare(
      "SELECT ticket_number FROM tickets WHERE ticket_id = ?"
    ).bind(firstTicket.ticket_id).first();
    expect(afterResolution.ticket_number).toBe(originalReference);

    const beforeFailedInsert = await db.prepare(
      "SELECT next_value FROM reference_sequences WHERE sequence_name = 'TICKET'"
    ).first();
    await expect(allocateTicket(db, {
      ticketId: id("orphan-ticket"), groupId: "missing-group"
    })).rejects.toBeTruthy();
    const afterFailedInsert = await db.prepare(
      "SELECT next_value FROM reference_sequences WHERE sequence_name = 'TICKET'"
    ).first();
    expect(afterFailedInsert.next_value).toBe(beforeFailedInsert.next_value);
    const sequence = afterFailedInsert;
    expect(sequence.next_value).toBe(10001);

    const groupSequenceBefore = await db.prepare(
      "SELECT next_value FROM reference_sequences WHERE sequence_name = 'GROUP'"
    ).first();
    const orphanGroupId = id("orphan-group");
    await expect(createGroupWithFirstTicket(db, {
      groupId: orphanGroupId, ticketId: firstTicket.ticket_id
    })).rejects.toBeTruthy();
    const orphanGroup = await db.prepare(
      "SELECT ticket_group_id FROM ticket_groups WHERE ticket_group_id = ?"
    ).bind(orphanGroupId).first();
    const groupSequenceAfter = await db.prepare(
      "SELECT next_value FROM reference_sequences WHERE sequence_name = 'GROUP'"
    ).first();
    expect(orphanGroup).toBeNull();
    expect(groupSequenceAfter.next_value).toBe(groupSequenceBefore.next_value);
  }, 300000);

  it("A2: refuses the whole Group claim if any Ticket is not eligible", async () => {
    const { groupId, ticketIds } = await seedGroup(3);
    await db.prepare("UPDATE tickets SET status = 'IN_PROGRESS' WHERE ticket_id = ?")
      .bind(ticketIds[1]).run();
    await expect(claimGroup(db, {
      groupId, claimId: id("claim"), actorId: "claimant"
    })).rejects.toBeTruthy();
    expect(await count(
      "SELECT COUNT(*) AS n FROM group_claims WHERE ticket_group_id = ?",
      groupId
    )).toBe(0);
    expect(await count(
      "SELECT COUNT(*) AS n FROM group_claim_tickets gct JOIN tickets t ON t.ticket_id = gct.ticket_id WHERE t.ticket_group_id = ?",
      groupId
    )).toBe(0);
  });


  it("B2: refuses Start Work after the Group claim has been released", async () => {
    const { groupId, ticketIds } = await seedGroup(1);
    const claimId = id("claim");
    await claimGroup(db, { groupId, claimId, actorId: "batch-claimer" });
    await db.prepare(
      "UPDATE group_claims SET released_at = CURRENT_TIMESTAMP WHERE claim_id = ?"
    ).bind(claimId).run();

    await expect(startWork(db, {
      ticketId: ticketIds[0], lockId: id("lock"), actorId: "processor"
    })).rejects.toMatchObject({ code: "CONFLICT" });

    expect(await count(
      "SELECT COUNT(*) AS n FROM processor_locks WHERE ticket_id = ? AND released_at IS NULL",
      ticketIds[0]
    )).toBe(0);
    const ticket = await db.prepare(
      "SELECT status FROM tickets WHERE ticket_id = ?"
    ).bind(ticketIds[0]).first();
    expect(ticket.status).toBe("QUEUED");
  });

  it("C2: closes every active identity when a device becomes Nonactive", async () => {
    const deviceId = id("device");
    await db.prepare(
      "INSERT INTO devices(device_id, device_category, status) VALUES (?, 'GPS', 'ACTIVE')"
    ).bind(deviceId).run();
    const identities = ["IMEI", "SN", "GSM"].map(identityType => ({
      identityId: id("identity"), identityType
    }));
    for (const item of identities) {
      await db.prepare(
        "INSERT INTO device_identity_registry(identity_id, device_id, identity_type, normalized_identity_value) VALUES (?, ?, ?, ?)"
      ).bind(item.identityId, deviceId, item.identityType, item.identityType + "-MULTI-" + deviceId).run();
    }

    await closeIdentityAndDeactivate(db, { deviceId });

    const device = await db.prepare(
      "SELECT status FROM devices WHERE device_id = ?"
    ).bind(deviceId).first();
    const activeIdentities = await count(
      "SELECT COUNT(*) AS n FROM device_identity_registry WHERE device_id = ? AND valid_to IS NULL",
      deviceId
    );
    expect(device.status).toBe("NONACTIVE");
    expect(activeIdentities).toBe(0);
  });

  it("E: Group cancellation is atomic and preserves Closed Tickets", async () => {
    const { groupId, ticketIds } = await seedGroup(3);
    await db.prepare("UPDATE tickets SET status = 'CLOSED' WHERE ticket_id = ?")
      .bind(ticketIds[0]).run();

    await expect(injectAtomicFailure(db, groupId)).rejects.toBeTruthy();
    const afterFailure = await db.prepare(
      "SELECT lifecycle_state FROM ticket_groups WHERE ticket_group_id = ?"
    ).bind(groupId).first();
    expect(afterFailure.lifecycle_state).toBe("ACTIVE");
    expect(await count(
      "SELECT COUNT(*) AS n FROM tickets WHERE ticket_group_id = ? AND status = 'CANCELLED'",
      groupId
    )).toBe(0);

    const raceTicket = ticketIds[1];
    await db.prepare("UPDATE tickets SET status = 'IN_PROGRESS' WHERE ticket_id = ?")
      .bind(raceTicket).run();
    const race = await Promise.allSettled([
      cancelGroup(db, { groupId }),
      completeTicket(db, { ticketId: raceTicket })
    ]);
    expect(race.some(x => x.status === "fulfilled")).toBe(true);

    const rows = await db.prepare(
      "SELECT ticket_id, status FROM tickets WHERE ticket_group_id = ?"
    ).bind(groupId).all();
    const statuses = new Map(rows.results.map(x => [x.ticket_id, x.status]));
    expect(statuses.get(ticketIds[0])).toBe("CLOSED");
    expect(statuses.get(ticketIds[2])).toBe("CANCELLED");
    expect(["CLOSED", "CANCELLED"]).toContain(statuses.get(raceTicket));

    const group = await db.prepare(
      "SELECT lifecycle_state FROM ticket_groups WHERE ticket_group_id = ?"
    ).bind(groupId).first();
    expect(group.lifecycle_state).toBe("CANCELLED");
    expect(await count(
      "SELECT COUNT(*) AS n FROM audit_events WHERE entity_id = ? AND event_type = 'GROUP_CANCELLED'",
      groupId
    )).toBe(1);
  });

  it("F: uses the ticket-group index for targeted ticket lookups", async () => {
    const checks = [
      {
        sql: `EXPLAIN QUERY PLAN
          INSERT INTO group_claims(claim_id, ticket_group_id, actor_id)
          SELECT ?, tg.ticket_group_id, ?
          FROM ticket_groups tg
          WHERE tg.ticket_group_id = ?
            AND tg.lifecycle_state = 'ACTIVE'
            AND EXISTS (
              SELECT 1 FROM tickets t
              WHERE t.ticket_group_id = tg.ticket_group_id
            )
            AND NOT EXISTS (
              SELECT 1 FROM tickets t
              WHERE t.ticket_group_id = tg.ticket_group_id
                AND t.status NOT IN ('QUEUED','PENDING')
            )
            AND NOT EXISTS (
              SELECT 1 FROM processor_locks pl
              JOIN tickets t ON t.ticket_id = pl.ticket_id
              WHERE t.ticket_group_id = tg.ticket_group_id
                AND pl.released_at IS NULL
            )
            AND NOT EXISTS (
              SELECT 1 FROM group_claims gc
              WHERE gc.ticket_group_id = tg.ticket_group_id
                AND gc.released_at IS NULL
            )`,
        values: ["claim-plan", "actor-plan", "group-plan"],
        index: "idx_tickets_group_ticket_status"
      },
      {
        sql: "EXPLAIN QUERY PLAN SELECT ticket_id, status FROM tickets WHERE ticket_group_id = ? ORDER BY ticket_id",
        value: "group-plan",
        index: "idx_tickets_group_ticket_status"
      },
      {
        sql: "EXPLAIN QUERY PLAN SELECT 1 FROM tickets WHERE ticket_group_id = ? AND status NOT IN ('QUEUED','PENDING')",
        value: "eligibility-plan",
        index: "idx_tickets_group_ticket_status"
      },
      {
        sql: "EXPLAIN QUERY PLAN SELECT ticket_id FROM tickets WHERE ticket_group_id = ? AND status IN ('QUEUED','PENDING')",
        value: "claim-members-plan",
        index: "idx_tickets_group_ticket_status"
      }
    ];

    for (const check of checks) {
      const values = check.values ?? [check.value];
      const result = await db.prepare(check.sql).bind(...values).all();
      const details = result.results.map(row => row.detail || "").join("\\n");
      expect(details).toContain(check.index);
    }
  });


  it("G: rolls back a Group Claim if no claim-ticket rows can be linked", async () => {
    const { groupId, ticketIds } = await seedGroup(2);
    await db.prepare(`
      CREATE TRIGGER force_group_claim_link_miss
      AFTER INSERT ON group_claims
      BEGIN
        UPDATE tickets SET status = 'IN_PROGRESS'
        WHERE ticket_id = (
          SELECT MIN(ticket_id) FROM tickets
          WHERE ticket_group_id = NEW.ticket_group_id
        );
      END;
    `).run();

    await expect(claimGroup(db, {
      groupId, claimId: id("claim"), actorId: "claimant"
    })).rejects.toBeTruthy();

    expect(await count(
      "SELECT COUNT(*) AS n FROM group_claims WHERE ticket_group_id = ?",
      groupId
    )).toBe(0);
    expect(await count(
      "SELECT COUNT(*) AS n FROM group_claim_tickets WHERE ticket_id IN (?, ?)",
      ...ticketIds
    )).toBe(0);
    expect(await count(
      "SELECT COUNT(*) AS n FROM tickets WHERE ticket_group_id = ? AND status = 'QUEUED'",
      groupId
    )).toBe(2);
  });

  it("H: rolls back a Processor Lock if the Ticket cannot transition to IN_PROGRESS", async () => {
    const { groupId, ticketIds } = await seedGroup(1);
    await claimGroup(db, {
      groupId, claimId: id("claim"), actorId: "batch-claimer"
    });
    await db.prepare(`
      CREATE TRIGGER force_start_status_miss
      AFTER INSERT ON processor_locks
      BEGIN
        UPDATE tickets SET status = 'CLOSED'
        WHERE ticket_id = NEW.ticket_id;
      END;
    `).run();

    await expect(startWork(db, {
      ticketId: ticketIds[0], lockId: id("lock"), actorId: "processor"
    })).rejects.toBeTruthy();

    expect(await count(
      "SELECT COUNT(*) AS n FROM processor_locks WHERE ticket_id = ?",
      ticketIds[0]
    )).toBe(0);
    const ticket = await db.prepare(
      "SELECT status FROM tickets WHERE ticket_id = ?"
    ).bind(ticketIds[0]).first();
    expect(ticket.status).toBe("QUEUED");
  });



  it("I: rejects null, missing, and whitespace-only device identities", async () => {
    const base = {
      identityId: id("identity"),
      deviceId: id("device"),
      category: "GPS",
      identityType: "IMEI"
    };
    await expect(registerIdentity(db, { ...base, value: null }))
      .rejects.toThrow("IDENTITY_VALUE_REQUIRED");
    await expect(registerIdentity(db, { ...base, value: undefined }))
      .rejects.toThrow("IDENTITY_VALUE_REQUIRED");
    await expect(registerIdentity(db, { ...base, value: "   " }))
      .rejects.toThrow("IDENTITY_VALUE_REQUIRED");
    expect(await count("SELECT COUNT(*) AS n FROM devices")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM device_identity_registry")).toBe(0);
  });

  it("J: rolls back Group creation if the first Ticket insert affects zero rows", async () => {
    const groupId = id("group");
    const ticketId = id("ticket");
    const before = await db.prepare(
      "SELECT next_value FROM reference_sequences WHERE sequence_name = 'GROUP'"
    ).first();

    await db.prepare(`
      CREATE TRIGGER force_first_ticket_insert_miss
      AFTER INSERT ON ticket_groups
      BEGIN
        DELETE FROM reference_sequences WHERE sequence_name = 'TICKET';
      END;
    `).run();

    await expect(createGroupWithFirstTicket(db, { groupId, ticketId }))
      .rejects.toBeTruthy();

    expect(await count(
      "SELECT COUNT(*) AS n FROM ticket_groups WHERE ticket_group_id = ?",
      groupId
    )).toBe(0);
    expect(await count(
      "SELECT COUNT(*) AS n FROM tickets WHERE ticket_id = ?",
      ticketId
    )).toBe(0);
    const after = await db.prepare(
      "SELECT next_value FROM reference_sequences WHERE sequence_name = 'GROUP'"
    ).first();
    expect(after.next_value).toBe(before.next_value);
  });



  it("K: returns HTTP 400 for invalid device identity input", async () => {
    const response = await worker.fetch(new Request("https://poc.test/poc/device/register", {
      method: "POST",
      headers: { "content-type": "application/json", "x-poc-secret": "test-secret" },
      body: JSON.stringify({
        identityId: id("identity"),
        deviceId: id("device"),
        category: "GPS",
        identityType: "IMEI",
        value: null
      })
    }), { DB: db, POC_SECRET: "test-secret" });

    expect(response.status).toBe(400);
    expect(await count("SELECT COUNT(*) AS n FROM devices")).toBe(0);
  });

  it("L: maps an invariant guard failure to HTTP 409 and rolls back Group Claim", async () => {
    const { groupId } = await seedGroup(2);
    await db.prepare(`
      CREATE TRIGGER force_api_claim_link_miss
      AFTER INSERT ON group_claims
      BEGIN
        UPDATE tickets SET status = 'IN_PROGRESS'
        WHERE ticket_id = (
          SELECT MIN(ticket_id) FROM tickets
          WHERE ticket_group_id = NEW.ticket_group_id
        );
      END;
    `).run();

    const response = await worker.fetch(new Request("https://poc.test/poc/group/claim", {
      method: "POST",
      headers: { "content-type": "application/json", "x-poc-secret": "test-secret" },
      body: JSON.stringify({ groupId, claimId: id("claim"), actorId: "claimant" })
    }), { DB: db, POC_SECRET: "test-secret" });

    expect(response.status).toBe(409);
    expect(await count(
      "SELECT COUNT(*) AS n FROM group_claims WHERE ticket_group_id = ?",
      groupId
    )).toBe(0);
  });



  it("M: does not allocate a Ticket into an existing Group when the Group sequence is missing", async () => {
    const { groupId } = await seedGroup(1);
    await db.prepare(
      "DELETE FROM reference_sequences WHERE sequence_name = 'GROUP'"
    ).run();

    const extraTicketId = id("ticket");
    await expect(createGroupWithFirstTicket(db, {
      groupId, ticketId: extraTicketId
    })).rejects.toBeTruthy();

    expect(await count(
      "SELECT COUNT(*) AS n FROM tickets WHERE ticket_id = ?",
      extraTicketId
    )).toBe(0);
    expect(await count(
      "SELECT COUNT(*) AS n FROM tickets WHERE ticket_group_id = ?",
      groupId
    )).toBe(1);
  });

});
