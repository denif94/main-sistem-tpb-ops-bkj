#!/usr/bin/env node
/**
 * Task 06 migration validation (local only):
 * Scenario A: fresh database applies all migrations and verifies schema.
 * Scenario B: supported previous schema (0001-0004) is seeded with synthetic data,
 * upgraded with 0005, and data/schema/constraints are verified.
 */
import { pathToFileURL } from "node:url";
import { NodeD1, ALL_MIGRATIONS, applyMigrationFiles } from "./lib/local-runtime.mjs";

const EXPECTED_TABLES = [
  "api_rate_limits",
  "attachments",
  "audit_events",
  "command_receipts",
  "customer_pic_history",
  "customers",
  "login_rate_limits",
  "mobilization_batches",
  "mobilization_events",
  "mobilization_ticket_memberships",
  "reference_sequences",
  "scheduler_runs",
  "ticket_claims",
  "ticket_events",
  "ticket_executions",
  "ticket_submissions",
  "ticket_work_stages",
  "tickets",
  "user_activation_codes",
  "user_credentials",
  "user_location_scopes",
  "user_sessions",
  "users",
  "work_locations"
];

const EXPECTED_INDEXES = [
  "idx_attachments_client_id",
  "idx_attachments_execution",
  "idx_attachments_state",
  "idx_attachments_ticket",
  "idx_attachments_ticket_sha",
  "idx_attachments_unique_content",
  "idx_audit_events_entity",
  "idx_batch_memberships_batch",
  "idx_batch_memberships_one_active_pair",
  "idx_batch_memberships_one_active_ticket",
  "idx_batch_memberships_ticket",
  "idx_batches_customer_updated",
  "idx_batches_location_updated",
  "idx_batches_status_updated",
  "idx_command_receipts_entity",
  "idx_customer_pic_history_customer",
  "idx_customers_status_name",
  "idx_mobilization_events_batch",
  "idx_ticket_claims_one_active",
  "idx_ticket_claims_ticket",
  "idx_ticket_events_ticket",
  "idx_ticket_executions_one_active",
  "idx_ticket_executions_ticket",
  "idx_ticket_submissions_ticket",
  "idx_ticket_work_stages_ticket",
  "idx_tickets_customer_status",
  "idx_tickets_queue",
  "idx_tickets_status_updated",
  "idx_tickets_verifier_status",
  "idx_user_activation_codes_user",
  "idx_user_location_scopes_one_active",
  "idx_user_location_scopes_user",
  "idx_user_sessions_token",
  "idx_user_sessions_user",
  "idx_users_role_status",
  "idx_work_locations_customer_status"
];

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

async function schemaSnapshot(db) {
  const tables = (await db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all()).results.map((r) => r.name);
  const indexes = (await db.prepare(`SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all()).results.map((r) => r.name);
  const triggers = (await db.prepare(`SELECT name FROM sqlite_master WHERE type='trigger' ORDER BY name`).all()).results.map((r) => r.name);
  return { tables, indexes, triggers };
}

async function verifyCommon(db, label) {
  const snapshot = await schemaSnapshot(db);
  for (const table of EXPECTED_TABLES) assert(snapshot.tables.includes(table), `${label}: missing table ${table}`);
  for (const index of EXPECTED_INDEXES) assert(snapshot.indexes.includes(index), `${label}: missing index ${index}`);
  assert(snapshot.triggers.length > 0, `${label}: expected triggers to exist`);
  const fk = (await db.prepare("PRAGMA foreign_key_check").all()).results;
  assert(fk.length === 0, `${label}: foreign_key_check returned ${fk.length} violations`);
  const integrity = (await db.prepare("PRAGMA integrity_check").all()).results;
  assert(integrity.length === 1 && Object.values(integrity[0])[0] === "ok", `${label}: integrity_check failed`);
  return snapshot;
}

async function seedPriorSchema(db) {
  const now = 1766000000000;
  await db.prepare(
    `INSERT INTO customers (customer_id, customer_code, customer_name, pic1_name, pic1_phone, status, version, created_at, updated_at)
     VALUES ('cust-upgrade-1', 'CUP-0001', 'PT Synthetic Upgrade', 'Synthetic PIC', '+62 812 0000 0000', 'ACTIVE', 1, ?, ?)`
  ).bind(now, now).run();
  await db.prepare(
    `INSERT INTO customer_pic_history (pic_history_id, customer_id, version, pic1_name, pic1_phone, changed_by, change_reason, occurred_at)
     VALUES ('pic-upgrade-1', 'cust-upgrade-1', 1, 'Synthetic PIC', '+62 812 0000 0000', 'script', 'UPGRADE_TEST', ?)`
  ).bind(now).run();
  await db.prepare(
    `INSERT INTO work_locations (work_location_id, customer_id, location_code, location_name, status, version, created_at, updated_at)
     VALUES ('loc-upgrade-1', 'cust-upgrade-1', 'LUP-0001', 'Synthetic Upgrade Site', 'ACTIVE', 1, ?, ?)`
  ).bind(now, now).run();
  await db.prepare(
    `INSERT INTO users (user_id, username, auth_subject, display_name, role, status, version, created_at, updated_at)
     VALUES ('usr-upgrade-1', 'synthetic.upgrade', 'local:usr-upgrade-1', 'Synthetic Upgrade User', 'TECHNICIAN', 'ACTIVE', 1, ?, ?)`
  ).bind(now, now).run();
  await db.prepare(
    `INSERT INTO user_location_scopes (scope_id, user_id, work_location_id, valid_from, status, granted_by, reason_code, version, created_at, updated_at)
     VALUES ('scope-upgrade-1', 'usr-upgrade-1', 'loc-upgrade-1', ?, 'ACTIVE', 'usr-upgrade-1', 'UPGRADE_TEST', 1, ?, ?)`
  ).bind(now, now, now).run();
  await db.prepare(
    `INSERT INTO tickets (
       ticket_id, ticket_ref, ticket_kind, ticket_type, customer_id, work_location_id, vehicle_id,
       priority, summary, status, created_by, verifier_user_id, version, created_at, updated_at
     ) VALUES (
       'tkt-upgrade-1', 'TPB-TKT-2026-900001', 'OPERATIONAL', 'INSTALLATION', 'cust-upgrade-1', 'loc-upgrade-1',
       'SYN-UPGRADE-1', 'NORMAL', 'Synthetic upgrade ticket', 'QUEUED', 'script-creator', 'script-verifier', 1, ?, ?
     )`
  ).bind(now, now).run();
  await db.prepare(
    `INSERT INTO tickets (
       ticket_id, ticket_ref, ticket_kind, ticket_type, customer_id, vehicle_id,
       priority, summary, status, created_by, verifier_user_id, report_title, report_category, period_start, period_end,
       version, created_at, updated_at
     ) VALUES (
       'tkt-upgrade-report-1', 'TPB-TKT-2026-900002', 'REPORT', 'REPORT', 'cust-upgrade-1', NULL,
       'NORMAL', 'Synthetic upgrade report ticket', 'QUEUED', 'script-creator', 'script-verifier',
       'Synthetic Report', 'DAILY', '2026-12-24', '2026-12-24', 1, ?, ?
     )`
  ).bind(now, now).run();
}

async function main() {
  const started = Date.now();

  // Scenario A: fresh installation
  const freshDb = new NodeD1(":memory:");
  const freshStatements = await applyMigrationFiles(freshDb, ALL_MIGRATIONS);
  const freshSchema = await verifyCommon(freshDb, "fresh");
  const freshInsert = await freshDb.prepare(
    `INSERT INTO customers (customer_id, customer_code, customer_name, pic1_name, pic1_phone, status, version, created_at, updated_at)
     VALUES ('cust-fresh-1', 'CFR-0001', 'PT Synthetic Fresh', 'Synthetic PIC', '+62 812 0000 0000', 'ACTIVE', 1, 1, 1)`
  ).run();
  assert(freshInsert.success === true, "fresh: customer insert failed");
  const duplicateCode = await freshDb
    .prepare(
      `INSERT INTO customers (customer_id, customer_code, customer_name, pic1_name, pic1_phone, status, version, created_at, updated_at)
       VALUES ('cust-fresh-2', 'CFR-0001', 'PT Synthetic Duplicate', 'Synthetic PIC', '+62 812 0000 0000', 'ACTIVE', 1, 1, 1)`
    )
    .run()
    .then(() => null)
    .catch((err) => err);
  assert(duplicateCode instanceof Error, "fresh: duplicate customer_code must be rejected");
  const freshReport = await freshDb
    .prepare(
      `INSERT INTO tickets (ticket_id, ticket_ref, ticket_kind, ticket_type, customer_id, vehicle_id, priority, summary, status, created_by, verifier_user_id, report_title, report_category, period_start, period_end, version, created_at, updated_at)
       VALUES ('tkt-fresh-report', 'TPB-TKT-2026-900010', 'REPORT', 'REPORT', 'cust-fresh-1', 'SYN-SHOULD-FAIL', 'NORMAL', 'bad report', 'QUEUED', 'a', 'b', 'R', 'DAILY', '2026-12-24', '2026-12-24', 1, 1, 1)`
    )
    .run()
    .then(() => null)
    .catch((err) => err);
  assert(freshReport instanceof Error, "fresh: REPORT ticket with vehicle_id must be rejected by CHECK constraint");
  freshDb.close();

  // Scenario B: supported previous schema upgrade 0004 -> 0005
  const upgradeDb = new NodeD1(":memory:");
  await applyMigrationFiles(upgradeDb, ALL_MIGRATIONS.slice(0, 4));
  await seedPriorSchema(upgradeDb);
  const beforeCounts = {};
  for (const table of ["customers", "customer_pic_history", "work_locations", "users", "user_location_scopes", "tickets"]) {
    beforeCounts[table] = Number((await upgradeDb.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n);
  }
  const upgradeStatements = await applyMigrationFiles(upgradeDb, ALL_MIGRATIONS.slice(4));
  const upgradeSchema = await verifyCommon(upgradeDb, "upgrade");
  for (const [table, count] of Object.entries(beforeCounts)) {
    const after = Number((await upgradeDb.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n);
    assert(after === count, `upgrade: row count changed for ${table} (${count} -> ${after})`);
  }
  const customerCode = (await upgradeDb.prepare(`SELECT customer_code FROM customers WHERE customer_id='cust-upgrade-1'`).first()).customer_code;
  assert(customerCode === "CUP-0001", "upgrade: existing customer data was not preserved");
  const ticketRow = await upgradeDb.prepare(`SELECT ticket_ref, status FROM tickets WHERE ticket_id='tkt-upgrade-1'`).first();
  assert(ticketRow.ticket_ref === "TPB-TKT-2026-900001" && ticketRow.status === "QUEUED", "upgrade: existing ticket data was not preserved");
  const newTableCounts = {
    attachments: Number((await upgradeDb.prepare(`SELECT COUNT(*) AS n FROM attachments`).first()).n),
    ticket_work_stages: Number((await upgradeDb.prepare(`SELECT COUNT(*) AS n FROM ticket_work_stages`).first()).n)
  };
  assert(newTableCounts.attachments === 0 && newTableCounts.ticket_work_stages === 0, "upgrade: new tables must start empty");
  const rateLimitCount = Number((await upgradeDb.prepare(`SELECT COUNT(*) AS n FROM api_rate_limits`).first()).n);
  assert(rateLimitCount === 0, "upgrade: api_rate_limits must start empty");
  const attachmentColumns = (await upgradeDb.prepare(`PRAGMA table_info(attachments)`).all()).results.map((c) => c.name);
  assert(attachmentColumns.includes("execution_id"), "upgrade: attachments.execution_id column missing");
  // Historical record immutability trigger still applies after upgrade.
  const deleteTicket = await upgradeDb
    .prepare(`DELETE FROM tickets WHERE ticket_id='tkt-upgrade-1'`)
    .run()
    .then(() => null)
    .catch((err) => err);
  assert(deleteTicket instanceof Error, "upgrade: historical ticket delete must be blocked");
  // New evidence constraints exist and reject invalid media size/state combinations.
  const badAttachment = await upgradeDb
    .prepare(
      `INSERT INTO attachments (
         attachment_id, ticket_id, workflow_stage, category, media_type, byte_size, sha256, object_key,
         upload_state, source, captured_at, created_by, created_at, updated_at
       ) VALUES ('att-bad-1', 'tkt-upgrade-1', 'PREPARE', 'PREPARATION_CONTEXT', 'image/jpeg', 0, 'bad', 'evidence/tkt-upgrade-1/prepare/att-bad-1', 'UPLOAD_AUTHORIZED', 'CAMERA', 1, 'script', 1, 1)`
    )
    .run()
    .then(() => null)
    .catch((err) => err);
  assert(badAttachment instanceof Error, "upgrade: invalid zero-byte attachment must be rejected");
  upgradeDb.close();

  const result = {
    status: "PASS",
    localOnly: true,
    scenarioA: {
      migrationFiles: ALL_MIGRATIONS,
      statementsExecuted: freshStatements,
      tables: freshSchema.tables.length,
      indexes: freshSchema.indexes.length,
      triggers: freshSchema.triggers.length,
      duplicateCodeRejected: true,
      reportWithVehicleRejected: true
    },
    scenarioB: {
      fromMigrations: ALL_MIGRATIONS.slice(0, 4),
      appliedMigrations: ALL_MIGRATIONS.slice(4),
      executionScopeColumnActive: true,
      rateLimitTableActive: true,
      statementsExecuted: upgradeStatements,
      preservedRows: beforeCounts,
      newTablesEmpty: newTableCounts,
      immutableHistoryTriggerActive: true,
      newEvidenceConstraintActive: true,
      totalTables: upgradeSchema.tables.length,
      totalIndexes: upgradeSchema.indexes.length,
      totalTriggers: upgradeSchema.triggers.length
    },
    durationMs: Date.now() - started
  };
  console.log(JSON.stringify(result, null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(JSON.stringify({ status: "FAIL", error: err.message, stack: err.stack }, null, 2));
    process.exitCode = 1;
  });
}
