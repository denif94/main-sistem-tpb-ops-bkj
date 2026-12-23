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
      "mobilization_events", "attachments", "devices", "device_events", "command_receipts"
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
      "INSERT INTO ticket_executions (execution_id, claim_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?)",
      ["exec1", "claim1", ticketId, "u1", "u1", 12, null, null, 1]
    );
    await expect(run(
      "INSERT INTO ticket_executions (execution_id, claim_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?)",
      ["exec2", "claim1", ticketId, "u1", "u1", 13, null, null, 1]
    )).rejects.toThrow();
    await expect(run(
      "UPDATE ticket_claims SET state='RELEASED', ended_at=?, end_reason_code=? WHERE claim_id=?",
      [14, "TEST_RELEASE", "claim1"]
    )).rejects.toThrow();
    await run(
      "UPDATE ticket_executions SET ended_at=?, end_reason_code=? WHERE execution_id=?",
      [15, "TEST_END", "exec1"]
    );
    await run(
      "UPDATE ticket_claims SET state='RELEASED', ended_at=?, end_reason_code=? WHERE claim_id=?",
      [16, "TEST_RELEASE", "claim1"]
    );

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

  it("binds each Execution to the exact Claim and assignee", async () => {
    await run(
      "INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
      ["u-claim-binding-other", "auth-claim-binding-other", "EMP-CLAIM-BINDING", "Synthetic Other Technician", "TECHNICIAN", "ACTIVE", 1, 1]
    );
    const ticketId = "t-claim-execution-binding";
    await run(
      "INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [ticketId, null, "c1", "loc01", "type1", "NORMAL", "IN_PROGRESS", "Claim binding fixture", "u1", 60, 60, null, 1, null, null, null, null]
    );
    await run(
      "INSERT INTO ticket_claims (claim_id, ticket_id, claim_mode, requested_by, assigned_to, assigned_by, state, created_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      ["claim-binding", ticketId, "SELF_CLAIM", "u1", "u1", null, "ACTIVE", 61, null, null, 1]
    );
    await expect(run(
      "INSERT INTO ticket_executions (execution_id, claim_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?)",
      ["exec-wrong-assignee", "claim-binding", ticketId, "u-claim-binding-other", "u1", 62, null, null, 1]
    )).rejects.toThrow();
    await expect(run(
      "INSERT INTO ticket_executions (execution_id, claim_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?)",
      ["exec-no-claim", "missing-claim", ticketId, "u1", "u1", 62, null, null, 1]
    )).rejects.toThrow();
    await run(
      "INSERT INTO ticket_executions (execution_id, claim_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?)",
      ["exec-binding", "claim-binding", ticketId, "u1", "u1", 63, null, null, 1]
    );
    await expect(run(
      "UPDATE ticket_claims SET assigned_to=? WHERE claim_id=?",
      ["u-claim-binding-other", "claim-binding"]
    )).rejects.toThrow();
    await expect(run(
      "UPDATE ticket_executions SET technician_id=? WHERE execution_id=?",
      ["u-claim-binding-other", "exec-binding"]
    )).rejects.toThrow();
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

    await run(
      "INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
      ["u-device-audit", "auth-device-audit", "EMP-AUDIT", "Device Audit User", "TECHNICIAN", "ACTIVE", 1, 1]
    );
    await run(
      "INSERT INTO devices (device_id, user_id, device_label, status, registered_at, last_seen_at, revoked_at, revoked_by, revoke_reason_code) VALUES (?,?,?,?,?,?,?,?,?)",
      ["dev-audit", "u-device-audit", "Audit test device", "ACTIVE", 53, null, null, null, null]
    );
    await run(
      "INSERT INTO device_events (device_event_id, device_id, user_id, event_type, actor_user_id, occurred_at, reason_code, command_id, metadata_json) VALUES (?,?,?,?,?,?,?,?,?)",
      ["de1", "dev-audit", "u-device-audit", "DEVICE_REGISTERED", "u1", 54, null, "cmd-device-register", null]
    );
    await expect(run("UPDATE device_events SET event_type='DEVICE_REVOKED' WHERE device_event_id='de1'")).rejects.toThrow();
    await expect(run("DELETE FROM device_events WHERE device_event_id='de1'")).rejects.toThrow();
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
      "INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
      ["u-device-receipt", "auth-device-receipt", "EMP-RECEIPT", "Receipt Device User", "TECHNICIAN", "ACTIVE", 1, 1]
    );
    await run(
      "INSERT INTO devices (device_id, user_id, device_label, status, registered_at, last_seen_at, revoked_at, revoked_by, revoke_reason_code) VALUES (?,?,?,?,?,?,?,?,?)",
      ["dev1", "u-device-receipt", "Synthetic device", "ACTIVE", 70, null, null, null, null]
    );
    const receiptSql = "INSERT INTO command_receipts (receipt_id, actor_user_id, device_id, command_id, command_type, payload_sha256, outcome, entity_type, entity_id, response_json, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)";
    await run(receiptSql, ["r1", "u-device-receipt", "dev1", "cmd-unique", "CLAIM", "a".repeat(64), "ACCEPTED", "TICKET", "t0001", "{}", 71]);
    await expect(run(receiptSql, ["r2", "u-device-receipt", "dev1", "cmd-unique", "CLAIM", "a".repeat(64), "ACCEPTED", "TICKET", "t0001", "{}", 72])).rejects.toThrow();
    await expect(run(receiptSql, ["r3", "u-device-receipt", "dev1", "cmd-invalid-hash", "CLAIM", "g".repeat(64), "ACCEPTED", "TICKET", "t0001", "{}", 73])).rejects.toThrow();
    await expect(run(receiptSql, ["r4", "u-device-receipt", "dev1", "cmd-uppercase-hash", "CLAIM", "A".repeat(64), "ACCEPTED", "TICKET", "t0001", "{}", 74])).rejects.toThrow();

    const attachmentSql = "INSERT INTO attachments (attachment_id, ticket_id, user_skill_id, uploaded_by, category, object_key, content_sha256, byte_size, media_type, upload_state, created_at, verified_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)";
    await expect(run(attachmentSql, ["att-invalid-hash", "t0001", null, "u1", "WORK_EVIDENCE", null, "z".repeat(64), 10, "image/jpeg", "LOCAL_PENDING", 75, null])).rejects.toThrow();
    await expect(run(attachmentSql, ["att-uppercase-hash", "t0001", null, "u1", "WORK_EVIDENCE", null, "B".repeat(64), 10, "image/jpeg", "LOCAL_PENDING", 76, null])).rejects.toThrow();
    await run(attachmentSql, ["att-valid-hash", "t0001", null, "u1", "WORK_EVIDENCE", null, "b".repeat(64), 10, "image/jpeg", "LOCAL_PENDING", 77, null]);
  });

  it("rejects Batch membership when Customer or exact Work Location differs", async () => {
    await run(
      "INSERT INTO customers (customer_id, customer_code, customer_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)",
      ["c-batch-compat", "C-BATCH-COMPAT", "Other Synthetic Customer", "ACTIVE", 1, 1]
    );
    await run(
      "INSERT INTO work_locations (work_location_id, customer_id, location_code, location_name, site_name, area_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
      ["loc-batch-compat", "c-batch-compat", "LOC-BATCH-COMPAT", "Other Customer Location", "Site C3", "Area C3", "ACTIVE", 1, 1]
    );
    const ticketSql = "INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)";
    await run(ticketSql, ["t-other-location", null, "c1", "loc02", "type1", "NORMAL", "QUEUED", "Other location", "u1", 90, 90, null, 1, null, null, null, null]);
    await run(ticketSql, ["t-other-customer", null, "c-batch-compat", "loc-batch-compat", "type1", "NORMAL", "QUEUED", "Other customer", "u1", 91, 91, null, 1, null, null, null, null]);
    await run(
      "INSERT INTO mobilization_batches (batch_id, batch_ref, customer_id, work_location_id, team_id, pic_user_id, status, origin_code, return_point_code, created_by, created_at, updated_at, version, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      ["b-compat", null, "c1", "loc01", "team1", "u1", "OPEN", "BASE", "BASE", "u1", 92, 92, 1, null, null]
    );
    const membershipSql = "INSERT INTO mobilization_ticket_memberships (membership_id, batch_id, ticket_id, attached_by, attached_at, ended_by, ended_at, end_type, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?)";
    await expect(run(membershipSql, ["m-other-location", "b-compat", "t-other-location", "u1", 93, null, null, null, null, 1])).rejects.toThrow();
    await expect(run(membershipSql, ["m-other-customer", "b-compat", "t-other-customer", "u1", 94, null, null, null, null, 1])).rejects.toThrow();
  });

  it("requires all Batch memberships to end before close or cancellation", async () => {
    const ticketSql = "INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)";
    const batchSql = "INSERT INTO mobilization_batches (batch_id, batch_ref, customer_id, work_location_id, team_id, pic_user_id, status, origin_code, return_point_code, created_by, created_at, updated_at, version, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)";
    const membershipSql = "INSERT INTO mobilization_ticket_memberships (membership_id, batch_id, ticket_id, attached_by, attached_at, ended_by, ended_at, end_type, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?)";
    await run(ticketSql, ["t-close-guard", null, "c1", "loc01", "type1", "NORMAL", "QUEUED", "Close guard", "u1", 95, 95, null, 1, null, null, null, null]);
    await run(ticketSql, ["t-cancel-guard", null, "c1", "loc01", "type1", "NORMAL", "QUEUED", "Cancel guard", "u1", 96, 96, null, 1, null, null, null, null]);
    await run(batchSql, ["b-close-guard", null, "c1", "loc01", "team1", "u1", "IN_PROGRESS", "BASE", "BASE", "u1", 95, 95, 1, null, null]);
    await run(batchSql, ["b-cancel-guard", null, "c1", "loc01", "team1", "u1", "IN_PROGRESS", "BASE", "BASE", "u1", 96, 96, 1, null, null]);
    await run(membershipSql, ["m-close-guard", "b-close-guard", "t-close-guard", "u1", 97, null, null, null, null, 1]);
    await run(membershipSql, ["m-cancel-guard", "b-cancel-guard", "t-cancel-guard", "u1", 98, null, null, null, null, 1]);
    await expect(run(
      "UPDATE mobilization_batches SET status='CLOSED', closed_at=?, version=version+1 WHERE batch_id=?",
      [99, "b-close-guard"]
    )).rejects.toThrow();
    await expect(run(
      "UPDATE mobilization_batches SET status='CANCELLED', cancelled_at=?, version=version+1 WHERE batch_id=?",
      [100, "b-cancel-guard"]
    )).rejects.toThrow();
    await run(
      "UPDATE mobilization_ticket_memberships SET ended_by=?, ended_at=?, end_type=?, end_reason_code=?, version=version+1 WHERE membership_id=?",
      ["u1", 101, "BATCH_CLOSED", "BATCH_CLOSED", "m-close-guard"]
    );
    await run(
      "UPDATE mobilization_batches SET status='CLOSED', closed_at=?, version=version+1 WHERE batch_id=?",
      [102, "b-close-guard"]
    );
    await run(
      "UPDATE mobilization_ticket_memberships SET ended_by=?, ended_at=?, end_type=?, end_reason_code=?, version=version+1 WHERE membership_id=?",
      ["u1", 103, "BATCH_CANCELLED", "BATCH_CANCELLED", "m-cancel-guard"]
    );
    await run(
      "UPDATE mobilization_batches SET status='CANCELLED', cancelled_at=?, version=version+1 WHERE batch_id=?",
      [104, "b-cancel-guard"]
    );
    await expect(run(membershipSql, ["m-closed-batch", "b-close-guard", "t-close-guard", "u1", 105, null, null, null, null, 1])).rejects.toThrow();
  });

  it("allows only one concurrent Ticket transition for the same expected version", async () => {
    const ticketId = "t-version-race";
    await run(
      "INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [ticketId, null, "c1", "loc01", "type1", "NORMAL", "QUEUED", "Version race fixture", "u1", 80, 80, null, 1, null, null, null, null]
    );

    const transition = () => db.prepare(
      "UPDATE tickets SET status='IN_PROGRESS', updated_at=?, version=version+1 WHERE ticket_id=? AND status='QUEUED' AND version=1"
    ).bind(81, ticketId).run();

    const results = await Promise.all([transition(), transition()]);
    const changed = results.filter(result => Number(result.meta?.changes ?? 0) === 1);
    const unchanged = results.filter(result => Number(result.meta?.changes ?? 0) === 0);
    expect(changed).toHaveLength(1);
    expect(unchanged).toHaveLength(1);

    const final = await db.prepare(
      "SELECT status, version FROM tickets WHERE ticket_id=?"
    ).bind(ticketId).first();
    expect(final.status).toBe("IN_PROGRESS");
    expect(Number(final.version)).toBe(2);

    console.log(JSON.stringify({
      simulation: "local Workers D1-compatible runtime; not hosted D1",
      concurrentCommands: results.length,
      acceptedTransitions: changed.length,
      staleVersionConflicts: unchanged.length,
      finalTicket: final,
      limitation: "SQL optimistic-concurrency guard only; command receipt persistence and Worker response mapping are not part of this test."
    }));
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


  it("validates authorized stable keyset pagination and compares queue index shapes at 100,000 rows", async () => {
    await db.prepare(`
      CREATE TABLE queue_pagination_fixture (
        ticket_id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL,
        work_location_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )
    `).run();
    await db.prepare(`
      CREATE TABLE queue_pagination_scope_fixture (
        user_id TEXT NOT NULL,
        work_location_id TEXT NOT NULL,
        valid_from INTEGER NOT NULL,
        valid_until INTEGER,
        status TEXT NOT NULL,
        PRIMARY KEY(user_id, work_location_id)
      )
    `).run();
    await db.prepare(`
      CREATE INDEX ix_queue_pagination_location_status_created
      ON queue_pagination_fixture(work_location_id, status, created_at, ticket_id)
    `).run();
    await db.prepare(`
      CREATE INDEX ix_queue_pagination_customer_location_status_created
      ON queue_pagination_fixture(customer_id, work_location_id, status, created_at, ticket_id)
    `).run();
    await db.prepare(`
      INSERT INTO queue_pagination_scope_fixture
      VALUES ('u1', 'loc01', 1, NULL, 'ACTIVE')
    `).run();

    const insert = db.prepare(
      "INSERT INTO queue_pagination_fixture(ticket_id, customer_id, work_location_id, status, created_at) VALUES (?, ?, ?, ?, ?)"
    );
    for (let start = 1; start <= 100000; start += 100) {
      const batch = [];
      for (let i = start; i < start + 100; i++) {
        const customer = "c" + String((Math.floor((i - 1) / 20) % 20) + 1).padStart(2, "0");
        const location = "loc" + String(((i - 1) % 20) + 1).padStart(2, "0");
        const status = ["QUEUED", "PENDING", "REVISION", "CLOSED", "CANCELLED"][(i - 1) % 5];
        const createdAt = Math.floor((i - 1) / 3);
        batch.push(insert.bind("qp" + String(i).padStart(6, "0"), customer, location, status, createdAt));
      }
      await db.batch(batch);
    }

    const customerDistribution = await db.prepare(
      "SELECT COUNT(DISTINCT customer_id) AS n FROM queue_pagination_fixture WHERE work_location_id = ?"
    ).bind("loc01").first();
    expect(customerDistribution.n).toBe(20);

    const baseSql = (customerFiltered, afterCursor) => `
      SELECT q.ticket_id, q.customer_id, q.status, q.created_at
      FROM queue_pagination_fixture q
      WHERE EXISTS (
        SELECT 1 FROM queue_pagination_scope_fixture s
        WHERE s.user_id = ?
          AND s.work_location_id = q.work_location_id
          AND s.status = 'ACTIVE'
          AND s.valid_from <= ?
          AND (s.valid_until IS NULL OR s.valid_until > ?)
      )
        AND q.work_location_id = ?
        ${customerFiltered ? "AND q.customer_id = ?" : ""}
        AND q.status IN ('REVISION', 'QUEUED', 'PENDING')
        ${afterCursor ? "AND (q.created_at, q.ticket_id) > (?, ?)" : ""}
      ORDER BY q.created_at, q.ticket_id
      LIMIT 10
    `;

    const execute = async (customerId, cursor, now = 50000) => {
      const filtered = customerId !== null;
      const after = cursor !== null;
      const values = ["u1", now, now, "loc01"];
      if (filtered) values.push(customerId);
      if (after) values.push(cursor.created_at, cursor.ticket_id);
      const sql = baseSql(filtered, after);
      const result = await db.prepare(sql).bind(...values).all();
      const plan = await db.prepare("EXPLAIN QUERY PLAN " + sql).bind(...values).all();
      return {
        rows: result.results,
        rowsRead: Number(result.meta?.rows_read ?? NaN),
        rowsWritten: Number(result.meta?.rows_written ?? NaN),
        plan: plan.results.map((row) => row.detail ?? "").join(" | ")
      };
    };

    const page1 = await execute(null, null);
    const page2 = await execute(null, page1.rows.at(-1));
    const page3 = await execute(null, page2.rows.at(-1));
    const traversed = [...page1.rows, ...page2.rows, ...page3.rows];
    const ids = traversed.map(row => row.ticket_id);
    expect(page1.rows).toHaveLength(10);
    expect(page2.rows).toHaveLength(10);
    expect(page3.rows).toHaveLength(10);
    expect(new Set(ids).size).toBe(30);
    expect(ids).toEqual([...ids].sort((a, b) => {
      const left = traversed.find(x => x.ticket_id === a);
      const right = traversed.find(x => x.ticket_id === b);
      return left.created_at - right.created_at || a.localeCompare(b);
    }));
    expect(traversed.every(row => row.status === "QUEUED" || row.status === "PENDING" || row.status === "REVISION")).toBe(true);

    const customerFirst = await execute("c07", null);
    const customerSecond = await execute("c07", customerFirst.rows.at(-1));
    expect(customerFirst.rows).toHaveLength(10);
    expect(customerSecond.rows).toHaveLength(10);
    expect([...customerFirst.rows, ...customerSecond.rows].every(row => row.customer_id === "c07")).toBe(true);
    expect(new Set([...customerFirst.rows, ...customerSecond.rows].map(row => row.ticket_id)).size).toBe(20);

    const baseline = {
      defaultPage1: page1.rowsRead,
      defaultPage2: page2.rowsRead,
      customerPage1: customerFirst.rowsRead,
      customerPage2: customerSecond.rowsRead,
      defaultPlan: page1.plan,
      customerPlan: customerFirst.plan
    };

    const writeSql = "INSERT INTO queue_pagination_fixture(ticket_id, customer_id, work_location_id, status, created_at) VALUES (?, ?, ?, 'QUEUED', ?)";
    const baselineInsert = await db.prepare(writeSql).bind("write-base", "c07", "loc01", 1000001).run();
    const baselineUpdate = await db.prepare(
      "UPDATE queue_pagination_fixture SET status='PENDING' WHERE ticket_id=? AND status='QUEUED'"
    ).bind("write-base").run();

    await db.prepare("DROP INDEX ix_queue_pagination_location_status_created").run();
    await db.prepare(`
      CREATE INDEX ix_queue_pagination_location_created
      ON queue_pagination_fixture(work_location_id, created_at, ticket_id, status)
    `).run();
    const orderedIndexInsert = await db.prepare(writeSql).bind("write-ordered", "c07", "loc01", 1000002).run();
    const orderedIndexUpdate = await db.prepare(
      "UPDATE queue_pagination_fixture SET status='PENDING' WHERE ticket_id=? AND status='QUEUED'"
    ).bind("write-ordered").run();
    const orderedIndexPage1 = await execute(null, null);
    const orderedIndexPage2 = await execute(null, page1.rows.at(-1));
    const orderedIndexCustomer = await execute("c07", null);

    await db.prepare("DROP INDEX ix_queue_pagination_customer_location_status_created").run();
    await db.prepare(`
      CREATE INDEX ix_queue_pagination_location_customer_created
      ON queue_pagination_fixture(work_location_id, customer_id, created_at, ticket_id, status)
    `).run();
    const customerIndexInsert = await db.prepare(writeSql).bind("write-customer", "c07", "loc01", 1000003).run();
    const customerIndexUpdate = await db.prepare(
      "UPDATE queue_pagination_fixture SET status='PENDING' WHERE ticket_id=? AND status='QUEUED'"
    ).bind("write-customer").run();
    const customerIndexPage1 = await execute("c07", null);
    const customerIndexPage2 = await execute("c07", customerFirst.rows.at(-1));

    for (const result of [page1, page2, page3, page1, page2, customerFirst, customerSecond, orderedIndexPage1, orderedIndexPage2, orderedIndexCustomer, customerIndexPage1, customerIndexPage2]) {
      expect(Number.isFinite(result.rowsRead)).toBe(true);
      expect(result.rowsWritten).toBe(0);
    }
    expect(orderedIndexPage1.rows.map(x => x.ticket_id)).toEqual(page1.rows.map(x => x.ticket_id));
    expect(orderedIndexPage2.rows.map(x => x.ticket_id)).toEqual(page2.rows.map(x => x.ticket_id));
    expect(customerIndexPage1.rows.map(x => x.ticket_id)).toEqual(customerFirst.rows.map(x => x.ticket_id));
    expect(customerIndexPage2.rows.map(x => x.ticket_id)).toEqual(customerSecond.rows.map(x => x.ticket_id));

    console.log(JSON.stringify({
      simulation: "local Workers D1-compatible runtime; isolated 100k-row fixture; not hosted D1",
      fixture: { tickets: 100000, customers: 20, workLocations: 20, authorizedLocationsForUser: 1, duplicateCreatedAtValues: true },
      baselineCurrentIndex: baseline,
      alternativeOrderedIndex: {
        defaultPage1RowsRead: orderedIndexPage1.rowsRead,
        defaultPage2RowsRead: orderedIndexPage2.rowsRead,
        customerPage1RowsRead: orderedIndexCustomer.rowsRead,
        plan: orderedIndexPage1.plan
      },
      alternativeCustomerIndex: {
        customerPage1RowsRead: customerIndexPage1.rowsRead,
        customerPage2RowsRead: customerIndexPage2.rowsRead,
        plan: customerIndexPage1.plan
      },
      writeAmplification: {
        currentIndex: {
          insertRowsWritten: Number(baselineInsert.meta?.rows_written ?? NaN),
          statusUpdateRowsWritten: Number(baselineUpdate.meta?.rows_written ?? NaN)
        },
        afterReplacingLocationIndex: {
          insertRowsWritten: Number(orderedIndexInsert.meta?.rows_written ?? NaN),
          statusUpdateRowsWritten: Number(orderedIndexUpdate.meta?.rows_written ?? NaN)
        },
        afterReplacingCustomerIndex: {
          insertRowsWritten: Number(customerIndexInsert.meta?.rows_written ?? NaN),
          statusUpdateRowsWritten: Number(customerIndexUpdate.meta?.rows_written ?? NaN)
        }
      },
      invariants: ["authorized Work Location only", "actionable statuses only", "stable created_at + ticket_id cursor", "no duplicate Ticket across first three pages", "Customer filter preserved across pages"],
      note: "Index alternatives are benchmark-only. Do not add them to production DDL unless read savings justify write amplification across the complete command cycle."
    }));
  });



  it("replays a complete Ticket and Mobilization Batch lifecycle with per-command D1 row accounting", async () => {
    const now = 2000000;
    await run(
      "INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
      ["u2", "auth-u2", "EMP-002", "Synthetic Supervisor", "SUPERVISOR", "ACTIVE", now, now]
    );
    await run(
      "INSERT INTO team_memberships (membership_id, team_id, user_id, valid_from, valid_until, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
      ["tm-u2-cycle", "team1", "u2", now, null, "ACTIVE", "u2", now, now]
    );
    await run(
      "INSERT INTO user_location_scopes (scope_id, user_id, work_location_id, valid_from, valid_until, status, granted_by, reason_code, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      ["scope-u2-cycle", "u2", "loc01", now, null, "ACTIVE", "u2", "TEST_SCOPE", now, now]
    );
    await run(
      "INSERT INTO devices (device_id, user_id, device_label, status, registered_at, last_seen_at, revoked_at, revoked_by, revoke_reason_code) VALUES (?,?,?,?,?,?,?,?,?)",
      ["dev2", "u2", "Synthetic supervisor device", "ACTIVE", now, now, null, null, null]
    );
    await run(
      "INSERT INTO devices (device_id, user_id, device_label, status, registered_at, last_seen_at, revoked_at, revoked_by, revoke_reason_code) VALUES (?,?,?,?,?,?,?,?,?)",
      ["dev1-cycle", "u1", "Synthetic technician device", "ACTIVE", now, now, null, null, null]
    );

    const metrics = [];
    const receipt = (actor, device, commandId, commandType, entityId, time) =>
      db.prepare("INSERT INTO command_receipts (receipt_id, actor_user_id, device_id, command_id, command_type, payload_sha256, outcome, entity_type, entity_id, response_json, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind("receipt-" + commandId, actor, device, commandId, commandType, "b".repeat(64), "ACCEPTED", "TICKET", entityId, JSON.stringify({ ok: true, entityId }), time);
    const executeCommand = async (name, statements, expectedChanges) => {
      const results = await db.batch(statements);
      const changes = results.map(result => Number(result.meta?.changes ?? 0));
      expect(changes).toEqual(expectedChanges);
      const rowsRead = results.reduce((sum, result) => sum + Number(result.meta?.rows_read ?? 0), 0);
      const rowsWritten = results.reduce((sum, result) => sum + Number(result.meta?.rows_written ?? 0), 0);
      metrics.push({ command: name, rowsRead, rowsWritten, statements: results.length });
    };

    await executeCommand("CREATE_TICKET", [
      db.prepare("INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind("t-cycle-001", null, "c1", "loc01", "type1", "NORMAL", "QUEUED", "Lifecycle simulation ticket", "u2", now, now, null, 1, null, null, null, null),
      db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind("te-cycle-create", "t-cycle-001", "TICKET_CREATED", "u2", now, null, "QUEUED", 1, "cmd-cycle-create", null, null),
      receipt("u2", "dev2", "cmd-cycle-create", "CREATE_TICKET", "t-cycle-001", now)
    ], [1, 1, 1]);

    await executeCommand("SELF_CLAIM", [
      db.prepare(`INSERT INTO ticket_claims (claim_id, ticket_id, claim_mode, requested_by, assigned_to, assigned_by, state, created_at, ended_at, end_reason_code, version)
        SELECT 'claim-cycle-001', t.ticket_id, 'SELF_CLAIM', 'u1', 'u1', NULL, 'ACTIVE', ?, NULL, NULL, 1
        FROM tickets t
        WHERE t.ticket_id='t-cycle-001' AND t.status IN ('QUEUED','PENDING','REVISION')
          AND EXISTS (SELECT 1 FROM users u WHERE u.user_id='u1' AND u.status='ACTIVE' AND u.role='TECHNICIAN')
          AND EXISTS (SELECT 1 FROM user_location_scopes s WHERE s.user_id='u1' AND s.work_location_id=t.work_location_id AND s.status='ACTIVE' AND s.valid_from<=? AND (s.valid_until IS NULL OR s.valid_until>?))
          AND EXISTS (SELECT 1 FROM team_memberships tm WHERE tm.user_id='u1' AND tm.team_id='team1' AND tm.status='ACTIVE' AND tm.valid_from<=? AND (tm.valid_until IS NULL OR tm.valid_until>?))`)
        .bind(now + 1, now, now, now, now),
      db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind("te-cycle-claim", "t-cycle-001", "CLAIM_CREATED", "u1", now + 1, null, null, 1, "cmd-cycle-claim", null, null),
      receipt("u1", "dev1-cycle", "cmd-cycle-claim", "SELF_CLAIM", "t-cycle-001", now + 1)
    ], [1, 1, 1]);

    await executeCommand("CREATE_BATCH_ATTACH", [
      db.prepare("INSERT INTO mobilization_batches (batch_id, batch_ref, customer_id, work_location_id, team_id, pic_user_id, status, origin_code, return_point_code, created_by, created_at, updated_at, version, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind("batch-cycle-001", null, "c1", "loc01", "team1", "u2", "OPEN", "BASE", "BASE", "u2", now + 2, now + 2, 1, null, null),
      db.prepare("INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?)")
        .bind("be-cycle-create", "batch-cycle-001", "BATCH_CREATED", "u2", now + 2, 1, null, null),
      db.prepare("INSERT INTO mobilization_ticket_memberships (membership_id, batch_id, ticket_id, attached_by, attached_at, ended_by, ended_at, end_type, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind("mem-cycle-001", "batch-cycle-001", "t-cycle-001", "u2", now + 2, null, null, null, null, 1),
      receipt("u2", "dev2", "cmd-cycle-batch-create", "CREATE_BATCH_ATTACH", "t-cycle-001", now + 2)
    ], [1, 1, 1, 1]);

    await executeCommand("START_MOBILIZATION_AND_WORK", [
      db.prepare("UPDATE mobilization_batches SET status='IN_PROGRESS', updated_at=?, version=version+1 WHERE batch_id=? AND status='OPEN' AND version=1 AND pic_user_id='u2'")
        .bind(now + 3, "batch-cycle-001"),
      db.prepare("INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?)")
        .bind("be-cycle-start", "batch-cycle-001", "STARTED", "u2", now + 3, 2, null, null),
      db.prepare("UPDATE tickets SET status='IN_PROGRESS', updated_at=?, version=version+1 WHERE ticket_id='t-cycle-001' AND status='QUEUED' AND EXISTS (SELECT 1 FROM ticket_claims c WHERE c.ticket_id=tickets.ticket_id AND c.assigned_to='u1' AND c.state='ACTIVE')")
        .bind(now + 3),
      db.prepare("INSERT INTO ticket_executions (execution_id, claim_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version) SELECT 'exec-cycle-001', 'claim-cycle-001', ticket_id, 'u1', 'u1', ?, NULL, NULL, 1 FROM tickets WHERE ticket_id='t-cycle-001' AND status='IN_PROGRESS'")
        .bind(now + 3),
      db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind("te-cycle-start", "t-cycle-001", "WORK_STARTED", "u1", now + 3, "QUEUED", "IN_PROGRESS", 2, "cmd-cycle-start", null, null),
      receipt("u1", "dev1-cycle", "cmd-cycle-start", "START_WORK", "t-cycle-001", now + 3)
    ], [1, 1, 1, 1, 1, 1]);

    await executeCommand("PENDING_AND_END_EXECUTION", [
      db.prepare("UPDATE ticket_executions SET ended_at=?, end_reason_code='PAUSED_PENDING', version=version+1 WHERE execution_id='exec-cycle-001' AND ended_at IS NULL")
        .bind(now + 4),
      db.prepare("UPDATE tickets SET status='PENDING', pending_reason_code='WAITING_PART', updated_at=?, version=version+1 WHERE ticket_id='t-cycle-001' AND status='IN_PROGRESS'")
        .bind(now + 4),
      db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind("te-cycle-pending", "t-cycle-001", "WORK_PENDING", "u1", now + 4, "IN_PROGRESS", "PENDING", 3, "cmd-cycle-pending", "WAITING_PART", null),
      receipt("u1", "dev1-cycle", "cmd-cycle-pending", "MARK_PENDING", "t-cycle-001", now + 4)
    ], [1, 1, 1, 1]);

    await executeCommand("RETURN_AND_CLOSE_FIRST_BATCH", [
      db.prepare("UPDATE mobilization_batches SET status='RETURNING', updated_at=?, version=version+1 WHERE batch_id='batch-cycle-001' AND status='IN_PROGRESS' AND version=2")
        .bind(now + 5),
      db.prepare("INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?)")
        .bind("be-cycle-return", "batch-cycle-001", "RETURN_STARTED", "u2", now + 5, 3, null, null),
      db.prepare("UPDATE mobilization_ticket_memberships SET ended_by='u2', ended_at=?, end_type='BATCH_CLOSED', end_reason_code='BATCH_CLOSED', version=version+1 WHERE membership_id='mem-cycle-001' AND ended_at IS NULL")
        .bind(now + 6),
      db.prepare("UPDATE mobilization_batches SET status='CLOSED', closed_at=?, updated_at=?, version=version+1 WHERE batch_id='batch-cycle-001' AND status='RETURNING' AND version=3")
        .bind(now + 6, now + 6),
      db.prepare("INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?)")
        .bind("be-cycle-close", "batch-cycle-001", "CLOSED", "u2", now + 6, 4, null, null),
      receipt("u2", "dev2", "cmd-cycle-batch-close", "CLOSE_BATCH", "t-cycle-001", now + 6)
    ], [1, 1, 1, 1, 1, 1]);

    await executeCommand("RESUME_IN_NEW_BATCH", [
      db.prepare("INSERT INTO mobilization_batches (batch_id, batch_ref, customer_id, work_location_id, team_id, pic_user_id, status, origin_code, return_point_code, created_by, created_at, updated_at, version, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind("batch-cycle-002", null, "c1", "loc01", "team1", "u2", "OPEN", "BASE", "BASE", "u2", now + 7, now + 7, 1, null, null),
      db.prepare("INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?)")
        .bind("be-cycle-create-2", "batch-cycle-002", "BATCH_CREATED", "u2", now + 7, 1, null, null),
      db.prepare("INSERT INTO mobilization_ticket_memberships (membership_id, batch_id, ticket_id, attached_by, attached_at, ended_by, ended_at, end_type, end_reason_code, version) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind("mem-cycle-002", "batch-cycle-002", "t-cycle-001", "u2", now + 7, null, null, null, null, 1),
      db.prepare("UPDATE mobilization_batches SET status='IN_PROGRESS', updated_at=?, version=version+1 WHERE batch_id='batch-cycle-002' AND status='OPEN' AND version=1")
        .bind(now + 8),
      db.prepare("INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?)")
        .bind("be-cycle-start-2", "batch-cycle-002", "STARTED", "u2", now + 8, 2, null, null),
      db.prepare("UPDATE tickets SET status='IN_PROGRESS', pending_reason_code=NULL, updated_at=?, version=version+1 WHERE ticket_id='t-cycle-001' AND status='PENDING' AND EXISTS (SELECT 1 FROM ticket_claims c WHERE c.ticket_id=tickets.ticket_id AND c.assigned_to='u1' AND c.state='ACTIVE')")
        .bind(now + 8),
      db.prepare("INSERT INTO ticket_executions (execution_id, claim_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version) SELECT 'exec-cycle-002', 'claim-cycle-001', ticket_id, 'u1', 'u1', ?, NULL, NULL, 1 FROM tickets WHERE ticket_id='t-cycle-001' AND status='IN_PROGRESS'")
        .bind(now + 8),
      db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind("te-cycle-resume", "t-cycle-001", "WORK_RESUMED", "u1", now + 8, "PENDING", "IN_PROGRESS", 4, "cmd-cycle-resume", null, null),
      receipt("u1", "dev1-cycle", "cmd-cycle-resume", "RESUME_WORK", "t-cycle-001", now + 8)
    ], [1, 1, 1, 1, 1, 1, 1, 1, 1]);

    await executeCommand("SUBMIT_FOR_VERIFICATION", [
      db.prepare("UPDATE ticket_executions SET ended_at=?, end_reason_code='SUBMITTED', version=version+1 WHERE execution_id='exec-cycle-002' AND ended_at IS NULL")
        .bind(now + 9),
      db.prepare("UPDATE tickets SET status='AWAITING_VERIFICATION', updated_at=?, version=version+1 WHERE ticket_id='t-cycle-001' AND status='IN_PROGRESS'")
        .bind(now + 9),
      db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind("te-cycle-submit", "t-cycle-001", "SUBMITTED_FOR_VERIFICATION", "u1", now + 9, "IN_PROGRESS", "AWAITING_VERIFICATION", 5, "cmd-cycle-submit", null, null),
      receipt("u1", "dev1-cycle", "cmd-cycle-submit", "SUBMIT_FOR_VERIFICATION", "t-cycle-001", now + 9)
    ], [1, 1, 1, 1]);

    await executeCommand("VERIFY_AND_CLOSE", [
      db.prepare("UPDATE tickets SET status='CLOSED', closed_at=?, updated_at=?, version=version+1 WHERE ticket_id='t-cycle-001' AND status='AWAITING_VERIFICATION' AND EXISTS (SELECT 1 FROM users u JOIN user_location_scopes s ON s.user_id=u.user_id WHERE u.user_id='u2' AND u.role IN ('SUPERVISOR','MANAGER','SUPERUSER') AND u.status='ACTIVE' AND s.work_location_id=tickets.work_location_id AND s.status='ACTIVE' AND s.valid_from<=? AND (s.valid_until IS NULL OR s.valid_until>?))")
        .bind(now + 10, now + 10, now + 10, now + 10),
      db.prepare("UPDATE ticket_claims SET state='RELEASED', ended_at=?, end_reason_code='TICKET_CLOSED', version=version+1 WHERE ticket_id='t-cycle-001' AND state='ACTIVE'")
        .bind(now + 10),
      db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind("te-cycle-close", "t-cycle-001", "VERIFIED_CLOSED", "u2", now + 10, "AWAITING_VERIFICATION", "CLOSED", 6, "cmd-cycle-verify", null, null),
      receipt("u2", "dev2", "cmd-cycle-verify", "VERIFY_TICKET", "t-cycle-001", now + 10)
    ], [1, 1, 1, 1]);

    await executeCommand("RETURN_AND_CLOSE_SECOND_BATCH", [
      db.prepare("UPDATE mobilization_batches SET status='RETURNING', updated_at=?, version=version+1 WHERE batch_id='batch-cycle-002' AND status='IN_PROGRESS' AND version=2")
        .bind(now + 11),
      db.prepare("INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?)")
        .bind("be-cycle-return-2", "batch-cycle-002", "RETURN_STARTED", "u2", now + 11, 3, null, null),
      db.prepare("UPDATE mobilization_ticket_memberships SET ended_by='u2', ended_at=?, end_type='BATCH_CLOSED', end_reason_code='BATCH_CLOSED', version=version+1 WHERE membership_id='mem-cycle-002' AND ended_at IS NULL")
        .bind(now + 12),
      db.prepare("UPDATE mobilization_batches SET status='CLOSED', closed_at=?, updated_at=?, version=version+1 WHERE batch_id='batch-cycle-002' AND status='RETURNING' AND version=3")
        .bind(now + 12, now + 12),
      db.prepare("INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?)")
        .bind("be-cycle-close-2", "batch-cycle-002", "CLOSED", "u2", now + 12, 4, null, null),
      receipt("u2", "dev2", "cmd-cycle-batch-close-2", "CLOSE_BATCH", "t-cycle-001", now + 12)
    ], [1, 1, 1, 1, 1, 1]);

    const finalTicket = await db.prepare("SELECT status, version, closed_at FROM tickets WHERE ticket_id='t-cycle-001'").first();
    const finalClaim = await db.prepare("SELECT state FROM ticket_claims WHERE claim_id='claim-cycle-001'").first();
    const finalBatches = await db.prepare("SELECT status FROM mobilization_batches WHERE batch_id IN ('batch-cycle-001','batch-cycle-002') ORDER BY batch_id").all();
    const activeExecutions = await db.prepare("SELECT COUNT(*) AS n FROM ticket_executions WHERE ticket_id='t-cycle-001' AND ended_at IS NULL").first();
    expect(finalTicket.status).toBe("CLOSED");
    expect(finalTicket.version).toBe(6);
    expect(finalTicket.closed_at).toBe(now + 10);
    expect(finalClaim.state).toBe("RELEASED");
    expect(finalBatches.results.map(row => row.status)).toEqual(["CLOSED", "CLOSED"]);
    expect(activeExecutions.n).toBe(0);

    const total = metrics.reduce((acc, item) => ({
      rowsRead: acc.rowsRead + item.rowsRead,
      rowsWritten: acc.rowsWritten + item.rowsWritten
    }), { rowsRead: 0, rowsWritten: 0 });
    console.log(JSON.stringify({
      simulation: "local Workers D1-compatible runtime; synthetic SQL command-cycle replay; not production Worker handlers or hosted D1",
      lifecycle: ["CREATE_TICKET", "SELF_CLAIM", "CREATE_BATCH_ATTACH", "START_MOBILIZATION_AND_WORK", "PENDING_AND_END_EXECUTION", "RETURN_AND_CLOSE_FIRST_BATCH", "RESUME_IN_NEW_BATCH", "SUBMIT_FOR_VERIFICATION", "VERIFY_AND_CLOSE", "RETURN_AND_CLOSE_SECOND_BATCH"],
      commandMetrics: metrics,
      totalCommandRowsRead: total.rowsRead,
      totalCommandRowsWritten: total.rowsWritten,
      finalState: { ticket: finalTicket, claim: finalClaim.state, batches: finalBatches.results.map(row => row.status), activeExecutions: activeExecutions.n },
      limitations: ["one synthetic Ticket only", "no photo/R2 transfer", "no skill requirement matrix in this replay", "no offline outbox/sync conflicts", "no concurrent actors or injected rollback faults", "SQL path simulation only; command handlers not implemented"]
    }));
  });



  it("replays 10 concurrent independent Ticket lifecycles with per-command row accounting", async () => {
    const now = 4000000;
    const supervisor = "cycle-supervisor";
    const supervisorDevice = "cycle-supervisor-device";
    const actors = Array.from({ length: 10 }, (_, i) => "cycle-tech-" + String(i + 1).padStart(2, "0"));

    const users = [
      db.prepare("INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(supervisor, "auth-" + supervisor, "CYCLE-SUP", "Cycle Supervisor", "SUPERVISOR", "ACTIVE", now, now),
      ...actors.map((id, i) => db.prepare(
        "INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)"
      ).bind(id, "auth-" + id, "CYCLE-" + i, "Cycle Technician " + (i + 1), "TECHNICIAN", "ACTIVE", now, now))
    ];
    const devices = [
      db.prepare("INSERT INTO devices (device_id, user_id, device_label, status, registered_at, last_seen_at, revoked_at, revoked_by, revoke_reason_code) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind(supervisorDevice, supervisor, "Cycle Supervisor Device", "ACTIVE", now, now, null, null, null),
      ...actors.map((id, i) => db.prepare(
        "INSERT INTO devices (device_id, user_id, device_label, status, registered_at, last_seen_at, revoked_at, revoked_by, revoke_reason_code) VALUES (?,?,?,?,?,?,?,?,?)"
      ).bind("cycle-device-" + i, id, "Cycle Device " + i, "ACTIVE", now, now, null, null, null))
    ];
    const memberships = [
      db.prepare("INSERT INTO team_memberships (membership_id, team_id, user_id, valid_from, valid_until, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind("cycle-team-supervisor", "team1", supervisor, now, null, "ACTIVE", "u1", now, now),
      ...actors.map((id, i) => db.prepare(
        "INSERT INTO team_memberships (membership_id, team_id, user_id, valid_from, valid_until, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)"
      ).bind("cycle-team-" + i, "team1", id, now, null, "ACTIVE", "u1", now, now))
    ];
    const scopes = [
      db.prepare("INSERT INTO user_location_scopes (scope_id, user_id, work_location_id, valid_from, valid_until, status, granted_by, reason_code, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .bind("cycle-scope-supervisor", supervisor, "loc01", now, null, "ACTIVE", "u1", "CYCLE_TEST", now, now),
      ...actors.map((id, i) => db.prepare(
        "INSERT INTO user_location_scopes (scope_id, user_id, work_location_id, valid_from, valid_until, status, granted_by, reason_code, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
      ).bind("cycle-scope-" + i, id, "loc01", now, null, "ACTIVE", "u1", "CYCLE_TEST", now, now))
    ];
    await db.batch([...users, ...devices, ...memberships, ...scopes]);

    const receipt = (actor, device, commandId, commandType, entityId, time) =>
      db.prepare("INSERT INTO command_receipts (receipt_id, actor_user_id, device_id, command_id, command_type, payload_sha256, outcome, entity_type, entity_id, response_json, created_at) SELECT ?,?,?,?,?,?,'ACCEPTED','TICKET',?,?,? WHERE changes()=1")
        .bind("cycle-receipt-" + commandId, actor, device, commandId, commandType, "d".repeat(64), entityId, JSON.stringify({ ok: true, entityId }), time);

    const metrics = [];
    const execute = async (name, statements, expected) => {
      const results = await db.batch(statements);
      const changes = results.map(result => Number(result.meta?.changes ?? 0));
      expect(changes, name).toEqual(expected);
      const rowsRead = results.reduce((sum, result) => sum + Number(result.meta?.rows_read ?? 0), 0);
      const rowsWritten = results.reduce((sum, result) => sum + Number(result.meta?.rows_written ?? 0), 0);
      metrics.push({ command: name, rowsRead, rowsWritten, statements: results.length });
    };

    const runActorCycle = async (actor, i) => {
      const n = String(i + 1).padStart(2, "0");
      const ticket = "cycle-ticket-" + n;
      const batch = "cycle-batch-" + n;
      const device = "cycle-device-" + i;
      const claim = "cycle-claim-" + n;
      const execution = "cycle-execution-" + n;
      const t = now + i * 100;

      await execute("CREATE_TICKET", [
        db.prepare("INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(ticket, null, "c1", "loc01", "type1", "NORMAL", "QUEUED", "Concurrent lifecycle " + n, supervisor, t, t, null, 1, null, null, null, null),
        db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
          .bind("cycle-event-create-" + n, ticket, "TICKET_CREATED", supervisor, t, null, "QUEUED", 1, "cycle-create-" + n, null, null),
        receipt(supervisor, supervisorDevice, "cycle-create-" + n, "CREATE_TICKET", ticket, t)
      ], [1, 1, 1]);

      await execute("SELF_CLAIM", [
        db.prepare(`INSERT INTO ticket_claims (claim_id, ticket_id, claim_mode, requested_by, assigned_to, assigned_by, state, created_at, ended_at, end_reason_code, version)
          SELECT ?, t.ticket_id, 'SELF_CLAIM', ?, ?, NULL, 'ACTIVE', ?, NULL, NULL, 1
          FROM tickets t WHERE t.ticket_id=? AND t.status='QUEUED'
          AND EXISTS (SELECT 1 FROM users u WHERE u.user_id=? AND u.role='TECHNICIAN' AND u.status='ACTIVE')
          AND EXISTS (SELECT 1 FROM user_location_scopes s WHERE s.user_id=? AND s.work_location_id=t.work_location_id AND s.status='ACTIVE' AND s.valid_from<=? AND (s.valid_until IS NULL OR s.valid_until>?))
          AND EXISTS (SELECT 1 FROM team_memberships tm WHERE tm.user_id=? AND tm.team_id='team1' AND tm.status='ACTIVE' AND tm.valid_from<=? AND (tm.valid_until IS NULL OR tm.valid_until>?))`)
          .bind(claim, actor, actor, t + 1, ticket, actor, actor, now, now, actor, now, now),
        db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) SELECT ?,ticket_id,'CLAIM_CREATED',?,?,NULL,NULL,version,?,NULL,NULL FROM tickets WHERE ticket_id=? AND changes()=1")
          .bind("cycle-event-claim-" + n, actor, t + 1, "cycle-claim-" + n, ticket),
        receipt(actor, device, "cycle-claim-" + n, "SELF_CLAIM", ticket, t + 1)
      ], [1, 1, 1]);

      await execute("CREATE_BATCH_ATTACH", [
        db.prepare("INSERT INTO mobilization_batches (batch_id, batch_ref, customer_id, work_location_id, team_id, pic_user_id, status, origin_code, return_point_code, created_by, created_at, updated_at, version, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(batch, null, "c1", "loc01", "team1", supervisor, "OPEN", "BASE", "BASE", supervisor, t + 2, t + 2, 1, null, null),
        db.prepare("INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) SELECT ?,batch_id,'BATCH_CREATED',?,?,1,NULL,NULL FROM mobilization_batches WHERE batch_id=? AND changes()=1")
          .bind("cycle-batch-created-" + n, supervisor, t + 2, batch),
        db.prepare("INSERT INTO mobilization_ticket_memberships (membership_id, batch_id, ticket_id, attached_by, attached_at, ended_by, ended_at, end_type, end_reason_code, version) SELECT ?,?,?,?, ?,NULL,NULL,NULL,NULL,1 WHERE changes()=1")
          .bind("cycle-membership-" + n, batch, ticket, supervisor, t + 2),
        receipt(supervisor, supervisorDevice, "cycle-batch-create-" + n, "CREATE_BATCH_ATTACH", ticket, t + 2)
      ], [1, 1, 1, 1]);

      await execute("START_MOBILIZATION_AND_WORK", [
        db.prepare("UPDATE mobilization_batches SET status='IN_PROGRESS',updated_at=?,version=version+1 WHERE batch_id=? AND status='OPEN' AND version=1 AND pic_user_id=?")
          .bind(t + 3, batch, supervisor),
        db.prepare("INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) SELECT ?,batch_id,'STARTED',?,?,2,NULL,NULL FROM mobilization_batches WHERE batch_id=? AND status='IN_PROGRESS' AND changes()=1")
          .bind("cycle-batch-start-" + n, supervisor, t + 3, batch),
        db.prepare("UPDATE tickets SET status='IN_PROGRESS',updated_at=?,version=version+1 WHERE ticket_id=? AND status='QUEUED' AND EXISTS (SELECT 1 FROM ticket_claims c WHERE c.ticket_id=tickets.ticket_id AND c.assigned_to=? AND c.state='ACTIVE') AND EXISTS (SELECT 1 FROM mobilization_ticket_memberships m WHERE m.ticket_id=tickets.ticket_id AND m.batch_id=? AND m.ended_at IS NULL) AND changes()=1")
          .bind(t + 3, ticket, actor, batch),
        db.prepare("INSERT INTO ticket_executions (execution_id, claim_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version) SELECT ?,?,ticket_id,?,?,?,NULL,NULL,1 FROM tickets WHERE ticket_id=? AND status='IN_PROGRESS' AND changes()=1")
          .bind(execution, claim, actor, actor, t + 3, ticket),
        db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) SELECT ?,ticket_id,'WORK_STARTED',?,?, 'QUEUED','IN_PROGRESS',version,?,NULL,NULL FROM tickets WHERE ticket_id=? AND changes()=1")
          .bind("cycle-event-start-" + n, actor, t + 3, "cycle-start-" + n, ticket),
        receipt(actor, device, "cycle-start-" + n, "START_WORK", ticket, t + 3)
      ], [1, 1, 1, 1, 1, 1]);

      await execute("SUBMIT_FOR_VERIFICATION", [
        db.prepare("UPDATE ticket_executions SET ended_at=?,end_reason_code='SUBMITTED',version=version+1 WHERE execution_id=? AND ended_at IS NULL")
          .bind(t + 4, execution),
        db.prepare("UPDATE tickets SET status='AWAITING_VERIFICATION',updated_at=?,version=version+1 WHERE ticket_id=? AND status='IN_PROGRESS' AND EXISTS (SELECT 1 FROM ticket_executions e WHERE e.ticket_id=tickets.ticket_id AND e.ended_at IS NOT NULL) AND changes()=1")
          .bind(t + 4, ticket),
        db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) SELECT ?,ticket_id,'SUBMITTED_FOR_VERIFICATION',?,?, 'IN_PROGRESS','AWAITING_VERIFICATION',version,?,NULL,NULL FROM tickets WHERE ticket_id=? AND changes()=1")
          .bind("cycle-event-submit-" + n, actor, t + 4, "cycle-submit-" + n, ticket),
        receipt(actor, device, "cycle-submit-" + n, "SUBMIT_FOR_VERIFICATION", ticket, t + 4)
      ], [1, 1, 1, 1]);

      await execute("CLOSE_MOBILIZATION_BATCH", [
        db.prepare("UPDATE mobilization_batches SET status='RETURNING',updated_at=?,version=version+1 WHERE batch_id=? AND status='IN_PROGRESS' AND version=2")
          .bind(t + 5, batch),
        db.prepare("INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) SELECT ?,batch_id,'RETURN_STARTED',?,?,3,NULL,NULL FROM mobilization_batches WHERE batch_id=? AND status='RETURNING' AND changes()=1")
          .bind("cycle-batch-return-" + n, supervisor, t + 5, batch),
        db.prepare("UPDATE mobilization_ticket_memberships SET ended_by=?,ended_at=?,end_type='BATCH_CLOSED',end_reason_code='BATCH_CLOSED',version=version+1 WHERE batch_id=? AND ticket_id=? AND ended_at IS NULL AND changes()=1")
          .bind(supervisor, t + 6, batch, ticket),
        db.prepare("UPDATE mobilization_batches SET status='CLOSED',closed_at=?,updated_at=?,version=version+1 WHERE batch_id=? AND status='RETURNING' AND version=3 AND changes()=1")
          .bind(t + 6, t + 6, batch),
        db.prepare("INSERT INTO mobilization_events (mobilization_event_id, batch_id, event_type, actor_user_id, occurred_at, batch_version, reason_code, metadata_json) SELECT ?,batch_id,'CLOSED',?,?,4,NULL,NULL FROM mobilization_batches WHERE batch_id=? AND status='CLOSED' AND changes()=1")
          .bind("cycle-batch-close-" + n, supervisor, t + 6, batch),
        receipt(supervisor, supervisorDevice, "cycle-batch-close-" + n, "CLOSE_BATCH", ticket, t + 6)
      ], [1, 1, 1, 1, 1, 1]);

      await execute("VERIFY_AND_CLOSE_TICKET", [
        db.prepare("UPDATE tickets SET status='CLOSED',closed_at=?,updated_at=?,version=version+1 WHERE ticket_id=? AND status='AWAITING_VERIFICATION' AND EXISTS (SELECT 1 FROM users u JOIN user_location_scopes s ON s.user_id=u.user_id WHERE u.user_id=? AND u.role='SUPERVISOR' AND u.status='ACTIVE' AND s.work_location_id=tickets.work_location_id AND s.status='ACTIVE' AND s.valid_from<=? AND (s.valid_until IS NULL OR s.valid_until>?))")
          .bind(t + 7, t + 7, ticket, supervisor, now, now),
        db.prepare("UPDATE ticket_claims SET state='RELEASED',ended_at=?,end_reason_code='TICKET_CLOSED',version=version+1 WHERE ticket_id=? AND state='ACTIVE' AND changes()=1")
          .bind(t + 7, ticket),
        db.prepare("INSERT INTO ticket_events (ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json) SELECT ?,ticket_id,'VERIFIED_CLOSED',?,?, 'AWAITING_VERIFICATION','CLOSED',version,?,NULL,NULL FROM tickets WHERE ticket_id=? AND status='CLOSED' AND changes()=1")
          .bind("cycle-event-verify-" + n, supervisor, t + 7, "cycle-verify-" + n, ticket),
        receipt(supervisor, supervisorDevice, "cycle-verify-" + n, "VERIFY_TICKET", ticket, t + 7)
      ], [1, 1, 1, 1]);

      return { ticket, batch };
    };

    const cycles = await Promise.all(actors.map((actor, i) => runActorCycle(actor, i)));
    const ticketStates = await db.prepare(
      "SELECT status, COUNT(*) AS n FROM tickets WHERE ticket_id LIKE 'cycle-ticket-%' GROUP BY status"
    ).all();
    const claimStates = await db.prepare(
      "SELECT state, COUNT(*) AS n FROM ticket_claims WHERE ticket_id LIKE 'cycle-ticket-%' GROUP BY state"
    ).all();
    const batchStates = await db.prepare(
      "SELECT status, COUNT(*) AS n FROM mobilization_batches WHERE batch_id LIKE 'cycle-batch-%' GROUP BY status"
    ).all();
    const activeExecutions = await db.prepare(
      "SELECT COUNT(*) AS n FROM ticket_executions WHERE ticket_id LIKE 'cycle-ticket-%' AND ended_at IS NULL"
    ).first();
    const activeMemberships = await db.prepare(
      "SELECT COUNT(*) AS n FROM mobilization_ticket_memberships WHERE ticket_id LIKE 'cycle-ticket-%' AND ended_at IS NULL"
    ).first();
    const receipts = await db.prepare(
      "SELECT COUNT(*) AS n FROM command_receipts WHERE command_id LIKE 'cycle-%'"
    ).first();

    expect(cycles).toHaveLength(10);
    expect(ticketStates.results).toEqual([{ status: "CLOSED", n: 10 }]);
    expect(claimStates.results).toEqual([{ state: "RELEASED", n: 10 }]);
    expect(batchStates.results).toEqual([{ status: "CLOSED", n: 10 }]);
    expect(Number(activeExecutions.n)).toBe(0);
    expect(Number(activeMemberships.n)).toBe(0);
    expect(Number(receipts.n)).toBe(70);

    const total = metrics.reduce((acc, item) => ({
      rowsRead: acc.rowsRead + item.rowsRead,
      rowsWritten: acc.rowsWritten + item.rowsWritten
    }), { rowsRead: 0, rowsWritten: 0 });
    console.log(JSON.stringify({
      simulation: "local Workers D1-compatible runtime; 10 parallel synthetic Ticket lifecycles; not hosted D1 or production Worker handlers",
      concurrentActors: 10,
      independentTickets: 10,
      businessCommands: 70,
      statements: metrics.reduce((sum, item) => sum + item.statements, 0),
      rowsRead: total.rowsRead,
      rowsWritten: total.rowsWritten,
      perTicketAverage: {
        rowsRead: total.rowsRead / 10,
        rowsWritten: total.rowsWritten / 10
      },
      finalState: {
        tickets: ticketStates.results,
        claims: claimStates.results,
        batches: batchStates.results,
        activeExecutions: Number(activeExecutions.n),
        activeMemberships: Number(activeMemberships.n),
        receipts: Number(receipts.n)
      },
      limitations: [
        "synthetic SQL command paths, not Worker handlers",
        "no actual authorization middleware, command receipt replay logic, photos/R2, or browser sync in this replay",
        "single Customer and Work Location, one PIC/Supervisor, ten independent Technician/Ticket pairs",
        "local D1-compatible runtime only; not hosted Cloudflare D1"
      ]
    }));
  });

  it("rejects self-claims when role, user status, Team membership, or Work Location scope is invalid", async () => {
    const now = 5000000;
    await run(
      "INSERT INTO teams (team_id, team_code, team_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)",
      ["team2", "TEAM-2", "Other Team", "ACTIVE", now, now]
    );

    const cases = [
      { id: "auth-expired-scope", role: "TECHNICIAN", userStatus: "ACTIVE", team: "team1", teamUntil: null, scope: true, scopeFrom: now - 10, scopeUntil: now },
      { id: "auth-expired-team", role: "TECHNICIAN", userStatus: "ACTIVE", team: "team1", teamUntil: now, scope: true, scopeFrom: now - 10, scopeUntil: null },
      { id: "auth-inactive-user", role: "TECHNICIAN", userStatus: "INACTIVE", team: "team1", teamUntil: null, scope: true, scopeFrom: now - 10, scopeUntil: null },
      { id: "auth-wrong-role", role: "SUPERVISOR", userStatus: "ACTIVE", team: "team1", teamUntil: null, scope: true, scopeFrom: now - 10, scopeUntil: null },
      { id: "auth-wrong-team", role: "TECHNICIAN", userStatus: "ACTIVE", team: "team2", teamUntil: null, scope: true, scopeFrom: now - 10, scopeUntil: null },
      { id: "auth-missing-scope", role: "TECHNICIAN", userStatus: "ACTIVE", team: "team1", teamUntil: null, scope: false },
      { id: "auth-future-scope", role: "TECHNICIAN", userStatus: "ACTIVE", team: "team1", teamUntil: null, scope: true, scopeFrom: now + 10, scopeUntil: null },
      { id: "auth-valid", role: "TECHNICIAN", userStatus: "ACTIVE", team: "team1", teamUntil: null, scope: true, scopeFrom: now - 10, scopeUntil: null }
    ];

    const userRows = cases.map(item => db.prepare(
      "INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)"
    ).bind(item.id, "auth-subject-" + item.id, item.id, item.id, item.role, item.userStatus, now, now));
    await db.batch(userRows);

    const teamRows = cases.map(item => db.prepare(
      "INSERT INTO team_memberships (membership_id, team_id, user_id, valid_from, valid_until, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)"
    ).bind("tm-" + item.id, item.team, item.id, now - 10, item.teamUntil, "ACTIVE", "u1", now, now));
    const scopeRows = cases.filter(item => item.scope).map(item => db.prepare(
      "INSERT INTO user_location_scopes (scope_id, user_id, work_location_id, valid_from, valid_until, status, granted_by, reason_code, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
    ).bind("scope-" + item.id, item.id, "loc01", item.scopeFrom, item.scopeUntil, "ACTIVE", "u1", "AUTH_MATRIX_TEST", now, now));
    await db.batch([...teamRows, ...scopeRows]);

    const ticketRows = cases.map((item, i) => db.prepare(
      "INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
    ).bind("auth-ticket-" + i, null, "c1", "loc01", "type1", "NORMAL", "QUEUED", "Authorization matrix " + item.id, "u1", now, now, null, 1, null, null, null, null));
    await db.batch(ticketRows);

    const claimSql = `
      INSERT INTO ticket_claims
        (claim_id, ticket_id, claim_mode, requested_by, assigned_to, assigned_by, state, created_at, ended_at, end_reason_code, version)
      SELECT ?, t.ticket_id, 'SELF_CLAIM', ?, ?, NULL, 'ACTIVE', ?, NULL, NULL, 1
      FROM tickets t
      WHERE t.ticket_id=? AND t.status IN ('QUEUED','PENDING','REVISION')
        AND EXISTS (SELECT 1 FROM users u WHERE u.user_id=? AND u.role='TECHNICIAN' AND u.status='ACTIVE')
        AND EXISTS (SELECT 1 FROM user_location_scopes s
          WHERE s.user_id=? AND s.work_location_id=t.work_location_id AND s.status='ACTIVE'
            AND s.valid_from<=? AND (s.valid_until IS NULL OR s.valid_until>?))
        AND EXISTS (SELECT 1 FROM team_memberships tm
          WHERE tm.user_id=? AND tm.team_id='team1' AND tm.status='ACTIVE'
            AND tm.valid_from<=? AND (tm.valid_until IS NULL OR tm.valid_until>?))
    `;
    const results = await Promise.all(cases.map((item, i) => db.prepare(claimSql).bind(
      "auth-claim-" + i, item.id, item.id, now + 1, "auth-ticket-" + i,
      item.id, item.id, now + 1, now + 1, item.id, now + 1, now + 1
    ).run()));

    const outcomes = results.map(result => Number(result.meta?.changes ?? 0));
    expect(outcomes).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);

    const claims = await db.prepare(
      "SELECT ticket_id, COUNT(*) AS n FROM ticket_claims WHERE ticket_id LIKE 'auth-ticket-%' GROUP BY ticket_id"
    ).all();
    expect(claims.results).toEqual([{ ticket_id: "auth-ticket-7", n: 1 }]);
    const activeClaims = await db.prepare(
      "SELECT COUNT(*) AS n FROM ticket_claims WHERE ticket_id LIKE 'auth-ticket-%' AND state='ACTIVE'"
    ).first();
    expect(Number(activeClaims.n)).toBe(1);

    console.log(JSON.stringify({
      simulation: "local Workers D1-compatible authorization predicate test; not production middleware",
      cases: cases.map((item, i) => ({ actor: item.id, expected: i === 7 ? "ALLOW" : "DENY", actual: outcomes[i] === 1 ? "ALLOW" : "DENY" })),
      successfulClaims: Number(activeClaims.n),
      deniedClaims: outcomes.filter(value => value === 0).length,
      limitation: "tests SQL role/status/effective-date/team/location predicates only; not session authentication, supervisor dispatch, competency, or full Worker handlers"
    }));
  });

  it("enforces verified competency requirements and benchmarks a candidate user-skill index", async () => {
    const now = 6000000;
    const actors = [
      "skill-missing", "skill-pending", "skill-expired", "skill-low",
      "skill-rejected", "skill-valid", "skill-expired-policy", "skill-optional",
      "skill-inactive-policy"
    ];

    await db.batch([
      db.prepare("INSERT INTO ticket_types (ticket_type_id, type_code, type_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)")
        .bind("type2", "TYPE-2", "Expired Requirement Type", "ACTIVE", now, now),
      db.prepare("INSERT INTO ticket_types (ticket_type_id, type_code, type_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)")
        .bind("type3", "TYPE-3", "Optional Requirement Type", "ACTIVE", now, now),
      db.prepare("INSERT INTO ticket_types (ticket_type_id, type_code, type_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)")
        .bind("type4", "TYPE-4", "Inactive Skill Requirement Type", "ACTIVE", now, now),
      ...[
        ["skill-gps", "GPS Installation", "ACTIVE"],
        ["skill-electrical", "Electrical Safety", "ACTIVE"],
        ["skill-expired-policy", "Expired Policy Skill", "ACTIVE"],
        ["skill-optional", "Optional Skill", "ACTIVE"],
        ["skill-inactive", "Retired Skill", "INACTIVE"]
      ].map(([id, name, status]) => db.prepare(
        "INSERT INTO skills (skill_id, skill_code, skill_name, status, created_at, updated_at) VALUES (?,?,?,?,?,?)"
      ).bind(id, id.toUpperCase(), name, status, now, now))
    ]);

    await db.batch([
      db.prepare("INSERT INTO ticket_skill_requirements (requirement_id, ticket_type_id, skill_id, minimum_level, required_flag, valid_from, valid_until, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind("req-gps", "type1", "skill-gps", 2, 1, now - 10, null, "u1", now),
      db.prepare("INSERT INTO ticket_skill_requirements (requirement_id, ticket_type_id, skill_id, minimum_level, required_flag, valid_from, valid_until, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind("req-electrical", "type1", "skill-electrical", 1, 1, now - 10, null, "u1", now),
      db.prepare("INSERT INTO ticket_skill_requirements (requirement_id, ticket_type_id, skill_id, minimum_level, required_flag, valid_from, valid_until, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind("req-expired-policy", "type2", "skill-expired-policy", 1, 1, now - 10, now, "u1", now),
      db.prepare("INSERT INTO ticket_skill_requirements (requirement_id, ticket_type_id, skill_id, minimum_level, required_flag, valid_from, valid_until, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind("req-optional", "type3", "skill-optional", 1, 0, now - 10, null, "u1", now),
      db.prepare("INSERT INTO ticket_skill_requirements (requirement_id, ticket_type_id, skill_id, minimum_level, required_flag, valid_from, valid_until, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind("req-inactive-skill", "type4", "skill-inactive", 1, 1, now - 10, null, "u1", now)
    ]);

    const users = actors.map((id, i) => db.prepare(
      "INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)"
    ).bind(id, "auth-" + id, "SKILL-" + i, id, "TECHNICIAN", "ACTIVE", now, now));
    const memberships = actors.map((id, i) => db.prepare(
      "INSERT INTO team_memberships (membership_id, team_id, user_id, valid_from, valid_until, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)"
    ).bind("skill-team-" + i, "team1", id, now - 10, null, "ACTIVE", "u1", now, now));
    const scopes = actors.map((id, i) => db.prepare(
      "INSERT INTO user_location_scopes (scope_id, user_id, work_location_id, valid_from, valid_until, status, granted_by, reason_code, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
    ).bind("skill-scope-" + i, id, "loc01", now - 10, null, "ACTIVE", "u1", "SKILL_TEST", now, now));
    await db.batch([...users, ...memberships, ...scopes]);

    const skillRows = [
      ["us-pending-gps", "skill-pending", "skill-gps", 2, "PENDING", now - 10, null, null],
      ["us-pending-elec", "skill-pending", "skill-electrical", 1, "VERIFIED", now - 10, null, "u1"],
      ["us-expired-gps", "skill-expired", "skill-gps", 2, "VERIFIED", now - 10, now, "u1"],
      ["us-expired-elec", "skill-expired", "skill-electrical", 1, "VERIFIED", now - 10, null, "u1"],
      ["us-low-gps", "skill-low", "skill-gps", 1, "VERIFIED", now - 10, null, "u1"],
      ["us-low-elec", "skill-low", "skill-electrical", 1, "VERIFIED", now - 10, null, "u1"],
      ["us-rejected-gps", "skill-rejected", "skill-gps", 2, "REJECTED", now - 10, null, "u1"],
      ["us-rejected-elec", "skill-rejected", "skill-electrical", 1, "VERIFIED", now - 10, null, "u1"],
      ["us-valid-gps", "skill-valid", "skill-gps", 2, "VERIFIED", now - 10, null, "u1"],
      ["us-valid-elec", "skill-valid", "skill-electrical", 1, "VERIFIED", now - 10, null, "u1"],
      ["us-inactive-policy", "skill-inactive-policy", "skill-inactive", 1, "VERIFIED", now - 10, null, "u1"]
    ];
    await db.batch(skillRows.map(row => db.prepare(
      "INSERT INTO user_skills (user_skill_id, user_id, skill_id, level, verification_status, valid_from, valid_until, verified_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
    ).bind(...row, now, now)));

    const fillerUsers = Array.from({ length: 1000 }, (_, i) => {
      const id = "skill-filler-" + String(i).padStart(4, "0");
      return db.prepare(
        "INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)"
      ).bind(id, "auth-" + id, "FILL-" + i, "Filler " + i, "TECHNICIAN", "ACTIVE", now, now);
    });
    for (let start = 0; start < fillerUsers.length; start += 50) {
      await db.batch(fillerUsers.slice(start, start + 50));
    }
    const fillerSkills = Array.from({ length: 1000 }, (_, i) => {
      const id = "skill-filler-" + String(i).padStart(4, "0");
      return db.prepare(
        "INSERT INTO user_skills (user_skill_id, user_id, skill_id, level, verification_status, valid_from, valid_until, verified_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
      ).bind("us-filler-" + i, id, "skill-gps", 2, "VERIFIED", now - 10, null, "u1", now, now);
    });
    for (let start = 0; start < fillerSkills.length; start += 50) {
      await db.batch(fillerSkills.slice(start, start + 50));
    }

    // The DDL includes the candidate index; drop it to establish a true baseline.
    await run("DROP INDEX IF EXISTS ix_user_skills_claim_eligibility");
    const baselineProbe = await db.prepare(
      "INSERT INTO user_skills (user_skill_id, user_id, skill_id, level, verification_status, valid_from, valid_until, verified_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
    ).bind("us-probe-before", "skill-filler-0000", "skill-electrical", 1, "VERIFIED", now - 10, null, "u1", now, now).run();

    const ticketTypes = ["type1", "type1", "type1", "type1", "type1", "type1", "type2", "type3", "type4"];
    await db.batch(actors.map((actor, i) => db.prepare(
      "INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
    ).bind("skill-ticket-" + i, null, "c1", "loc01", ticketTypes[i], "NORMAL", "QUEUED", "Competency fixture " + actor, "u1", now, now, null, 1, null, null, null, null)));

    const claimSql = `
      INSERT INTO ticket_claims
        (claim_id, ticket_id, claim_mode, requested_by, assigned_to, assigned_by, state, created_at, ended_at, end_reason_code, version)
      SELECT ?, t.ticket_id, 'SELF_CLAIM', ?, ?, NULL, 'ACTIVE', ?, NULL, NULL, 1
      FROM tickets t
      WHERE t.ticket_id=? AND t.status IN ('QUEUED','PENDING','REVISION')
        AND EXISTS (SELECT 1 FROM users u WHERE u.user_id=? AND u.role='TECHNICIAN' AND u.status='ACTIVE')
        AND EXISTS (SELECT 1 FROM user_location_scopes s
          WHERE s.user_id=? AND s.work_location_id=t.work_location_id AND s.status='ACTIVE'
            AND s.valid_from<=? AND (s.valid_until IS NULL OR s.valid_until>?))
        AND EXISTS (SELECT 1 FROM team_memberships tm
          WHERE tm.user_id=? AND tm.team_id='team1' AND tm.status='ACTIVE'
            AND tm.valid_from<=? AND (tm.valid_until IS NULL OR tm.valid_until>?))
        AND NOT EXISTS (
          SELECT 1 FROM ticket_skill_requirements r
          WHERE r.ticket_type_id=t.ticket_type_id AND r.required_flag=1
            AND r.valid_from<=? AND (r.valid_until IS NULL OR r.valid_until>?)
            AND NOT EXISTS (
              SELECT 1 FROM user_skills us
              JOIN skills sk ON sk.skill_id=us.skill_id AND sk.status='ACTIVE'
              WHERE us.user_id=? AND us.skill_id=r.skill_id AND us.level>=r.minimum_level
                AND us.verification_status='VERIFIED'
                AND us.valid_from<=? AND (us.valid_until IS NULL OR us.valid_until>?)
            )
        )
    `;

    const runClaims = async () => Promise.all(actors.map((actor, i) => db.prepare(claimSql).bind(
      "skill-claim-" + i, actor, actor, now + 1, "skill-ticket-" + i,
      actor, actor, now + 1, now + 1, actor, now + 1, now + 1,
      now + 1, now + 1, actor, now + 1, now + 1
    ).run()));

    const beforePlan = await db.prepare(
      "EXPLAIN QUERY PLAN SELECT 1 FROM user_skills us WHERE us.user_id=? AND us.skill_id=? AND us.verification_status='VERIFIED' AND us.valid_from<=? AND (us.valid_until IS NULL OR us.valid_until>?)"
    ).bind("skill-valid", "skill-gps", now + 1, now + 1).all();
    const beforeResults = await runClaims();
    const beforeRowsRead = beforeResults.reduce((sum, result) => sum + Number(result.meta?.rows_read ?? 0), 0);
    expect(beforeResults.map(result => Number(result.meta?.changes ?? 0))).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 0]);

    await run("DELETE FROM ticket_claims WHERE ticket_id LIKE 'skill-ticket-%'");
    await run("CREATE INDEX ix_user_skills_claim_eligibility ON user_skills(user_id, skill_id, verification_status)");
    const afterProbe = await db.prepare(
      "INSERT INTO user_skills (user_skill_id, user_id, skill_id, level, verification_status, valid_from, valid_until, verified_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
    ).bind("us-probe-after", "skill-filler-0001", "skill-electrical", 1, "VERIFIED", now - 10, null, "u1", now, now).run();
    const afterPlan = await db.prepare(
      "EXPLAIN QUERY PLAN SELECT 1 FROM user_skills us WHERE us.user_id=? AND us.skill_id=? AND us.verification_status='VERIFIED' AND us.valid_from<=? AND (us.valid_until IS NULL OR us.valid_until>?)"
    ).bind("skill-valid", "skill-gps", now + 1, now + 1).all();
    const afterResults = await runClaims();
    const afterRowsRead = afterResults.reduce((sum, result) => sum + Number(result.meta?.rows_read ?? 0), 0);
    expect(afterResults.map(result => Number(result.meta?.changes ?? 0))).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 0]);

    expect(afterRowsRead).toBeLessThan(beforeRowsRead);
    const measuredReadReductionPercent = beforeRowsRead > 0
      ? Number(((beforeRowsRead - afterRowsRead) / beforeRowsRead * 100).toFixed(2))
      : 0;
    expect(measuredReadReductionPercent).toBeGreaterThan(90);
    expect(Number(afterProbe.meta?.rows_written ?? 0)).toBeGreaterThan(Number(baselineProbe.meta?.rows_written ?? 0));
    expect(afterPlan.results.some(row => String(row.detail).includes("ix_user_skills_claim_eligibility"))).toBe(true);

    const denied = await db.prepare(
      "SELECT COUNT(*) AS n FROM ticket_claims WHERE ticket_id LIKE 'skill-ticket-%' AND state='ACTIVE' AND ticket_id NOT IN ('skill-ticket-5','skill-ticket-6','skill-ticket-7')"
    ).first();
    expect(Number(denied.n)).toBe(0);

    console.log(JSON.stringify({
      simulation: "local Workers D1-compatible competency claim predicate; synthetic data only; not hosted D1",
      cases: actors.map((actor, i) => ({
        actor,
        expected: i >= 5 && i <= 7 ? "ALLOW" : "DENY",
        actual: Number(afterResults[i].meta?.changes ?? 0) === 1 ? "ALLOW" : "DENY"
      })),
      fillerUserSkills: 1000,
      beforeIndex: {
        rowsRead: beforeRowsRead,
        probeInsertRowsWritten: Number(baselineProbe.meta?.rows_written ?? 0),
        plan: beforePlan.results.map(row => row.detail)
      },
      candidateIndex: {
        rowsRead: afterRowsRead,
        probeInsertRowsWritten: Number(afterProbe.meta?.rows_written ?? 0),
        plan: afterPlan.results.map(row => row.detail)
      },
      rowsReadReductionPercent: measuredReadReductionPercent,
      decision: "The measured candidate is retained in draft DDL: >90% Rows Read reduction in this synthetic lookup and one additional row write per user_skills insert. Only VERIFIED, unexpired credentials attached to an ACTIVE skill master satisfy an active required competency. Reassess against the complete production workload before deployment."
    }));
  });

  it("simulates concurrent claims across 10 actors and preserves per-Ticket independence", async () => {
    const now = 3000000;
    const actors = Array.from({ length: 10 }, (_, i) => "race-u" + String(i + 1).padStart(2, "0"));
    await db.batch(actors.map((id, i) => db.prepare(
      "INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)"
    ).bind(id, "auth-" + id, "RACE-" + i, "Race Actor " + (i + 1), "TECHNICIAN", "ACTIVE", now, now)));

    const membershipRows = [];
    const scopeRows = [];
    for (let i = 0; i < actors.length; i++) {
      membershipRows.push(db.prepare(
        "INSERT INTO team_memberships (membership_id, team_id, user_id, valid_from, valid_until, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)"
      ).bind("race-tm-" + i, "team1", actors[i], now, null, "ACTIVE", "u1", now, now));
      scopeRows.push(db.prepare(
        "INSERT INTO user_location_scopes (scope_id, user_id, work_location_id, valid_from, valid_until, status, granted_by, reason_code, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)"
      ).bind("race-scope-" + i, actors[i], "loc01", now, null, "ACTIVE", "u1", "RACE_TEST", now, now));
    }
    await db.batch([...membershipRows, ...scopeRows]);

    const ticketRows = [];
    for (let i = 1; i <= 10; i++) {
      const id = "race-ticket-" + String(i).padStart(2, "0");
      ticketRows.push(db.prepare(
        "INSERT INTO tickets (ticket_id, ticket_ref, customer_id, work_location_id, ticket_type_id, priority, status, summary, created_by, created_at, updated_at, due_at, version, pending_reason_code, revision_reason_code, closed_at, cancelled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
      ).bind(id, null, "c1", "loc01", "type1", "NORMAL", "QUEUED", "Concurrent claim fixture " + i, "u1", now, now, null, 1, null, null, null, null));
    }
    await db.batch(ticketRows);

    const claimSql = `
      INSERT INTO ticket_claims
        (claim_id, ticket_id, claim_mode, requested_by, assigned_to, assigned_by, state, created_at, ended_at, end_reason_code, version)
      SELECT ?, t.ticket_id, 'SELF_CLAIM', ?, ?, NULL, 'ACTIVE', ?, NULL, NULL, 1
      FROM tickets t
      WHERE t.ticket_id = ? AND t.status IN ('QUEUED','PENDING','REVISION')
        AND EXISTS (SELECT 1 FROM users u WHERE u.user_id = ? AND u.role = 'TECHNICIAN' AND u.status = 'ACTIVE')
        AND EXISTS (SELECT 1 FROM user_location_scopes s
          WHERE s.user_id = ? AND s.work_location_id = t.work_location_id
            AND s.status = 'ACTIVE' AND s.valid_from <= ?
            AND (s.valid_until IS NULL OR s.valid_until > ?))
        AND EXISTS (SELECT 1 FROM team_memberships tm
          WHERE tm.user_id = ? AND tm.team_id = 'team1'
            AND tm.status = 'ACTIVE' AND tm.valid_from <= ?
            AND (tm.valid_until IS NULL OR tm.valid_until > ?))
    `;
    const attempt = (actor, ticket, suffix) => db.prepare(claimSql).bind(
      "race-claim-" + suffix, actor, actor, now + 1, ticket,
      actor, actor, now + 1, now + 1, actor, now + 1, now + 1
    ).run();

    // D1 may surface the losing unique-index race as a rejected statement,
    // rather than a successful statement with changes=0. Treat only this
    // exact unique-key conflict as the expected business conflict.
    const settleClaims = async (promises) => Promise.all(promises.map(async (promise) => {
      try {
        const result = await promise;
        return { outcome: Number(result.meta?.changes ?? 0) === 1 ? "won" : "no_change" };
      } catch (error) {
        if (/UNIQUE constraint failed: ticket_claims\.ticket_id/i.test(String(error))) {
          return { outcome: "conflict" };
        }
        throw error;
      }
    }));

    const contested = await settleClaims(
      actors.map((actor, i) => attempt(actor, "race-ticket-01", "contested-" + i))
    );
    const winners = contested.filter(result => result.outcome === "won");
    const conflicts = contested.filter(result => result.outcome === "conflict" || result.outcome === "no_change");
    expect(winners).toHaveLength(1);
    expect(conflicts).toHaveLength(9);

    const independent = await settleClaims(
      actors.slice(0, 9).map((actor, i) =>
        attempt(actor, "race-ticket-" + String(i + 2).padStart(2, "0"), "independent-" + i)
      )
    );
    expect(independent.every(result => result.outcome === "won")).toBe(true);

    const active = await db.prepare(
      "SELECT ticket_id, COUNT(*) AS n FROM ticket_claims WHERE ticket_id LIKE 'race-ticket-%' AND state='ACTIVE' GROUP BY ticket_id ORDER BY ticket_id"
    ).all();
    expect(active.results).toHaveLength(10);
    expect(active.results.every(row => Number(row.n) === 1)).toBe(true);
    const totals = await db.prepare(
      "SELECT COUNT(*) AS n FROM ticket_claims WHERE ticket_id LIKE 'race-ticket-%' AND state='ACTIVE'"
    ).first();
    expect(Number(totals.n)).toBe(10);

    console.log(JSON.stringify({
      simulation: "local Workers D1-compatible runtime; not hosted D1",
      actors: 10,
      contestedTicket: { attempts: contested.length, winners: winners.length, conflicts: conflicts.length },
      independentTickets: { tickets: 9, successfulClaims: independent.filter(result => result.outcome === "won").length },
      activeClaimsAcross10Tickets: Number(totals.n),
      limitation: "SQL-level concurrency invariant only; production Worker authorization, command receipts, and full transaction orchestration are not exercised."
    }));
  });

});
