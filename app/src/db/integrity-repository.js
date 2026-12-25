import { ApiError, ERROR_CODES } from "../lib/errors.js";
import { sha256HexBytes } from "./backup-repository.js";

export const FINDING_CLASSES = Object.freeze({
  CONFIRMED_CORRUPTION: "confirmed_corruption",
  EXPECTED_HISTORICAL: "expected_historical_state",
  RECOVERABLE: "recoverable_inconsistency",
  WARNING: "warning_manual_review"
});

const ACTIVE_ATTACHMENT_STATES = ["UPLOADED", "VERIFIED"];

async function listAllR2(bucket, prefix) {
  const objects = [];
  let cursor;
  for (let page = 0; page < 1000; page += 1) {
    const res = await bucket.list({ prefix, cursor, limit: 1000 });
    for (const obj of res.objects ?? []) objects.push(obj);
    if (!res.truncated) break;
    cursor = res.cursor;
    if (!cursor) break;
  }
  return objects;
}

function finding(classification, code, entityType, entityId, message, details = null) {
  return { classification, code, entityType, entityId: entityId ?? null, message, ...(details ? { details } : {}) };
}

async function query(db, sql, ...params) {
  return (await db.prepare(sql).bind(...params).all()).results ?? [];
}

/**
 * Read-only, repeatable integrity scan. It never deletes or rewrites records.
 */
export async function runIntegrityCheck(env, { now = Date.now(), staleUploadMs = 24 * 60 * 60 * 1000 } = {}) {
  const db = env.DB;
  const bucket = env.ATTACHMENTS ?? null;
  const findings = [];
  const checks = [];

  const addCheck = (name, rows, classify) => {
    checks.push({ name, findings: rows.length });
    for (const row of rows) findings.push(classify(row));
  };

  let integrityRows = [];
  let integrityCheckAvailable = true;
  try {
    integrityRows = await query(db, "PRAGMA integrity_check");
  } catch {
    // Cloudflare D1 denies PRAGMA integrity_check; the Node local script runs it directly.
    integrityCheckAvailable = false;
    checks.push({ name: "sqlite_integrity_check", findings: 0, skipped: true, reason: "PRAGMA_NOT_SUPPORTED_BY_RUNTIME" });
  }
  if (integrityCheckAvailable) {
    addCheck("sqlite_integrity_check", integrityRows.filter((r) => Object.values(r)[0] !== "ok"), (r) =>
      finding(
        FINDING_CLASSES.CONFIRMED_CORRUPTION,
        "SQLITE_INTEGRITY_CHECK_FAILED",
        "DATABASE",
        null,
        "SQLite integrity_check returned a non-ok result.",
        { result: Object.values(r)[0] }
      )
    );
  }

  let fkRows = [];
  let fkCheckAvailable = true;
  try {
    fkRows = await query(db, "PRAGMA foreign_key_check");
  } catch {
    fkCheckAvailable = false;
    checks.push({ name: "foreign_key_check", findings: 0, skipped: true, reason: "PRAGMA_NOT_SUPPORTED_BY_RUNTIME" });
  }
  if (fkCheckAvailable) {
    addCheck("foreign_key_check", fkRows, (r) =>
      finding(
        FINDING_CLASSES.CONFIRMED_CORRUPTION,
        "FOREIGN_KEY_VIOLATION",
        String(r.table ?? "UNKNOWN").toUpperCase(),
        `${r.rowid ?? "?"}`,
        `Foreign key violation in ${r.table} referencing ${r.parent}.`,
        { table: r.table, parent: r.parent, fkid: r.fkid }
      )
    );
  }

  addCheck(
    "tickets_missing_customer",
    await query(
      db,
      `SELECT t.ticket_id, t.customer_id FROM tickets t
       LEFT JOIN customers c ON c.customer_id = t.customer_id
       WHERE c.customer_id IS NULL`
    ),
    (r) =>
      finding(
        FINDING_CLASSES.CONFIRMED_CORRUPTION,
        "TICKET_CUSTOMER_MISSING",
        "TICKET",
        r.ticket_id,
        "Ticket references a Customer that does not exist.",
        { customerId: r.customer_id }
      )
  );

  addCheck(
    "ticket_location_relationship",
    await query(
      db,
      `SELECT t.ticket_id, t.ticket_kind, t.customer_id, t.work_location_id, wl.customer_id AS location_customer_id, wl.work_location_id AS matched_location
       FROM tickets t
       LEFT JOIN work_locations wl ON wl.work_location_id = t.work_location_id
       WHERE (t.ticket_kind = 'OPERATIONAL' AND (
                t.work_location_id IS NULL OR t.vehicle_id IS NULL OR trim(t.vehicle_id) = ''
                OR wl.work_location_id IS NULL OR wl.customer_id <> t.customer_id
              ))
          OR (t.ticket_kind = 'REPORT' AND (t.work_location_id IS NOT NULL OR t.vehicle_id IS NOT NULL))`
    ),
    (r) =>
      finding(
        FINDING_CLASSES.CONFIRMED_CORRUPTION,
        "TICKET_LOCATION_INVALID",
        "TICKET",
        r.ticket_id,
        "Ticket kind, Work Location and Customer relationship is invalid.",
        {
          ticketKind: r.ticket_kind,
          customerId: r.customer_id,
          workLocationId: r.work_location_id,
          locationCustomerId: r.location_customer_id
        }
      )
  );

  addCheck(
    "work_locations_missing_customer",
    await query(
      db,
      `SELECT wl.work_location_id, wl.customer_id FROM work_locations wl
       LEFT JOIN customers c ON c.customer_id = wl.customer_id
       WHERE c.customer_id IS NULL`
    ),
    (r) =>
      finding(
        FINDING_CLASSES.CONFIRMED_CORRUPTION,
        "LOCATION_CUSTOMER_MISSING",
        "WORK_LOCATION",
        r.work_location_id,
        "Work Location references a Customer that does not exist.",
        { customerId: r.customer_id }
      )
  );

  addCheck(
    "batch_customer_location_relationship",
    await query(
      db,
      `SELECT b.batch_id, b.customer_id, b.work_location_id,
              c.customer_id AS customer_exists,
              wl.customer_id AS location_customer_id, wl.work_location_id AS location_exists
       FROM mobilization_batches b
       LEFT JOIN customers c ON c.customer_id = b.customer_id
       LEFT JOIN work_locations wl ON wl.work_location_id = b.work_location_id
       WHERE c.customer_id IS NULL OR wl.work_location_id IS NULL OR wl.customer_id <> b.customer_id`
    ),
    (r) =>
      finding(
        FINDING_CLASSES.CONFIRMED_CORRUPTION,
        "BATCH_LOCATION_INVALID",
        "MOBILIZATION_BATCH",
        r.batch_id,
        "Mobilization Batch Customer/Work Location relationship is invalid."
      )
  );

  addCheck(
    "batch_memberships_missing_or_invalid",
    await query(
      db,
      `SELECT m.membership_id, m.batch_id, m.ticket_id, m.ended_at,
              b.batch_id AS batch_exists, t.ticket_id AS ticket_exists,
              t.customer_id AS ticket_customer_id, t.work_location_id AS ticket_location_id,
              b.customer_id AS batch_customer_id, b.work_location_id AS batch_location_id
       FROM mobilization_ticket_memberships m
       LEFT JOIN mobilization_batches b ON b.batch_id = m.batch_id
       LEFT JOIN tickets t ON t.ticket_id = m.ticket_id
       WHERE b.batch_id IS NULL OR t.ticket_id IS NULL
          OR (m.ended_at IS NULL AND (t.customer_id <> b.customer_id OR t.work_location_id <> b.work_location_id))`
    ),
    (r) =>
      finding(
        FINDING_CLASSES.CONFIRMED_CORRUPTION,
        "BATCH_MEMBERSHIP_INVALID",
        "BATCH_MEMBERSHIP",
        r.membership_id,
        "Batch membership references a missing record or an active member with mismatched Customer/Location.",
        { batchId: r.batch_id, ticketId: r.ticket_id }
      )
  );

  addCheck(
    "batch_missing_lifecycle_events",
    await query(
      db,
      `SELECT b.batch_id, b.status FROM mobilization_batches b
       WHERE (b.status IN ('IN_PROGRESS', 'RETURNING', 'CLOSED') AND NOT EXISTS (
                SELECT 1 FROM mobilization_events e WHERE e.batch_id = b.batch_id AND e.event_type = 'STARTED'))
          OR (b.status IN ('RETURNING', 'CLOSED') AND NOT EXISTS (
                SELECT 1 FROM mobilization_events e WHERE e.batch_id = b.batch_id AND e.event_type = 'RETURN_STARTED'))
          OR (b.status = 'CLOSED' AND NOT EXISTS (
                SELECT 1 FROM mobilization_events e WHERE e.batch_id = b.batch_id AND e.event_type = 'CLOSED'))`
    ),
    (r) =>
      finding(
        FINDING_CLASSES.WARNING,
        "BATCH_LIFECYCLE_EVENT_MISSING",
        "MOBILIZATION_BATCH",
        r.batch_id,
        "Batch state has no matching lifecycle event; manual review is required.",
        { status: r.status }
      )
  );

  addCheck(
    "ticket_awaiting_verification_missing_submission",
    await query(
      db,
      `SELECT t.ticket_id, t.status FROM tickets t
       WHERE t.status = 'AWAITING_VERIFICATION'
         AND NOT EXISTS (
           SELECT 1 FROM ticket_submissions s
           WHERE s.ticket_id = t.ticket_id AND s.submission_kind = 'COMPLETION'
         )`
    ),
    (r) =>
      finding(
        FINDING_CLASSES.CONFIRMED_CORRUPTION,
        "TICKET_SUBMISSION_MISSING",
        "TICKET",
        r.ticket_id,
        "Ticket is AWAITING_VERIFICATION but has no completion submission."
      )
  );

  addCheck(
    "ticket_closed_missing_verification",
    await query(
      db,
      `SELECT ticket_id FROM tickets
       WHERE status = 'CLOSED' AND (verified_at IS NULL OR verified_by IS NULL OR closed_at IS NULL)`
    ),
    (r) =>
      finding(
        FINDING_CLASSES.CONFIRMED_CORRUPTION,
        "TICKET_CLOSURE_INCOMPLETE",
        "TICKET",
        r.ticket_id,
        "CLOSED Ticket is missing verification or closure fields."
      )
  );

  addCheck(
    "ticket_multiple_active_claims",
    await query(
      db,
      `SELECT ticket_id, COUNT(*) AS total FROM ticket_claims
       WHERE state = 'ACTIVE' GROUP BY ticket_id HAVING COUNT(*) > 1`
    ),
    (r) =>
      finding(
        FINDING_CLASSES.CONFIRMED_CORRUPTION,
        "DUPLICATE_ACTIVE_CLAIM",
        "TICKET",
        r.ticket_id,
        "Ticket has more than one active claim.",
        { count: Number(r.total) }
      )
  );

  addCheck(
    "ticket_multiple_active_executions",
    await query(
      db,
      `SELECT ticket_id, COUNT(*) AS total FROM ticket_executions
       WHERE ended_at IS NULL GROUP BY ticket_id HAVING COUNT(*) > 1`
    ),
    (r) =>
      finding(
        FINDING_CLASSES.CONFIRMED_CORRUPTION,
        "DUPLICATE_ACTIVE_EXECUTION",
        "TICKET",
        r.ticket_id,
        "Ticket has more than one active execution.",
        { count: Number(r.total) }
      )
  );

  // Work stage evidence references (JSON arrays) must point to existing verified attachments on the same Ticket.
  const stageRows = await query(
    db,
    `SELECT ws.stage_record_id, ws.ticket_id, ws.execution_id, ws.stage_code, ws.evidence_ids_json,
            te.execution_id AS execution_exists, te.ticket_id AS execution_ticket_id
     FROM ticket_work_stages ws
     LEFT JOIN ticket_executions te ON te.execution_id = ws.execution_id`
  );
  const attachmentRows = await query(db, `SELECT * FROM attachments`);
  const attachmentById = new Map(attachmentRows.map((a) => [a.attachment_id, a]));
  for (const row of stageRows) {
    if (!row.execution_exists || row.execution_ticket_id !== row.ticket_id) {
      findings.push(
        finding(
          FINDING_CLASSES.CONFIRMED_CORRUPTION,
          "WORK_STAGE_EXECUTION_INVALID",
          "WORK_STAGE",
          row.stage_record_id,
          "Work stage references a missing execution or an execution of another Ticket.",
          { ticketId: row.ticket_id, executionId: row.execution_id }
        )
      );
      continue;
    }
    let ids = [];
    try {
      ids = JSON.parse(row.evidence_ids_json);
    } catch {
      ids = null;
    }
    if (!Array.isArray(ids) || ids.length === 0) {
      findings.push(
        finding(
          FINDING_CLASSES.CONFIRMED_CORRUPTION,
          "WORK_STAGE_EVIDENCE_INVALID",
          "WORK_STAGE",
          row.stage_record_id,
          "Work stage evidence JSON is invalid or empty.",
          { ticketId: row.ticket_id, stageCode: row.stage_code }
        )
      );
      continue;
    }
    for (const id of ids) {
      const att = attachmentById.get(id);
      if (
        !att ||
        att.ticket_id !== row.ticket_id ||
        att.execution_id !== row.execution_id ||
        att.workflow_stage !== row.stage_code ||
        att.upload_state !== "VERIFIED"
      ) {
        findings.push(
          finding(
            FINDING_CLASSES.RECOVERABLE,
            "WORK_STAGE_EVIDENCE_MISSING",
            "WORK_STAGE",
            row.stage_record_id,
            "Work stage references evidence that is missing, unverified, or belongs to another Ticket/stage.",
            { ticketId: row.ticket_id, stageCode: row.stage_code, attachmentId: id }
          )
        );
      }
    }
  }
  checks.push({ name: "work_stage_evidence_references", findings: findings.filter((f) => f.entityType === "WORK_STAGE").length });

  // Attachments and R2 evidence objects.
  const ticketIds = new Set((await query(db, `SELECT ticket_id FROM tickets`)).map((r) => r.ticket_id));
  const executionRows = await query(db, `SELECT execution_id, ticket_id FROM ticket_executions`);
  const executionById = new Map(executionRows.map((r) => [r.execution_id, r]));
  const evidenceObjects = bucket ? await listAllR2(bucket, "evidence/") : [];
  const objectKeys = new Set(evidenceObjects.map((o) => o.key));
  const attachmentKeys = new Set(attachmentRows.map((a) => a.object_key));
  for (const att of attachmentRows) {
    if (!ticketIds.has(att.ticket_id)) {
      findings.push(
        finding(
          FINDING_CLASSES.CONFIRMED_CORRUPTION,
          "ATTACHMENT_TICKET_MISSING",
          "ATTACHMENT",
          att.attachment_id,
          "Attachment metadata references a missing Ticket.",
          { ticketId: att.ticket_id }
        )
      );
    }
    if (att.execution_id) {
      const execution = executionById.get(att.execution_id);
      if (!execution || execution.ticket_id !== att.ticket_id) {
        findings.push(
          finding(
            FINDING_CLASSES.CONFIRMED_CORRUPTION,
            "ATTACHMENT_EXECUTION_INVALID",
            "ATTACHMENT",
            att.attachment_id,
            "Attachment references a missing execution or an execution of another Ticket.",
            { ticketId: att.ticket_id, executionId: att.execution_id }
          )
        );
      }
    }
    if (ACTIVE_ATTACHMENT_STATES.includes(att.upload_state)) {
      if (bucket) {
        if (!objectKeys.has(att.object_key)) {
          findings.push(
            finding(
              FINDING_CLASSES.RECOVERABLE,
              "ATTACHMENT_OBJECT_MISSING",
              "ATTACHMENT",
              att.attachment_id,
              "Evidence object is missing from private storage.",
              { ticketId: att.ticket_id, objectKey: att.object_key, uploadState: att.upload_state }
            )
          );
        } else {
          const obj = await bucket.get(att.object_key);
          if (!obj) {
            findings.push(
              finding(
                FINDING_CLASSES.RECOVERABLE,
                "ATTACHMENT_OBJECT_MISSING",
                "ATTACHMENT",
                att.attachment_id,
                "Evidence object could not be read from private storage.",
                { ticketId: att.ticket_id, objectKey: att.object_key }
              )
            );
          } else {
            const bytes = new Uint8Array(await obj.arrayBuffer());
            const sha = await sha256HexBytes(bytes);
            if (bytes.length !== Number(att.byte_size) || sha !== att.sha256) {
              findings.push(
                finding(
                  FINDING_CLASSES.CONFIRMED_CORRUPTION,
                  "ATTACHMENT_OBJECT_HASH_MISMATCH",
                  "ATTACHMENT",
                  att.attachment_id,
                  "Evidence object size or SHA-256 does not match attachment metadata.",
                  { ticketId: att.ticket_id, objectKey: att.object_key }
                )
              );
            }
          }
        }
      }
    }
    if (["UPLOAD_AUTHORIZED", "UPLOADED"].includes(att.upload_state)) {
      const age = now - Number(att.created_at ?? now);
      findings.push(
        finding(
          age > staleUploadMs ? FINDING_CLASSES.WARNING : FINDING_CLASSES.EXPECTED_HISTORICAL,
          age > staleUploadMs ? "ATTACHMENT_UPLOAD_STALE" : "ATTACHMENT_UPLOAD_INCOMPLETE",
          "ATTACHMENT",
          att.attachment_id,
          age > staleUploadMs
            ? "Attachment upload is incomplete and older than the review threshold."
            : "Attachment upload is incomplete and still within the normal upload window.",
          { ticketId: att.ticket_id, uploadState: att.upload_state, ageMs: age }
        )
      );
    }
    if (!att.object_key.startsWith(`evidence/${att.ticket_id}/`)) {
      findings.push(
        finding(
          FINDING_CLASSES.WARNING,
          "ATTACHMENT_OBJECT_KEY_UNEXPECTED",
          "ATTACHMENT",
          att.attachment_id,
          "Attachment object key does not follow the expected Ticket evidence prefix.",
          { objectKey: att.object_key }
        )
      );
    }
  }
  for (const obj of evidenceObjects) {
    if (!attachmentKeys.has(obj.key)) {
      findings.push(
        finding(
          FINDING_CLASSES.WARNING,
          "ORPHANED_EVIDENCE_OBJECT",
          "R2_OBJECT",
          obj.key,
          "Evidence object exists in private storage without attachment metadata.",
          { objectKey: obj.key, size: obj.size ?? null }
        )
      );
    }
  }
  let backupFindings = 0;
  if (bucket) {
    const backupObjects = await listAllR2(bucket, "backups/");
    const backupKeys = new Map();
    for (const obj of backupObjects) {
      const parts = obj.key.split("/");
      if (parts.length >= 3 && parts[1]) {
        if (!backupKeys.has(parts[1])) backupKeys.set(parts[1], new Set());
        backupKeys.get(parts[1]).add(obj.key);
      }
    }
    for (const [backupId, keys] of backupKeys) {
      const manifestKey = `backups/${backupId}/manifest.json`;
      if (!keys.has(manifestKey)) {
        backupFindings += 1;
        findings.push(
          finding(
            FINDING_CLASSES.WARNING,
            "BACKUP_MANIFEST_MISSING",
            "BACKUP",
            backupId,
            "Backup archive has objects but no manifest.",
            { objectCount: keys.size }
          )
        );
        continue;
      }
      const manifestObj = await bucket.get(manifestKey);
      if (!manifestObj) continue;
      try {
        const manifest = JSON.parse(await manifestObj.text());
        if (!manifest?.database?.key || !keys.has(manifest.database.key)) {
          backupFindings += 1;
          findings.push(
            finding(
              FINDING_CLASSES.WARNING,
              "BACKUP_DATABASE_ARTIFACT_MISSING",
              "BACKUP",
              backupId,
              "Backup manifest references a missing database snapshot artifact."
            )
          );
        }
        for (const item of manifest?.objects ?? []) {
          if (!item?.archiveKey || !keys.has(item.archiveKey)) {
            backupFindings += 1;
            findings.push(
              finding(
                FINDING_CLASSES.WARNING,
                "BACKUP_OBJECT_ARTIFACT_MISSING",
                "BACKUP",
                backupId,
                "Backup manifest references an evidence object that is missing from the archive.",
                { objectKey: item?.key ?? null, archiveKey: item?.archiveKey ?? null }
              )
            );
          }
        }
        const manifestObjectKeys = new Set([
          manifestKey,
          manifest.database.key,
          ...(manifest.objects ?? []).map((item) => item.archiveKey)
        ]);
        for (const key of keys) {
          if (!manifestObjectKeys.has(key)) {
            backupFindings += 1;
            findings.push(
              finding(
                FINDING_CLASSES.WARNING,
                "BACKUP_UNMANIFESTED_OBJECT",
                "BACKUP",
                backupId,
                "Backup archive contains an object not listed in its manifest.",
                { archiveKey: key }
              )
            );
          }
        }
      } catch {
        backupFindings += 1;
        findings.push(
          finding(
            FINDING_CLASSES.WARNING,
            "BACKUP_MANIFEST_INVALID",
            "BACKUP",
            backupId,
            "Backup manifest is not valid JSON."
          )
        );
      }
    }
  }
  checks.push({ name: "backup_archive_reconciliation", findings: backupFindings });
  if (!bucket) {
    findings.push(
      finding(
        FINDING_CLASSES.WARNING,
        "R2_EVIDENCE_CHECK_SKIPPED",
        "R2_BUCKET",
        null,
        "R2 evidence object checks were skipped because the private bucket binding is unavailable."
      )
    );
  }

  addCheck(
    "users_inactive_with_active_access",
    await query(
      db,
      `SELECT u.user_id, u.status, COUNT(s.session_id) AS active_sessions
       FROM users u
       INNER JOIN user_sessions s ON s.user_id = u.user_id
       WHERE u.status <> 'ACTIVE' AND s.revoked_at IS NULL AND s.expires_at > ?
       GROUP BY u.user_id, u.status`,
      now
    ),
    (r) =>
      finding(
        FINDING_CLASSES.CONFIRMED_CORRUPTION,
        "INACTIVE_USER_ACTIVE_SESSION",
        "USER",
        r.user_id,
        "A non-active user still has a non-revoked, non-expired session.",
        { status: r.status, activeSessions: Number(r.active_sessions) }
      )
  );

  addCheck(
    "user_location_scopes_invalid",
    await query(
      db,
      `SELECT s.scope_id, s.user_id, s.work_location_id, s.status,
              u.user_id AS user_exists, u.status AS user_status,
              wl.work_location_id AS location_exists, wl.status AS location_status
       FROM user_location_scopes s
       LEFT JOIN users u ON u.user_id = s.user_id
       LEFT JOIN work_locations wl ON wl.work_location_id = s.work_location_id
       WHERE s.status = 'ACTIVE' AND (
         u.user_id IS NULL OR u.status <> 'ACTIVE' OR
         wl.work_location_id IS NULL OR wl.status <> 'ACTIVE'
       )`
    ),
    (r) =>
      finding(
        FINDING_CLASSES.WARNING,
        "USER_LOCATION_SCOPE_INVALID",
        "USER_LOCATION_SCOPE",
        r.scope_id,
        "Active location scope references a missing or inactive user/location.",
        { userId: r.user_id, userStatus: r.user_status, workLocationId: r.work_location_id, locationStatus: r.location_status }
      )
  );

  addCheck(
    "active_users_missing_credentials",
    await query(
      db,
      `SELECT u.user_id, u.username FROM users u
       LEFT JOIN user_credentials c ON c.user_id = u.user_id
       WHERE u.status = 'ACTIVE' AND c.user_id IS NULL`
    ),
    (r) =>
      finding(
        FINDING_CLASSES.WARNING,
        "USER_CREDENTIALS_MISSING",
        "USER",
        r.user_id,
        "Active user has no local credential record; account cannot log in.",
        { username: r.username }
      )
  );

  const receiptRows = await query(
    db,
    `SELECT r.command_id, r.entity_type, r.entity_id, r.result_json,
            CASE WHEN r.entity_type = 'TICKET' THEN (SELECT 1 FROM tickets t WHERE t.ticket_id = r.entity_id) ELSE 1 END AS target_exists
     FROM command_receipts r`
  );
  let receiptFindings = 0;
  for (const r of receiptRows) {
    try {
      JSON.parse(r.result_json);
    } catch {
      receiptFindings += 1;
      findings.push(
        finding(
          FINDING_CLASSES.WARNING,
          "COMMAND_RECEIPT_JSON_INVALID",
          "COMMAND_RECEIPT",
          r.command_id,
          "Command receipt result JSON is invalid; idempotent replay may fail.",
          { entityType: r.entity_type, entityId: r.entity_id }
        )
      );
    }
    if (!r.target_exists) {
      receiptFindings += 1;
      findings.push(
        finding(
          FINDING_CLASSES.CONFIRMED_CORRUPTION,
          "COMMAND_RECEIPT_TARGET_MISSING",
          "COMMAND_RECEIPT",
          r.command_id,
          "Command receipt references a Ticket that does not exist.",
          { entityType: r.entity_type, entityId: r.entity_id }
        )
      );
    }
  }
  checks.push({ name: "inconsistent_command_receipts", findings: receiptFindings });

  addCheck(
    "scheduler_runs_invalid",
    await query(
      db,
      `SELECT job_name, business_date FROM scheduler_runs
       WHERE business_date NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`
    ),
    (r) =>
      finding(
        FINDING_CLASSES.WARNING,
        "SCHEDULER_RUN_DATE_INVALID",
        "SCHEDULER_RUN",
        `${r.job_name}:${r.business_date}`,
        "Scheduler run business date is not a WITA calendar date."
      )
  );

  const byClassification = {
    [FINDING_CLASSES.CONFIRMED_CORRUPTION]: 0,
    [FINDING_CLASSES.EXPECTED_HISTORICAL]: 0,
    [FINDING_CLASSES.RECOVERABLE]: 0,
    [FINDING_CLASSES.WARNING]: 0
  };
  for (const f of findings) byClassification[f.classification] = (byClassification[f.classification] ?? 0) + 1;

  return {
    checkedAt: now,
    readOnly: true,
    autoRepairPerformed: false,
    summary: {
      integrityOk:
        byClassification[FINDING_CLASSES.CONFIRMED_CORRUPTION] === 0 &&
        byClassification[FINDING_CLASSES.RECOVERABLE] === 0,
      totalFindings: findings.length,
      byClassification
    },
    checks,
    findings
  };
}

export function assertIntegrityScanAllowed(actor) {
  if (!actor || actor.role !== "SUPERUSER") {
    throw new ApiError(403, ERROR_CODES.FORBIDDEN, "Only a Superuser can run the integrity check.");
  }
}
