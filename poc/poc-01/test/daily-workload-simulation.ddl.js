import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";

const db = env.DDL_DB;
const id = (prefix, n) => `${prefix}-${String(n).padStart(4, "0")}`;
const hash = "a".repeat(64);

async function run(sql, values = []) {
  return db.prepare(sql).bind(...values).run();
}
function addMetrics(total, result) {
  total.rowsRead += Number(result.meta?.rows_read ?? 0);
  total.rowsWritten += Number(result.meta?.rows_written ?? 0);
  total.sqlStatements += 1;
  total.durationMs += Number(result.meta?.duration ?? 0);
}
async function batch(total, statements) {
  const results = await db.batch(statements.map(([sql, values]) => db.prepare(sql).bind(...values)));
  for (const result of results) addMetrics(total, result);
}
function receipt(actor, device, command, type, ticket, at) {
  return [
    "INSERT INTO command_receipts (receipt_id, actor_user_id, device_id, command_id, command_type, payload_sha256, outcome, entity_type, entity_id, response_json, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    [id("receipt", command), actor, device, command, type, hash, "ACCEPTED", "TICKET", ticket, "{}", at]
  ];
}
function conflictReceipt(actor, device, command, ticket, at) {
  return [
    "INSERT INTO command_receipts (receipt_id, actor_user_id, device_id, command_id, command_type, payload_sha256, outcome, entity_type, entity_id, response_json, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    [id("receipt-conflict", command), actor, device, command, "SUBMIT_PENDING", hash, "CONFLICT", "TICKET", ticket, JSON.stringify({ code: "STALE_VERSION" }), at]
  ];
}
function ticketEvent(ticket, event, actor, at, prior, next, version, command) {
  return [
    "INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    [id("te-" + event, command), ticket, event, actor, at, prior, next, version, command, null, null]
  ];
}

describe("PT TPB daily workload replay — local D1-compatible only", () => {
  it("replays 150 Tickets with 10 actors, Batch lifecycle, evidence metadata, retries and bounded queue reads", async () => {
    const totals = { rowsRead: 0, rowsWritten: 0, sqlStatements: 0, durationMs: 0 };
    const evidenceMetadataCost = { rowsRead: 0, rowsWritten: 0, sqlStatements: 0, durationMs: 0 };
    const ticketInsertCost = { rowsRead: 0, rowsWritten: 0, sqlStatements: 0, durationMs: 0 };
    const executionInsertCost = { rowsRead: 0, rowsWritten: 0, sqlStatements: 0, durationMs: 0 };
    const actors = Array.from({ length: 10 }, (_, i) => ({
      user: id("daily-user", i + 1),
      device: id("daily-device", i + 1)
    }));
    const supervisor = { user: "daily-supervisor", device: "daily-supervisor-device" };
    const ticketIds = Array.from({ length: 150 }, (_, i) => id("daily-ticket", i + 1));
    const batchIds = Array.from({ length: 150 }, (_, i) => id("daily-batch", i + 1));
    const commandNo = (ticketNo, step) => ticketNo * 10 + step;
    const insert = async (sql, values) => addMetrics(totals, await run(sql, values));

    await run("INSERT INTO customers (customer_id, customer_code, customer_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)",
      ["daily-customer", "DAILY-001", "Synthetic Daily Customer", "ACTIVE", 1, 1]);
    await run("INSERT INTO teams (team_id, team_code, team_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)",
      ["daily-team", "DAILY-TEAM", "Synthetic Daily Team", "ACTIVE", 1, 1]);
    await run("INSERT INTO ticket_types (ticket_type_id, type_code, type_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)",
      ["daily-type", "DAILY-GENERAL", "Synthetic Daily Work", "ACTIVE", 1, 1]);
    await run("INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
      [supervisor.user, "auth-" + supervisor.user, "EMP-SUP", "Synthetic Supervisor", "SUPERVISOR", "ACTIVE", 1, 1]);
    await run("INSERT INTO devices (device_id, user_id, device_label, status, registered_at, last_seen_at, revoked_at, revoked_by, revoke_reason_code) VALUES (?,?,?,?,?,?,?,?,?)",
      [supervisor.device, supervisor.user, "Synthetic supervisor device", "ACTIVE", 1, null, null, null, null]);
    for (let i = 1; i <= 10; i++) {
      const actor = actors[i - 1];
      await run("INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
        [actor.user, "auth-" + actor.user, "EMP-" + i, "Synthetic Actor " + i, "TECHNICIAN", "ACTIVE", 1, 1]);
      await run("INSERT INTO devices (device_id, user_id, device_label, status, registered_at, last_seen_at, revoked_at, revoked_by, revoke_reason_code) VALUES (?,?,?,?,?,?,?,?,?)",
        [actor.device, actor.user, "Synthetic device", "ACTIVE", 1, null, null, null, null]);
      await run("INSERT INTO team_memberships (membership_id, team_id, user_id, valid_from, valid_until, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
        [id("daily-membership", i), "daily-team", actor.user, 1, null, "ACTIVE", actor.user, 1, 1]);
    }
    for (let i = 1; i <= 20; i++) {
      const loc = id("daily-location", i);
      await run("INSERT INTO work_locations (work_location_id, customer_id, location_code, location_name, site_name, area_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
        [loc, "daily-customer", "DL-" + i, "Daily Location " + i, "Synthetic Site", "Area " + i, "ACTIVE", 1, 1]);
      for (const actor of actors) {
        await run("INSERT INTO user_location_scopes (scope_id, user_id, work_location_id, valid_from, valid_until, status, granted_by, reason_code, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
          [id("scope-" + actor.user, i), actor.user, loc, 1, null, "ACTIVE", actor.user, "TEST_SCOPE", 1, 1]);
      }
    }

    // Fifteen waves model ten simultaneously active users, not 150 concurrent users.
    for (let wave = 0; wave < 15; wave++) {
      await Promise.all(Array.from({ length: 10 }, async (_, actorIndex) => {
        const n = wave * 10 + actorIndex + 1;
        const actor = actors[actorIndex];
        const ticket = ticketIds[n - 1];
        const batchId = batchIds[n - 1];
        const location = id("daily-location", ((n - 1) % 20) + 1);
        const baseTime = 100000 + n * 100;
        const createCmd = id("daily-command-create", n);
        const claimCmd = id("daily-command-claim", n);
        const startCmd = id("daily-command-start", n);
        const completeCmd = id("daily-command-complete", n);
        const batchCloseCmd = id("daily-command-batch-close", n);
        const verifyCmd = id("daily-command-verify", n);

        const createResults = await db.batch([
          db.prepare("INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
            .bind(ticket, null, "daily-customer", location, "daily-type", n % 17 === 0 ? "URGENT" : "NORMAL", "QUEUED", "Synthetic daily ticket " + n, actor.user, baseTime, baseTime, null, 1, null, null, null, null),
          db.prepare(ticketEvent(ticket, "TICKET_CREATED", actor.user, baseTime, null, "QUEUED", 1, createCmd)[0])
            .bind(...ticketEvent(ticket, "TICKET_CREATED", actor.user, baseTime, null, "QUEUED", 1, createCmd)[1]),
          db.prepare(receipt(actor.user, actor.device, createCmd, "CREATE_TICKET", ticket, baseTime)[0])
            .bind(...receipt(actor.user, actor.device, createCmd, "CREATE_TICKET", ticket, baseTime)[1])
        ]);
        for (const result of createResults) addMetrics(totals, result);
        addMetrics(ticketInsertCost, createResults[0]);
        await batch(totals, [
          ["INSERT INTO ticket_claims (claim_id, ticket_id, claim_mode, requested_by, assigned_to, assigned_by, state, created_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            [id("daily-claim", n), ticket, "SELF_CLAIM", actor.user, actor.user, null, "ACTIVE", baseTime + 1, null, null, 1]],
          ticketEvent(ticket, "CLAIM_CREATED", actor.user, baseTime + 1, "QUEUED", "QUEUED", 1, claimCmd),
          receipt(actor.user, actor.device, claimCmd, "CLAIM_TICKET", ticket, baseTime + 1)
        ]);
        await batch(totals, [
          ["INSERT INTO mobilization_batches (batch_id, batch_ref, customer_id, work_location_id, team_id, pic_user_id, status, origin_code, return_point_code, created_by, created_at, updated_at, version, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [batchId, null, "daily-customer", location, "daily-team", actor.user, "OPEN", "BASE", "BASE", actor.user, baseTime + 2, baseTime + 2, 1, null, null]],
          ["INSERT INTO mobilization_ticket_memberships (membership_id, batch_id, ticket_id, attached_by, attached_at, ended_by, ended_at, end_type, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?)",
            [id("daily-batch-member", n), batchId, ticket, actor.user, baseTime + 2, null, null, null, null, 1]],
          ["INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?)",
            [id("daily-batch-created", n), batchId, "BATCH_CREATED", actor.user, baseTime + 2, 1, null, null]],
          receipt(actor.user, actor.device, id("daily-command-batch-create", n), "CREATE_BATCH", ticket, baseTime + 2)
        ]);
        const startResults = await db.batch([
          db.prepare("UPDATE mobilization_batches SET status='IN_PROGRESS', updated_at=?, version=2 WHERE batch_id=? AND status='OPEN' AND version=1").bind(baseTime + 3, batchId),
          db.prepare("INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?)").bind(id("daily-batch-start", n), batchId, "STARTED", actor.user, baseTime + 3, 2, null, null),
          db.prepare("UPDATE tickets SET status='IN_PROGRESS', updated_at=?, version=2 WHERE ticket_id=? AND status='QUEUED' AND version=1").bind(baseTime + 3, ticket),
          db.prepare("INSERT INTO ticket_executions (execution_id, claim_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?)").bind(id("daily-execution", n), id("daily-claim", n), ticket, actor.user, actor.user, baseTime + 3, null, null, 1),
          db.prepare(ticketEvent(ticket, "WORK_STARTED", actor.user, baseTime + 3, "QUEUED", "IN_PROGRESS", 2, startCmd)[0])
            .bind(...ticketEvent(ticket, "WORK_STARTED", actor.user, baseTime + 3, "QUEUED", "IN_PROGRESS", 2, startCmd)[1]),
          db.prepare(receipt(actor.user, actor.device, startCmd, "START_WORK", ticket, baseTime + 3)[0])
            .bind(...receipt(actor.user, actor.device, startCmd, "START_WORK", ticket, baseTime + 3)[1])
        ]);
        for (const result of startResults) addMetrics(totals, result);
        addMetrics(executionInsertCost, startResults[3]);
        // Two evidence metadata records per Ticket; binary transfer and R2 are not modeled here.
        const evidenceResults = await db.batch([1, 2].map((e) =>
          db.prepare("INSERT INTO attachments (attachment_id, ticket_id, user_skill_id, uploaded_by, category, object_key, content_sha256, byte_size, media_type, upload_state, created_at, verified_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
            .bind(id("daily-attachment-" + e, n), ticket, null, actor.user, "WORK_EVIDENCE", null, hash, 250000, "image/jpeg", "LOCAL_PENDING", baseTime + 4, null)
        ));
        for (const result of evidenceResults) {
          addMetrics(totals, result);
          addMetrics(evidenceMetadataCost, result);
        }
        await batch(totals, [
          ["UPDATE tickets SET status='AWAITING_VERIFICATION', updated_at=?, version=3 WHERE ticket_id=? AND status='IN_PROGRESS' AND version=2",
            [baseTime + 5, ticket]],
          ["UPDATE ticket_executions SET ended_at=?, end_reason_code=? WHERE execution_id=? AND ended_at IS NULL",
            [baseTime + 5, "SUBMITTED", id("daily-execution", n)]],
          ["UPDATE ticket_claims SET state='RELEASED', ended_at=?, end_reason_code=?, version=2 WHERE claim_id=? AND state='ACTIVE'",
            [baseTime + 5, "SUBMITTED", id("daily-claim", n)]],
          ticketEvent(ticket, "SUBMITTED_FOR_VERIFICATION", actor.user, baseTime + 5, "IN_PROGRESS", "AWAITING_VERIFICATION", 3, completeCmd),
          receipt(actor.user, actor.device, completeCmd, "SUBMIT_COMPLETION", ticket, baseTime + 5)
        ]);
        await batch(totals, [
          ["UPDATE mobilization_batches SET status='RETURNING', updated_at=?, version=3 WHERE batch_id=? AND status='IN_PROGRESS' AND version=2",
            [baseTime + 6, batchId]],
          ["INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?)",
            [id("daily-batch-return", n), batchId, "RETURN_STARTED", actor.user, baseTime + 6, 3, null, null]],
          ["UPDATE mobilization_ticket_memberships SET ended_by=?, ended_at=?, end_type=?, end_reason_code=?, version=2 WHERE batch_id=? AND ended_at IS NULL",
            [actor.user, baseTime + 7, "BATCH_CLOSED", "BATCH_CLOSED", batchId]],
          ["UPDATE mobilization_batches SET status='CLOSED', updated_at=?, version=4, closed_at=? WHERE batch_id=? AND status='RETURNING' AND version=3",
            [baseTime + 7, baseTime + 7, batchId]],
          ["INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?)",
            [id("daily-batch-closed", n), batchId, "CLOSED", actor.user, baseTime + 7, 4, null, null]],
          receipt(actor.user, actor.device, batchCloseCmd, "CLOSE_BATCH", ticket, baseTime + 7)
        ]);
        await batch(totals, [
          ["UPDATE tickets SET status='CLOSED', updated_at=?, version=4, closed_at=? WHERE ticket_id=? AND status='AWAITING_VERIFICATION' AND version=3",
            [baseTime + 8, baseTime + 8, ticket]],
          ticketEvent(ticket, "VERIFICATION_APPROVED", supervisor.user, baseTime + 8, "AWAITING_VERIFICATION", "CLOSED", 4, verifyCmd),
          receipt(supervisor.user, supervisor.device, verifyCmd, "VERIFY_TICKET", ticket, baseTime + 8)
        ]);
        if (n % 10 === 0) {
          const replay = await db.prepare("SELECT outcome, payload_sha256 FROM command_receipts WHERE actor_user_id=? AND device_id=? AND command_id=?")
            .bind(actor.user, actor.device, createCmd).run();
          addMetrics(totals, replay);
        }
      }));
    }

    // Fifteen stale-version sync attempts record conflicts without mutating canonical Tickets.
    for (let n = 1; n <= 15; n++) {
      const actor = actors[(n - 1) % actors.length];
      const ticket = ticketIds[n - 1];
      const command = id("daily-command-conflict", n);
      const expected = await db.prepare("SELECT ticket_id FROM tickets WHERE ticket_id=? AND version=?")
        .bind(ticket, 3).run();
      addMetrics(totals, expected);
      await batch(totals, [conflictReceipt(actor.user, actor.device, command, ticket, 200000 + n)]);
    }

    // Ten simultaneous actors each perform bounded queue and same-customer recommendation reads.
    await Promise.all(actors.map(async (actor, i) => {
      const loc = id("daily-location", i + 1);
      const queue = await db.prepare("SELECT ticket_id FROM tickets WHERE work_location_id=? AND status IN ('QUEUED','PENDING','REVISION') ORDER BY created_at, ticket_id LIMIT 10").bind(loc).run();
      addMetrics(totals, queue);
      const recommendations = await db.prepare("SELECT t.ticket_id FROM tickets t WHERE t.customer_id=? AND t.work_location_id=? AND t.status IN ('QUEUED','PENDING','REVISION') AND NOT EXISTS (SELECT 1 FROM ticket_claims c WHERE c.ticket_id=t.ticket_id AND c.state='ACTIVE') AND NOT EXISTS (SELECT 1 FROM mobilization_ticket_memberships m WHERE m.ticket_id=t.ticket_id AND m.ended_at IS NULL) ORDER BY t.created_at, t.ticket_id LIMIT 20")
        .bind("daily-customer", loc).run();
      addMetrics(totals, recommendations);
    }));

    const finalCounts = await Promise.all([
      db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE ticket_id LIKE 'daily-ticket-%' AND status='CLOSED'").first(),
      db.prepare("SELECT COUNT(*) AS n FROM ticket_executions WHERE execution_id LIKE 'daily-execution-%' AND ended_at IS NULL").first(),
      db.prepare("SELECT COUNT(*) AS n FROM mobilization_ticket_memberships WHERE membership_id LIKE 'daily-batch-member-%' AND ended_at IS NULL").first(),
      db.prepare("SELECT COUNT(*) AS n FROM command_receipts WHERE command_id LIKE 'daily-command-%'").first(),
      db.prepare("SELECT COUNT(*) AS n FROM attachments WHERE attachment_id LIKE 'daily-attachment-%'").first(),
      db.prepare("SELECT COUNT(*) AS n FROM command_receipts WHERE command_id LIKE 'daily-command-conflict-%'").first()
    ]);
    expect(finalCounts[0].n).toBe(150);
    expect(finalCounts[1].n).toBe(0);
    expect(finalCounts[2].n).toBe(0);
    expect(finalCounts[3].n).toBe(1065);
    expect(finalCounts[4].n).toBe(300);
    expect(finalCounts[5].n).toBe(15);

    const report = {
      mode: "local Workers D1-compatible synthetic replay; not hosted D1 or production",
      workload: { ticketsPerDay: 150, concurrentActors: 10, waves: 15, operationalAndReportMixed: true, batchPerTicket: true, evidenceMetadataPerTicket: 2, replayLookups: 15, staleVersionConflicts: 15, queueAndRecommendationReaders: 10 },
      results: { ...totals, evidenceMetadataCost, ticketInsertCost, executionInsertCost, closedTickets: finalCounts[0].n, activeExecutions: finalCounts[1].n, activeBatchMemberships: finalCounts[2].n, commandReceipts: finalCounts[3].n, verifier: "separate SUPERVISOR actor", evidenceMetadata: finalCounts[4].n, conflictReceipts: finalCounts[5].n },
      limits: { rowsRead: 3500000, rowsWritten: 70000 },
      pass: totals.rowsRead <= 3500000 && totals.rowsWritten <= 70000,
      caveats: ["Work Packet/checklist/finding schema is not in the primary DDL.", "Report Ticket-specific verification and recurring schedule logic are not implemented.", "Attachment rows model metadata only; no binary upload, R2, or transfer metering.", "No actual Worker handler, IndexedDB sync transport, KKH, SK24J, P2H, or other module daily activity is included.", "D1-compatible local metadata is not hosted D1 billing evidence."]
    };
    console.log("PTTPB_DAILY_WORKLOAD_RESULT " + JSON.stringify(report));
    expect(report.pass).toBe(true);
  }, 300000);
});
