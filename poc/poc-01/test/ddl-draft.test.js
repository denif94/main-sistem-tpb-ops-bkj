import { beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";

const db = env.DDL_DB;
async function run(sql, values = []) {
  return db.prepare(sql).bind(...values).run();
}

async function seedBase() {
  await run(
    "INSERT INTO customers (customer_id, customer_code, customer_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)",
    ["c1", "C-001", "Synthetic Customer", "ACTIVE", 1, 1]
  );
  await run(
    "INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
    ["u1", "auth-u1", "EMP-001", "Synthetic Technician", "TECHNICIAN", "ACTIVE", 1, 1]
  );
  await run(
    "INSERT INTO teams (team_id, team_code, team_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)",
    ["team1", "TEAM-1", "Synthetic Team", "ACTIVE", 1, 1]
  );
  await run(
    "INSERT INTO team_memberships (membership_id, team_id, user_id, valid_from, valid_until, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
    ["tm1", "team1", "u1", 1, null, "ACTIVE", "u1", 1, 1]
  );
  await run(
    "INSERT INTO ticket_types (ticket_type_id, type_code, type_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)",
    ["type1", "TYPE-1", "General", "ACTIVE", 1, 1]
  );
  const locationRows = [];
  for (let i = 1; i <= 20; i++) {
    const n = String(i).padStart(2, "0");
    locationRows.push(db.prepare(
      "INSERT INTO work_locations (work_location_id, customer_id, location_code, location_name, site_name, area_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)"
    ).bind("loc" + n, "c1", "LOC-" + n, "Location " + n, "Site " + n, "Area " + n, "ACTIVE", 1, 1));
  }
  await db.batch(locationRows);
  await run(
    "INSERT INTO user_location_scopes (scope_id, user_id, work_location_id, valid_from, valid_until, status, granted_by, reason_code, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
    ["scope1", "u1", "loc01", 1, null, "ACTIVE", "u1", "TEST_SCOPE", 1, 1]
  );

  const ticketSql = "INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)";
  let totalRowsWritten = 0;
  for (let start = 1; start <= 1000; start += 50) {
    const batch = [];
    for (let i = start; i < Math.min(start + 50, 1001); i++) {
      const n = String(i).padStart(4, "0");
      const location = "loc" + String(((i - 1) % 20) + 1).padStart(2, "0");
      const status = i % 17 === 0 ? "REVISION" : i % 11 === 0 ? "PENDING" : i % 7 === 0 ? "IN_PROGRESS" : "QUEUED";
      const priority = i % 29 === 0 ? "URGENT" : i % 13 === 0 ? "HIGH" : i % 5 === 0 ? "LOW" : "NORMAL";
      const pendingReason = status === "PENDING" ? "WAITING_PART" : null;
      const revisionReason = status === "REVISION" ? "NEED_MORE_EVIDENCE" : null;
      const dueAt = i % 10 === 0 ? 1500 + i : null;
      batch.push(db.prepare(ticketSql).bind(...[
        "t" + n, null, "c1", location, "type1", priority, status,
        "Synthetic ticket " + n, "u1", 1000 + i, 1000 + i, dueAt, 1,
        pendingReason, revisionReason, null, null
      ]));
    }
    const results = await db.batch(batch);
    totalRowsWritten += results.reduce((sum, result) => sum + Number(result.meta?.rows_written ?? 0), 0);
  }
  return { totalRowsWritten };
}

describe("PT TPB DDL v0.1 — local Workers D1-compatible validation", () => {
  let fixtureMetrics;

  beforeAll(async () => {
    fixtureMetrics = await seedBase();
  });

  it("creates the full schema and seeds deterministic synthetic records", async () => {
    const tables = await db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
    ).all();
    const names = new Set(tables.results.map((row) => row.name));
    for (const name of [
      "customers", "work_locations", "users", "teams", "team_memberships",
      "user_location_scopes", "ticket_types", "skills", "ticket_skill_requirements",
      "user_skills", "tickets", "ticket_claims", "ticket_executions",
      "mobilization_batches", "mobilization_ticket_memberships", "ticket_events",
      "mobilization_events", "attachments", "devices", "command_receipts"
    ]) expect(names.has(name), "missing table " + name).toBe(true);
    expect(names.has("ticket_groups")).toBe(false);
    const count = await db.prepare("SELECT COUNT(*) AS n FROM tickets").first();
    expect(count.n).toBe(1000);
    expect(fixtureMetrics.totalRowsWritten).toBeGreaterThan(1000);
  });

  it("enforces one active Claim, Execution, and Batch membership per Ticket", async () => {
    const ticketId = "t0001";
    await run(
      "INSERT INTO ticket_claims (claim_id, ticket_id, claim_mode, requested_by, assigned_to, assigned_by, state, created_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      ["claim1", ticketId, "SELF_CLAIM", "u1", "u1", null, "ACTIVE", 10, null, null, 1]
    );
    await expect(run(
      "INSERT INTO ticket_claims (claim_id, ticket_id, claim_mode, requested_by, assigned_to, assigned_by, state, created_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      ["claim2", ticketId, "SELF_CLAIM", "u1", "u1", null, "ACTIVE", 11, null, null, 1]
    )).rejects.toThrow();

    await run(
      "INSERT INTO ticket_executions (execution_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?)",
      ["exec1", ticketId, "u1", "u1", 12, null, null, 1]
    );
    await expect(run(
      "INSERT INTO ticket_executions (execution_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?)",
      ["exec2", ticketId, "u1", "u1", 13, null, null, 1]
    )).rejects.toThrow();

    for (const [batchId, createdAt] of [["b1", 20], ["b2", 30]]) {
      await run(
        "INSERT INTO mobilization_batches (batch_id, batch_ref, customer_id, work_location_id, team_id, pic_user_id, status, origin_code, return_point_code, created_by, created_at, updated_at, version, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [batchId, null, "c1", "loc01", "team1", "u1", "OPEN", "BASE", "BASE", "u1", createdAt, createdAt, 1, null, null]
      );
    }
    await run(
      "INSERT INTO mobilization_ticket_memberships (membership_id, batch_id, ticket_id, attached_by, attached_at, ended_by, ended_at, end_type, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?)",
      ["m1", "b1", ticketId, "u1", 21, null, null, null, null, 1]
    );
    await expect(run(
      "INSERT INTO mobilization_ticket_memberships (membership_id, batch_id, ticket_id, attached_by, attached_at, ended_by, ended_at, end_type, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?)",
      ["m2", "b2", ticketId, "u1", 31, null, null, null, null, 1]
    )).rejects.toThrow();

    await run(
      "UPDATE mobilization_ticket_memberships SET ended_by=?, ended_at=?, end_type=?, end_reason_code=? WHERE membership_id=?",
      ["u1", 40, "BATCH_CLOSED", "BATCH_CLOSED", "m1"]
    );
    await run(
      "INSERT INTO mobilization_ticket_memberships (membership_id, batch_id, ticket_id, attached_by, attached_at, ended_by, ended_at, end_type, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?)",
      ["m3", "b2", ticketId, "u1", 41, null, null, null, null, 1]
    );
    const status = await db.prepare("SELECT status FROM tickets WHERE ticket_id=?").bind(ticketId).first();
    expect(status.status).toBe("QUEUED");
  });

  it("keeps business event history append-only and permits multiple events per entity version", async () => {
    await run(
      "INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      ["te1", "t0001", "TICKET_CREATED", "u1", 50, null, "QUEUED", 1, "cmd1", null, null]
    );
    await run(
      "INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      ["te2", "t0001", "CLAIM_CREATED", "u1", 51, null, null, 1, "cmd1", null, null]
    );
    await expect(run("UPDATE ticket_events SET event_type='ALTERED' WHERE ticket_event_id='te1'")).rejects.toThrow();
    await expect(run("DELETE FROM ticket_events WHERE ticket_event_id='te1'")).rejects.toThrow();

    await run(
      "UPDATE mobilization_batches SET status='IN_PROGRESS', updated_at=?, version=? WHERE batch_id=?",
      [52, 2, "b1"]
    );
    await run(
      "INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?)",
      ["be1", "b1", "STARTED", "u1", 52, 2, null, null]
    );
    await expect(run(
      "INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?)",
      ["be2", "b1", "STARTED", "u1", 53, 3, null, null]
    )).rejects.toThrow();
    await expect(run("UPDATE mobilization_events SET event_type='ALTERED' WHERE mobilization_event_id='be1'")).rejects.toThrow();
    await expect(run("DELETE FROM mobilization_events WHERE mobilization_event_id='be1'")).rejects.toThrow();
  });

  it("rejects cross-Customer Work Location references and duplicate idempotency receipts", async () => {
    await run(
      "INSERT INTO customers (customer_id, customer_code, customer_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)",
      ["c2", "C-002", "Other Customer", "ACTIVE", 1, 1]
    );
    await expect(run(
      "INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      ["bad-ticket", null, "c2", "loc01", "type1", "NORMAL", "QUEUED", "Invalid FK", "u1", 60, 60, null, 1, null, null, null, null]
    )).rejects.toThrow();

    await run(
      "INSERT INTO devices (device_id, user_id, device_label, status, registered_at, last_seen_at, revoked_at, revoked_by, revoke_reason_code) VALUES (?,?,?,?,?,?,?,?,?)",
      ["dev1", "u1", "Synthetic device", "ACTIVE", 70, null, null, null, null]
    );
    const receiptSql = "INSERT INTO command_receipts (receipt_id, actor_user_id, device_id, command_id, command_type, payload_sha256, outcome, entity_type, entity_id, response_json, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)";
    await run(receiptSql, ["r1", "u1", "dev1", "cmd-unique", "CLAIM", "a".repeat(64), "ACCEPTED", "TICKET", "t0001", "{}", 71]);
    await expect(run(receiptSql, ["r2", "u1", "dev1", "cmd-unique", "CLAIM", "a".repeat(64), "ACCEPTED", "TICKET", "t0001", "{}", 72])).rejects.toThrow();
  });

  it("uses the bounded Ticket queue index and reports local D1 row accounting", async () => {
    const plan = await db.prepare(
      "EXPLAIN QUERY PLAN SELECT ticket_id, priority, due_at, created_at FROM tickets WHERE work_location_id=? AND status='QUEUED' ORDER BY created_at, ticket_id LIMIT 20"
    ).bind("loc01").all();
    const planText = plan.results.map((row) => row.detail ?? "").join(" | ");
    expect(planText).toContain("ix_tickets_queue_location_status_created");

    const result = await db.prepare(
      "SELECT ticket_id, priority, due_at, created_at FROM tickets WHERE work_location_id=? AND status='QUEUED' ORDER BY created_at, ticket_id LIMIT 20"
    ).bind("loc01").all();
    const rowsRead = Number(result.meta?.rows_read ?? NaN);
    const rowsWritten = Number(result.meta?.rows_written ?? NaN);
    expect(result.results.length).toBeLessThanOrEqual(20);
    expect(Number.isFinite(rowsRead)).toBe(true);
    expect(Number.isFinite(rowsWritten)).toBe(true);
    console.log(JSON.stringify({
      simulation: "local Workers D1-compatible runtime; not hosted Cloudflare D1",
      fixture: { tickets: 1000, workLocations: 20 },
      queueQuery: { rowsRead, rowsWritten, plan: planText },
      fixtureWriteRowsIncludingIndexes: fixtureMetrics.totalRowsWritten
    }));
  });

  it("benchmarks recommendation ordering at 10,000 Tickets without speculative indexes", async () => {
    const ticketSql = "INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)";
    let insertedRowsWritten = 0;
    for (let start = 1001; start <= 10000; start += 50) {
      const batch = [];
      for (let i = start; i < Math.min(start + 50, 10001); i++) {
        const n = String(i).padStart(5, "0");
        const location = "loc" + String(((i - 1) % 20) + 1).padStart(2, "0");
        const status = i % 17 === 0 ? "REVISION" : i % 11 === 0 ? "PENDING" : "QUEUED";
        const priority = i % 29 === 0 ? "URGENT" : i % 13 === 0 ? "HIGH" : "NORMAL";
        const dueAt = i % 10 === 0 ? 1500 + i : null;
        batch.push(db.prepare(ticketSql).bind(
          "t" + n, null, "c1", location, "type1", priority, status,
          "Scale ticket " + n, "u1", 1000 + i, 1000 + i, dueAt, 1,
          status === "PENDING" ? "WAITING_PART" : null,
          status === "REVISION" ? "NEED_MORE_EVIDENCE" : null,
          null, null
        ));
      }
      const results = await db.batch(batch);
      insertedRowsWritten += results.reduce((sum, result) => sum + Number(result.meta?.rows_written ?? 0), 0);
    }

    const now = 12000;
    const recommendationSql = `
      SELECT ticket_id, status, priority, due_at, created_at
      FROM tickets
      WHERE work_location_id = ?
        AND status IN ('REVISION', 'QUEUED', 'PENDING')
      ORDER BY
        CASE WHEN status = 'REVISION' THEN 0 ELSE 1 END,
        CASE WHEN priority = 'URGENT' OR (due_at IS NOT NULL AND due_at < ?) THEN 0 ELSE 1 END,
        created_at,
        ticket_id
      LIMIT 20
    `;
    const plan = await db.prepare("EXPLAIN QUERY PLAN " + recommendationSql).bind("loc01", now).all();
    const result = await db.prepare(recommendationSql).bind("loc01", now).all();
    const planText = plan.results.map((row) => row.detail ?? "").join(" | ");
    const rowsRead = Number(result.meta?.rows_read ?? NaN);
    const rowsWritten = Number(result.meta?.rows_written ?? NaN);

    expect(result.results).toHaveLength(20);
    expect(result.results.every((row) => row.status === "REVISION")).toBe(true);
    expect(planText).toContain("ix_tickets_queue_location_status_created");
    expect(Number.isFinite(rowsRead)).toBe(true);
    expect(Number.isFinite(rowsWritten)).toBe(true);
    console.log(JSON.stringify({
      simulation: "local Workers D1-compatible runtime; not hosted Cloudflare D1",
      fixture: { tickets: 10000, workLocations: 20 },
      recommendationQuery: { rowsRead, rowsWritten, plan: planText },
      additionalFixtureRowsWrittenIncludingIndexes: insertedRowsWritten,
      note: "Candidate ordering benchmark only; authorization, skill eligibility, active-claim filtering, and command writes are not yet included."
    }));
  });


  it("measures recommendation-index benefit against additional Ticket write amplification", async () => {
    const ticketSql = "INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)";
    const insertTicket = async (id, createdAt) => {
      const result = await db.prepare(ticketSql).bind(
        id, null, "c1", "loc01", "type1", "NORMAL", "QUEUED",
        "Index write experiment " + id, "u1", createdAt, createdAt, null, 1,
        null, null, null, null
      ).run();
      return Number(result.meta?.rows_written ?? NaN);
    };

    const baselineInsertRowsWritten = await insertTicket("index-base", 20001);
    await db.prepare(`
      CREATE INDEX ix_experiment_ticket_recommendation
      ON tickets(work_location_id, status, priority, due_at, created_at, ticket_id)
    `).run();

    const indexedInsertRowsWritten = await insertTicket("index-candidate", 20002);
    const now = 12000;
    const recommendationSql = `
      SELECT ticket_id, status, priority, due_at, created_at
      FROM tickets
      WHERE work_location_id = ?
        AND status IN ('REVISION', 'QUEUED', 'PENDING')
      ORDER BY
        CASE WHEN status = 'REVISION' THEN 0 ELSE 1 END,
        CASE WHEN priority = 'URGENT' OR (due_at IS NOT NULL AND due_at < ?) THEN 0 ELSE 1 END,
        created_at,
        ticket_id
      LIMIT 20
    `;
    const plan = await db.prepare("EXPLAIN QUERY PLAN " + recommendationSql).bind("loc01", now).all();
    const result = await db.prepare(recommendationSql).bind("loc01", now).all();
    const planText = plan.results.map((row) => row.detail ?? "").join(" | ");
    const rowsRead = Number(result.meta?.rows_read ?? NaN);
    const rowsWritten = Number(result.meta?.rows_written ?? NaN);

    await db.prepare("DROP INDEX ix_experiment_ticket_recommendation").run();

    expect(Number.isFinite(baselineInsertRowsWritten)).toBe(true);
    expect(Number.isFinite(indexedInsertRowsWritten)).toBe(true);
    expect(Number.isFinite(rowsRead)).toBe(true);
    expect(result.results).toHaveLength(20);
    console.log(JSON.stringify({
      simulation: "local Workers D1-compatible runtime; not hosted Cloudflare D1",
      experiment: "composite recommendation index",
      baselineInsertRowsWritten,
      indexedInsertRowsWritten,
      recommendationQuery: { rowsRead, rowsWritten, plan: planText },
      decision: "Candidate index is experimental only; retain only if the query-cost reduction justifies its extra write cost."
    }));
  });


  it("measures recommendation query growth at 100,000 synthetic Tickets", async () => {
    const ticketSql = "INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)";
    let insertedRowsWritten = 0;
    for (let start = 10001; start <= 100000; start += 100) {
      const batch = [];
      for (let i = start; i < Math.min(start + 100, 100001); i++) {
        const n = String(i).padStart(6, "0");
        const location = "loc" + String(((i - 1) % 20) + 1).padStart(2, "0");
        const status = i % 17 === 0 ? "REVISION" : i % 11 === 0 ? "PENDING" : "QUEUED";
        const priority = i % 29 === 0 ? "URGENT" : i % 13 === 0 ? "HIGH" : "NORMAL";
        const dueAt = i % 10 === 0 ? 1500 + i : null;
        batch.push(db.prepare(ticketSql).bind(
          "t" + n, null, "c1", location, "type1", priority, status,
          "Scale-100k ticket " + n, "u1", 1000 + i, 1000 + i, dueAt, 1,
          status === "PENDING" ? "WAITING_PART" : null,
          status === "REVISION" ? "NEED_MORE_EVIDENCE" : null,
          null, null
        ));
      }
      const results = await db.batch(batch);
      insertedRowsWritten += results.reduce((sum, result) => sum + Number(result.meta?.rows_written ?? 0), 0);
    }

    const now = 120000;
    const sql = `
      SELECT ticket_id, status, priority, due_at, created_at
      FROM tickets
      WHERE work_location_id = ?
        AND status IN ('REVISION', 'QUEUED', 'PENDING')
      ORDER BY
        CASE WHEN status = 'REVISION' THEN 0 ELSE 1 END,
        CASE WHEN priority = 'URGENT' OR (due_at IS NOT NULL AND due_at < ?) THEN 0 ELSE 1 END,
        created_at,
        ticket_id
      LIMIT 20
    `;
    const plan = await db.prepare("EXPLAIN QUERY PLAN " + sql).bind("loc01", now).all();
    const result = await db.prepare(sql).bind("loc01", now).all();
    const planText = plan.results.map((row) => row.detail ?? "").join(" | ");
    const rowsRead = Number(result.meta?.rows_read ?? NaN);
    expect(result.results).toHaveLength(20);
    expect(result.results.every((row) => row.status === "REVISION")).toBe(true);
    expect(planText).toContain("ix_tickets_queue_location_status_created");
    expect(Number.isFinite(rowsRead)).toBe(true);
    console.log(JSON.stringify({
      simulation: "local Workers D1-compatible runtime; not hosted Cloudflare D1",
      fixture: { tickets: 100000, workLocations: 20 },
      recommendationQuery: { rowsRead, rowsWritten: Number(result.meta?.rows_written ?? NaN), plan: planText },
      additionalFixtureRowsWrittenIncludingIndexes: insertedRowsWritten,
      note: "Query-only scale benchmark; no authorization, competency, claim/execution checks, command receipts, audit writes, or other modules."
    }));
  });


  it("benchmarks the unsorted Ticket queue with optional Customer filter at 100,000 rows", async () => {
    await db.prepare(`
      CREATE TABLE queue_customer_fixture (
        ticket_id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL,
        work_location_id TEXT NOT NULL,
        status TEXT NOT NULL
      )
    `).run();

    await db.prepare(`
      CREATE INDEX ix_queue_fixture_location_status
      ON queue_customer_fixture(work_location_id, status, ticket_id)
    `).run();

    const insert = db.prepare(
      "INSERT INTO queue_customer_fixture(ticket_id, customer_id, work_location_id, status) VALUES (?, ?, ?, ?)"
    );
    for (let start = 1; start <= 100000; start += 100) {
      const batch = [];
      for (let i = start; i < start + 100; i++) {
        const customer = "c" + String(((i - 1) % 20) + 1).padStart(2, "0");
        const location = "loc" + String(((i - 1) % 20) + 1).padStart(2, "0");
        const status = ["QUEUED", "PENDING", "REVISION", "CLOSED", "CANCELLED"][(i - 1) % 5];
        batch.push(insert.bind("q" + String(i).padStart(6, "0"), customer, location, status));
      }
      await db.batch(batch);
    }

    const measure = async (label, sql, values) => {
      const plan = await db.prepare("EXPLAIN QUERY PLAN " + sql).bind(...values).all();
      const result = await db.prepare(sql).bind(...values).all();
      return {
        label,
        returned: result.results.length,
        rowsRead: Number(result.meta?.rows_read ?? NaN),
        rowsWritten: Number(result.meta?.rows_written ?? NaN),
        plan: plan.results.map((row) => row.detail ?? "").join(" | ")
      };
    };

    const defaultQueue = await measure(
      "default_queue_10",
      `SELECT ticket_id, customer_id, status
       FROM queue_customer_fixture
       WHERE work_location_id = ?
         AND status IN ('REVISION', 'QUEUED', 'PENDING')
       LIMIT 10`,
      ["loc01"]
    );

    const customerFilter = await measure(
      "customer_filter_queue_10",
      `SELECT ticket_id, customer_id, status
       FROM queue_customer_fixture
       WHERE work_location_id = ?
         AND customer_id = ?
         AND status IN ('REVISION', 'QUEUED', 'PENDING')
       LIMIT 10`,
      ["loc01", "c01"]
    );

    await db.prepare(`
      CREATE INDEX ix_queue_fixture_location_customer_status
      ON queue_customer_fixture(work_location_id, customer_id, status, ticket_id)
    `).run();

    const customerFilterIndexed = await measure(
      "customer_filter_queue_10_with_index",
      `SELECT ticket_id, customer_id, status
       FROM queue_customer_fixture
       WHERE work_location_id = ?
         AND customer_id = ?
         AND status IN ('REVISION', 'QUEUED', 'PENDING')
       LIMIT 10`,
      ["loc01", "c01"]
    );

    expect(defaultQueue.returned).toBe(10);
    expect(customerFilter.returned).toBe(10);
    expect(customerFilterIndexed.returned).toBe(10);
    for (const item of [defaultQueue, customerFilter, customerFilterIndexed]) {
      expect(Number.isFinite(item.rowsRead)).toBe(true);
      expect(Number.isFinite(item.rowsWritten)).toBe(true);
    }
    expect(customerFilterIndexed.rowsRead).toBeLessThanOrEqual(customerFilter.rowsRead);

    console.log(JSON.stringify({
      simulation: "local Workers D1-compatible runtime; isolated synthetic queue fixture; not hosted D1",
      fixture: { tickets: 100000, customers: 20, workLocations: 20, statuses: 5 },
      queue: defaultQueue,
      customerFilterWithoutDedicatedIndex: customerFilter,
      customerFilterWithDedicatedIndex: customerFilterIndexed,
      note: "No search field or Vehicle ID lookup is part of the queue. Work Location authorization is represented by the mandatory location predicate. Index write cost must be evaluated across the full command cycle."
    }));
  });

});
