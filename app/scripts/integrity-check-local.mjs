#!/usr/bin/env node
/**
 * Task 06 local integrity corruption test (local only, synthetic data only).
 * Injects structural corruption with foreign keys / selected guards disabled IN THIS
 * ISOLATED in-memory database, then verifies the read-only scanner classifies every case
 * and does not delete or rewrite records.
 */
import { NodeD1, NodeR2, ALL_MIGRATIONS, applyMigrationFiles, createLocalEnv } from "./lib/local-runtime.mjs";
import { runIntegrityCheck } from "../src/db/integrity-repository.js";

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

async function main() {
  const db = new NodeD1(":memory:");
  const bucket = new NodeR2();
  await applyMigrationFiles(db, ALL_MIGRATIONS);
  const env = createLocalEnv({ db, bucket });
  const now = Date.now();
  const raw = db.db;

  // Seed one clean base customer/location so normal relationships can exist.
  raw.exec("PRAGMA foreign_keys = OFF");
  raw.exec(`INSERT INTO customers (customer_id, customer_code, customer_name, pic1_name, pic1_phone, status, version, created_at, updated_at)
            VALUES ('cust-clean', 'CLN-1', 'PT Synthetic Clean', 'PIC', '+62 812 0000 0000', 'ACTIVE', 1, ${now}, ${now})`);
  raw.exec(`INSERT INTO work_locations (work_location_id, customer_id, location_code, location_name, status, version, created_at, updated_at)
            VALUES ('loc-clean', 'cust-clean', 'LCL-1', 'Synthetic Clean Site', 'ACTIVE', 1, ${now}, ${now})`);

  // Corrupt data injected deliberately.
  raw.exec(`INSERT INTO work_locations (work_location_id, customer_id, location_code, location_name, status, version, created_at, updated_at)
            VALUES ('loc-bad', 'cust-missing', 'BAD-1', 'Synthetic Orphan Location', 'ACTIVE', 1, ${now}, ${now})`);
  raw.exec(`INSERT INTO tickets (ticket_id, ticket_ref, ticket_kind, ticket_type, customer_id, work_location_id, vehicle_id, priority, summary, status, created_by, verifier_user_id, version, created_at, updated_at)
            VALUES ('tkt-missing-cust', 'TPB-TKT-2026-700001', 'OPERATIONAL', 'INSTALLATION', 'cust-missing', 'loc-bad', 'SYN-BAD-1', 'NORMAL', 'Synthetic corrupt ticket', 'QUEUED', 'a', 'b', 1, ${now}, ${now})`);
  raw.exec(`INSERT INTO tickets (ticket_id, ticket_ref, ticket_kind, ticket_type, customer_id, work_location_id, vehicle_id, priority, summary, status, created_by, verifier_user_id, version, created_at, updated_at)
            VALUES ('tkt-loc-mismatch', 'TPB-TKT-2026-700004', 'OPERATIONAL', 'INSTALLATION', 'cust-clean', 'loc-bad', 'SYN-BAD-4', 'NORMAL', 'Synthetic mismatched location ticket', 'QUEUED', 'a', 'b', 1, ${now}, ${now})`);
  raw.exec(`INSERT INTO tickets (ticket_id, ticket_ref, ticket_kind, ticket_type, customer_id, work_location_id, vehicle_id, priority, summary, status, created_by, verifier_user_id, version, created_at, updated_at)
            VALUES ('tkt-await', 'TPB-TKT-2026-700002', 'OPERATIONAL', 'INSTALLATION', 'cust-clean', 'loc-clean', 'SYN-BAD-2', 'NORMAL', 'Synthetic await ticket', 'AWAITING_VERIFICATION', 'a', 'b', 1, ${now}, ${now})`);
  raw.exec(`INSERT INTO tickets (ticket_id, ticket_ref, ticket_kind, ticket_type, customer_id, work_location_id, vehicle_id, priority, summary, status, created_by, verifier_user_id, version, created_at, updated_at)
            VALUES ('tkt-dup-claim', 'TPB-TKT-2026-700003', 'OPERATIONAL', 'INSTALLATION', 'cust-clean', 'loc-clean', 'SYN-BAD-3', 'NORMAL', 'Synthetic duplicate claim ticket', 'IN_PROGRESS', 'a', 'b', 1, ${now}, ${now})`);
  raw.exec("DROP INDEX idx_ticket_claims_one_active");
  raw.exec(`INSERT INTO ticket_claims (claim_id, ticket_id, requested_by, assigned_to, state, created_at) VALUES ('claim-1', 'tkt-dup-claim', 'tech-a', 'tech-a', 'ACTIVE', ${now})`);
  raw.exec(`INSERT INTO ticket_claims (claim_id, ticket_id, requested_by, assigned_to, state, created_at) VALUES ('claim-2', 'tkt-dup-claim', 'tech-b', 'tech-b', 'ACTIVE', ${now})`);
  raw.exec(`INSERT INTO mobilization_batches (batch_id, batch_ref, customer_id, work_location_id, pic_user_id, status, created_by, version, created_at, updated_at)
            VALUES ('batch-corrupt', 'TPB-BATCH-2026-700001', 'cust-clean', 'loc-clean', 'pic-1', 'OPEN', 'creator', 1, ${now}, ${now})`);
  raw.exec("DROP TRIGGER trg_memberships_eligibility_insert");
  raw.exec(`INSERT INTO mobilization_ticket_memberships (membership_id, batch_id, ticket_id, attached_by, attached_at, version)
            VALUES ('membership-bad', 'batch-corrupt', 'tkt-does-not-exist', 'pic-1', ${now}, 1)`);
  raw.exec(`INSERT INTO users (user_id, username, auth_subject, display_name, role, status, version, created_at, updated_at)
            VALUES ('usr-inactive', 'synthetic.inactive', 'local:usr-inactive', 'Synthetic Inactive', 'TECHNICIAN', 'INACTIVE', 1, ${now}, ${now})`);
  raw.exec(`INSERT INTO user_sessions (session_id, user_id, token_hash, created_at, last_seen_at, expires_at, idle_expires_at)
            VALUES ('sess-bad', 'usr-inactive', 'hash-bad', ${now}, ${now}, ${now + 3600000}, ${now + 1800000})`);
  raw.exec(`INSERT INTO user_location_scopes (scope_id, user_id, work_location_id, valid_from, status, granted_by, reason_code, version, created_at, updated_at)
            VALUES ('scope-bad', 'usr-inactive', 'loc-clean', ${now}, 'ACTIVE', 'usr-inactive', 'CORRUPTION_TEST', 1, ${now}, ${now})`);
  raw.exec(`INSERT INTO command_receipts (command_id, actor_user_id, actor_role, command_type, entity_type, entity_id, payload_hash, result_status, result_json, committed_at, detail_expires_at)
            VALUES ('receipt-bad', 'tech-a', 'TECHNICIAN', 'CLAIM', 'TICKET', 'tkt-does-not-exist', 'hash-bad', 200, 'not-json', ${now}, ${now})`);
  raw.exec(`INSERT INTO attachments (attachment_id, entity_type, entity_id, ticket_id, customer_id, work_location_id, workflow_stage, category, media_type, byte_size, sha256, upload_state, object_key, upload_token_hash, upload_token_expires_at, uploaded_by, uploaded_by_role, captured_by, captured_at, source, created_at, updated_at)
            VALUES ('att-orphan-meta', 'TICKET', 'tkt-dup-claim', 'tkt-dup-claim', 'cust-clean', 'loc-clean', 'PREPARE', 'PREPARATION_CONTEXT', 'image/jpeg', 12, '${"0".repeat(64)}', 'VERIFIED', 'evidence/tkt-dup-claim/prepare/att-orphan-meta', 'token-hash', ${now + 3600000}, 'tech-a', 'TECHNICIAN', 'tech-a', ${now}, 'CAMERA', ${now}, ${now})`);
  raw.exec("PRAGMA foreign_keys = ON");

  const beforeCounts = {};
  for (const table of ["customers", "work_locations", "tickets", "mobilization_ticket_memberships", "users", "user_sessions", "attachments", "command_receipts"]) {
    beforeCounts[table] = Number((await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n);
  }

  const result = await runIntegrityCheck(env, { now });
  const codes = new Set(result.findings.map((f) => f.code));
  const required = [
    "TICKET_CUSTOMER_MISSING",
    "TICKET_LOCATION_INVALID",
    "LOCATION_CUSTOMER_MISSING",
    "TICKET_SUBMISSION_MISSING",
    "DUPLICATE_ACTIVE_CLAIM",
    "BATCH_MEMBERSHIP_INVALID",
    "INACTIVE_USER_ACTIVE_SESSION",
    "USER_LOCATION_SCOPE_INVALID",
    "COMMAND_RECEIPT_TARGET_MISSING",
    "COMMAND_RECEIPT_JSON_INVALID",
    "ATTACHMENT_OBJECT_MISSING"
  ];
  for (const code of required) assert(codes.has(code), `scanner did not detect ${code}`);

  const afterCounts = {};
  for (const table of Object.keys(beforeCounts)) {
    afterCounts[table] = Number((await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n);
    assert(afterCounts[table] === beforeCounts[table], `scanner changed row count for ${table}`);
  }
  assert(result.readOnly === true && result.autoRepairPerformed === false, "scan must be read-only");
  for (const finding of result.findings) {
    assert(
      ["confirmed_corruption", "expected_historical_state", "recoverable_inconsistency", "warning_manual_review"].includes(finding.classification),
      `invalid classification ${finding.classification}`
    );
  }

  console.log(
    JSON.stringify(
      {
        status: "PASS",
        localOnly: true,
        syntheticDataOnly: true,
        requiredCodesDetected: required,
        summary: result.summary,
        findingCodes: [...codes].sort(),
        rowCountsBefore: beforeCounts,
        rowCountsAfter: afterCounts,
        noAutomaticDeletionOrRewrite: true
      },
      null,
      2
    )
  );
  db.close();
}

main().catch((err) => {
  console.error(JSON.stringify({ status: "FAIL", error: err.message, stack: err.stack }, null, 2));
  process.exitCode = 1;
});
