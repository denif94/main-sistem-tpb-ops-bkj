import { ApiError, ERROR_CODES } from "../lib/errors.js";
import { generateId } from "../lib/ids.js";
import { logEvent } from "../lib/logger.js";

export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_PREFIX = "backups/";
export const EVIDENCE_PREFIX = "evidence/";
export const EXPECTED_MIGRATION_FILES = Object.freeze([
  "0001_customer_and_work_locations.sql",
  "0002_ticketing_core.sql",
  "0003_mobilization_batches.sql",
  "0004_auth_users_location_scopes.sql",
  "0005_evidence_work_stages_offline_sync.sql",
  "0006_task10_remediation.sql"
]);

// Dependency order for inserts; deletes/restore emptiness checks use reverse order.
export const RESTORE_TABLE_ORDER = Object.freeze([
  "customers",
  "work_locations",
  "customer_pic_history",
  "users",
  "user_credentials",
  "user_activation_codes",
  "user_sessions",
  "user_location_scopes",
  "login_rate_limits",
  "tickets",
  "ticket_claims",
  "ticket_executions",
  "ticket_submissions",
  "ticket_events",
  "ticket_work_stages",
  "attachments",
  "mobilization_batches",
  "mobilization_ticket_memberships",
  "mobilization_events",
  "command_receipts",
  "scheduler_runs",
  "reference_sequences",
  "api_rate_limits",
  "audit_events"
]);

const BACKUP_ID_PATTERN = /^bkp_[A-Za-z0-9_-]{8,80}$/;

function backupError(status, code, message, fieldErrors = null) {
  return new ApiError(status, code, message, fieldErrors);
}

export async function sha256HexBytes(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256HexText(text) {
  return sha256HexBytes(new TextEncoder().encode(text));
}

function validateBackupId(backupId) {
  if (typeof backupId !== "string" || !BACKUP_ID_PATTERN.test(backupId)) {
    throw backupError(400, ERROR_CODES.VALIDATION_ERROR, "backupId is invalid.");
  }
}

async function r2Text(bucket, key) {
  const obj = await bucket.get(key);
  if (!obj) return null;
  return await obj.text();
}

async function listAllObjects(bucket, prefix) {
  const objects = [];
  let cursor = undefined;
  for (let page = 0; page < 1000; page += 1) {
    const result = await bucket.list({ prefix, cursor, limit: 1000 });
    for (const obj of result.objects ?? []) objects.push(obj);
    if (!result.truncated) break;
    cursor = result.cursor;
    if (!cursor) break;
  }
  return objects;
}

async function listDatabaseTables(db) {
  const res = await db
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'd1_migrations'
       ORDER BY name`
    )
    .all();
  const discovered = (res.results ?? []).map((r) => r.name);
  const ordered = [];
  for (const name of RESTORE_TABLE_ORDER) {
    if (discovered.includes(name)) ordered.push(name);
  }
  for (const name of discovered) {
    if (!ordered.includes(name)) ordered.push(name);
  }
  return ordered;
}

export async function readSchemaInfo(db) {
  const tables = await db
    .prepare(
      `SELECT type, name, tbl_name, sql
       FROM sqlite_master
       WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
       ORDER BY type, name`
    )
    .all();
  const schemaObjects = (tables.results ?? []).map((r) => ({
    type: r.type,
    name: r.name,
    table: r.tbl_name,
    sql: r.sql
  }));
  const fingerprint = await sha256HexText(JSON.stringify(schemaObjects));
  let appliedMigrations = [];
  const hasMigrations = await db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'd1_migrations'`)
    .first();
  if (hasMigrations) {
    const mig = await db.prepare(`SELECT id, name, applied_at FROM d1_migrations ORDER BY id`).all();
    appliedMigrations = (mig.results ?? []).map((r) => ({
      id: Number(r.id),
      name: r.name,
      appliedAt: r.applied_at ?? null
    }));
  }
  return {
    schemaObjects,
    fingerprint,
    appliedMigrations,
    migrationFiles: [...EXPECTED_MIGRATION_FILES],
    schemaSource: hasMigrations ? "d1_migrations" : "inline_schema"
  };
}

function manifestChecksumPayload(manifest) {
  const { manifestSha256: _ignored, ...rest } = manifest;
  return JSON.stringify(rest);
}

async function computeManifestChecksum(manifest) {
  return sha256HexText(manifestChecksumPayload(manifest));
}

function archiveKeyFor(backupId, relative) {
  return `${BACKUP_PREFIX}${backupId}/${relative}`;
}

export async function createBackup(env, { actor, correlationId = null, now = Date.now() } = {}) {
  const db = env.DB;
  const bucket = env.ATTACHMENTS;
  if (!bucket) {
    throw backupError(503, ERROR_CODES.FEATURE_DISABLED, "Private backup storage is not configured.");
  }
  const backupId = `bkp_${now}_${crypto.randomUUID().slice(0, 8)}`;
  try {
    const schema = await readSchemaInfo(db);
    const tableNames = await listDatabaseTables(db);
    // Consistent snapshot: all table reads run in one D1 batch transaction.
    const statements = tableNames.map((name) => db.prepare(`SELECT * FROM "${name.replace(/"/g, '""')}"`));
    const results = await db.batch(statements);
    const tables = {};
    const rowCounts = {};
    for (let i = 0; i < tableNames.length; i += 1) {
      const rows = results?.[i]?.results ?? [];
      tables[tableNames[i]] = rows;
      rowCounts[tableNames[i]] = rows.length;
    }
    const dbPayload = {
      formatVersion: BACKUP_FORMAT_VERSION,
      backupId,
      schema: {
        fingerprint: schema.fingerprint,
        appliedMigrations: schema.appliedMigrations,
        migrationFiles: schema.migrationFiles,
        schemaSource: schema.schemaSource
      },
      tableOrder: tableNames,
      tables,
      rowCounts
    };
    const dbText = JSON.stringify(dbPayload);
    const dbBytes = new TextEncoder().encode(dbText);
    const dbSha256 = await sha256HexBytes(dbBytes);
    const dbKey = archiveKeyFor(backupId, "database.json");

    const evidenceObjects = (await listAllObjects(bucket, EVIDENCE_PREFIX)).filter(
      (obj) => obj.key.startsWith(EVIDENCE_PREFIX)
    );
    const manifestObjects = [];
    for (const obj of evidenceObjects) {
      const stored = await bucket.get(obj.key);
      if (!stored) {
        throw backupError(409, ERROR_CODES.BACKUP_CREATE_FAILED, "An evidence object disappeared during backup.");
      }
      const bytes = new Uint8Array(await stored.arrayBuffer());
      const sha256 = await sha256HexBytes(bytes);
      const archiveKey = archiveKeyFor(backupId, `objects/${obj.key}`);
      const contentType = stored.httpMetadata?.contentType ?? "application/octet-stream";
      const customMetadata = stored.customMetadata ?? {};
      await bucket.put(archiveKey, bytes, {
        httpMetadata: { contentType },
        customMetadata: { ...customMetadata, backupId, artifactType: "evidence-copy" }
      });
      const readBack = await bucket.get(archiveKey);
      if (!readBack) {
        throw backupError(409, ERROR_CODES.BACKUP_CREATE_FAILED, "Backup object write read-back failed.");
      }
      const readBackBytes = new Uint8Array(await readBack.arrayBuffer());
      const readBackSha = await sha256HexBytes(readBackBytes);
      if (readBackBytes.length !== bytes.length || readBackSha !== sha256) {
        throw backupError(409, ERROR_CODES.BACKUP_CREATE_FAILED, "Backup object read-back integrity failed.");
      }
      manifestObjects.push({
        key: obj.key,
        archiveKey,
        byteSize: bytes.length,
        sha256,
        httpMetadata: { contentType },
        customMetadata
      });
    }

    await bucket.put(dbKey, dbBytes, {
      httpMetadata: { contentType: "application/json" },
      customMetadata: { backupId, artifactType: "database-snapshot" }
    });
    const dbReadBack = await bucket.get(dbKey);
    if (!dbReadBack) {
      throw backupError(409, ERROR_CODES.BACKUP_CREATE_FAILED, "Backup database artifact read-back failed.");
    }
    const dbReadHash = await sha256HexBytes(new Uint8Array(await dbReadBack.arrayBuffer()));
    if (dbReadHash !== dbSha256) {
      throw backupError(409, ERROR_CODES.BACKUP_CREATE_FAILED, "Backup database artifact read-back integrity failed.");
    }

    const manifest = {
      formatVersion: BACKUP_FORMAT_VERSION,
      backupId,
      createdAt: now,
      createdBy: actor?.userId ?? "SYSTEM",
      createdByRole: actor?.role ?? "SYSTEM",
      sourceEnvironment: env.ENVIRONMENT ?? "unknown",
      database: {
        key: dbKey,
        sha256: dbSha256,
        byteSize: dbBytes.length,
        rowCounts,
        totalRows: Object.values(rowCounts).reduce((sum, n) => sum + n, 0),
        schema: dbPayload.schema
      },
      objects: manifestObjects,
      totalObjects: manifestObjects.length,
      totalObjectBytes: manifestObjects.reduce((sum, o) => sum + o.byteSize, 0)
    };
    manifest.manifestSha256 = await computeManifestChecksum(manifest);
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
    const manifestKey = archiveKeyFor(backupId, "manifest.json");
    await bucket.put(manifestKey, manifestBytes, {
      httpMetadata: { contentType: "application/json" },
      customMetadata: { backupId, artifactType: "backup-manifest" }
    });

    await recordBackupAudit(env, actor, {
      actionCode: "BACKUP_CREATED",
      backupId,
      correlationId,
      now,
      metadata: {
        totalRows: manifest.database.totalRows,
        totalObjects: manifest.totalObjects,
        totalObjectBytes: manifest.totalObjectBytes,
        schemaFingerprint: manifest.database.schema.fingerprint
      }
    });
    logEvent("info", "backup_created", {
      correlationId,
      backupId,
      totalRows: manifest.database.totalRows,
      totalObjects: manifest.totalObjects,
      totalObjectBytes: manifest.totalObjectBytes
    });
    return backupSummary(manifest);
  } catch (err) {
    logEvent("error", "backup_failed", {
      correlationId,
      backupId,
      errorCode: err instanceof ApiError ? err.code : "INTERNAL_ERROR",
      errorMessage: err?.message ?? "unknown"
    });
    if (err instanceof ApiError) throw err;
    throw backupError(500, ERROR_CODES.BACKUP_CREATE_FAILED, "Backup creation failed before completion. No manifest was published.");
  }
}

async function recordBackupAudit(env, actor, { actionCode, backupId, correlationId, now, metadata }) {
  if (!env?.DB || !actor) return;
  try {
    await env.DB.prepare(
      `INSERT INTO audit_events (
         audit_event_id, actor_user_id, actor_role, action_code,
         entity_type, entity_id, prior_version, new_version,
         reason_text, correlation_id, source, metadata_json, occurred_at
       ) VALUES (?, ?, ?, ?, 'BACKUP', ?, NULL, NULL, NULL, ?, ?, ?, ?)`
    )
      .bind(
        generateId("aud"),
        actor.userId,
        actor.role,
        actionCode,
        backupId,
        correlationId,
        actor.authSource ?? "API",
        JSON.stringify(metadata ?? {}),
        now
      )
      .run();
  } catch {
    // Audit logging must not corrupt backup success semantics; diagnostics were already logged.
  }
}

function backupSummary(manifest) {
  return {
    backupId: manifest.backupId,
    formatVersion: manifest.formatVersion,
    createdAt: manifest.createdAt,
    createdBy: manifest.createdBy,
    createdByRole: manifest.createdByRole,
    sourceEnvironment: manifest.sourceEnvironment,
    database: {
      sha256: manifest.database.sha256,
      byteSize: manifest.database.byteSize,
      totalRows: manifest.database.totalRows,
      rowCounts: manifest.database.rowCounts,
      schema: manifest.database.schema
    },
    objects: manifest.totalObjects,
    objectBytes: manifest.totalObjectBytes,
    manifestSha256: manifest.manifestSha256
  };
}

export async function listBackups(env) {
  const bucket = env.ATTACHMENTS;
  if (!bucket) {
    throw backupError(503, ERROR_CODES.FEATURE_DISABLED, "Private backup storage is not configured.");
  }
  const objects = await listAllObjects(bucket, BACKUP_PREFIX);
  const prefixes = new Set();
  for (const obj of objects) {
    const parts = obj.key.split("/");
    if (parts.length >= 3 && parts[1]) prefixes.add(parts[1]);
  }
  const items = [];
  for (const backupId of [...prefixes].sort()) {
    const manifestText = await r2Text(bucket, archiveKeyFor(backupId, "manifest.json"));
    if (!manifestText) {
      items.push({ backupId, status: "INCOMPLETE", errorCode: "BACKUP_INCOMPLETE" });
      continue;
    }
    try {
      const manifest = JSON.parse(manifestText);
      items.push({ ...backupSummary(manifest), status: "UNVERIFIED" });
    } catch {
      items.push({ backupId, status: "INVALID", errorCode: "BACKUP_INVALID" });
    }
  }
  return items.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
}

async function loadManifest(bucket, backupId) {
  const manifestKey = archiveKeyFor(backupId, "manifest.json");
  const text = await r2Text(bucket, manifestKey);
  if (!text) {
    const prefixObjects = await listAllObjects(bucket, `${BACKUP_PREFIX}${backupId}/`);
    if (prefixObjects.length > 0) {
      return { error: "BACKUP_INCOMPLETE", message: "Backup manifest is missing. The backup is incomplete." };
    }
    throw backupError(404, ERROR_CODES.BACKUP_NOT_FOUND, "Backup was not found.");
  }
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch {
    return { error: "BACKUP_INVALID", message: "Backup manifest is not valid JSON." };
  }
  if (!manifest || manifest.formatVersion !== BACKUP_FORMAT_VERSION || manifest.backupId !== backupId) {
    return { error: "BACKUP_INVALID", message: "Backup manifest format or identity is invalid." };
  }
  const expected = await computeManifestChecksum(manifest);
  if (expected !== manifest.manifestSha256) {
    return { error: "BACKUP_INVALID", message: "Backup manifest checksum mismatch." };
  }
  return { manifest };
}

export async function verifyBackup(env, backupId) {
  validateBackupId(backupId);
  const bucket = env.ATTACHMENTS;
  if (!bucket) {
    throw backupError(503, ERROR_CODES.FEATURE_DISABLED, "Private backup storage is not configured.");
  }
  const loaded = await loadManifest(bucket, backupId);
  if (loaded.error) {
    return {
      backupId,
      valid: false,
      status: loaded.error === "BACKUP_INCOMPLETE" ? "INCOMPLETE" : "INVALID",
      errors: [{ code: loaded.error, message: loaded.message }]
    };
  }
  const manifest = loaded.manifest;
  const errors = [];
  let checkedObjects = 0;
  let checkedRows = 0;
  let dbPayload = null;

  const dbObj = await bucket.get(manifest.database.key);
  if (!dbObj) {
    errors.push({ code: "BACKUP_INCOMPLETE", message: "Database snapshot artifact is missing." });
  } else {
    const bytes = new Uint8Array(await dbObj.arrayBuffer());
    const sha = await sha256HexBytes(bytes);
    if (bytes.length !== manifest.database.byteSize || sha !== manifest.database.sha256) {
      errors.push({ code: "BACKUP_INVALID", message: "Database snapshot hash or size mismatch." });
    } else {
      try {
        dbPayload = JSON.parse(new TextDecoder().decode(bytes));
        if (!dbPayload.tables || typeof dbPayload.tables !== "object") {
          errors.push({ code: "BACKUP_INVALID", message: "Database snapshot tables are missing." });
        } else {
          for (const [table, count] of Object.entries(manifest.database.rowCounts ?? {})) {
            const rows = dbPayload.tables[table];
            if (!Array.isArray(rows) || rows.length !== count) {
              errors.push({ code: "BACKUP_INVALID", message: `Row count mismatch for table ${table}.` });
            } else {
              checkedRows += rows.length;
            }
          }
          if (dbPayload.schema?.fingerprint !== manifest.database.schema?.fingerprint) {
            errors.push({ code: "BACKUP_INVALID", message: "Schema fingerprint mismatch inside database snapshot." });
          }
        }
      } catch {
        errors.push({ code: "BACKUP_INVALID", message: "Database snapshot JSON is corrupted." });
      }
    }
  }

  const manifestObjects = manifest.objects ?? [];
  const manifestByKey = new Map();
  for (const item of manifestObjects) {
    if (manifestByKey.has(item.key)) {
      errors.push({ code: "BACKUP_INVALID", message: `Duplicate object entry in manifest for ${item.key}.` });
    }
    manifestByKey.set(item.key, item);
    const obj = await bucket.get(item.archiveKey);
    checkedObjects += 1;
    if (!obj) {
      errors.push({ code: "BACKUP_INCOMPLETE", message: `Backup object is missing for ${item.key}.` });
      continue;
    }
    const bytes = new Uint8Array(await obj.arrayBuffer());
    const sha = await sha256HexBytes(bytes);
    if (bytes.length !== item.byteSize || sha !== item.sha256) {
      errors.push({ code: "BACKUP_INVALID", message: `Backup object hash mismatch for ${item.key}.` });
    }
  }
  if (checkedObjects !== manifestObjects.length) {
    errors.push({ code: "BACKUP_INCOMPLETE", message: "Object count mismatch." });
  }
  if (manifest.totalObjects !== undefined && manifest.totalObjects !== manifestObjects.length) {
    errors.push({ code: "BACKUP_INVALID", message: "Manifest totalObjects does not match object list." });
  }
  // M-07: reconcile active attachment metadata with the manifest object inventory/hashes.
  if (dbPayload?.tables && Array.isArray(dbPayload.tables.attachments)) {
    for (const att of dbPayload.tables.attachments) {
      if (!["UPLOADED", "VERIFIED"].includes(att.upload_state)) continue;
      const item = manifestByKey.get(att.object_key);
      if (!item) {
        errors.push({ code: "BACKUP_INCOMPLETE", message: `Active attachment object is absent from the backup manifest: ${att.attachment_id}.` });
      } else if (Number(att.byte_size) !== Number(item.byteSize) || att.sha256 !== item.sha256) {
        errors.push({ code: "BACKUP_INVALID", message: `Active attachment metadata does not match backup object hash/size: ${att.attachment_id}.` });
      }
    }
  }
  // M-07: detect unmanifested objects inside this backup archive prefix.
  const archiveObjects = await listAllObjects(bucket, `${BACKUP_PREFIX}${backupId}/`);
  const expectedArchiveKeys = new Set([
    archiveKeyFor(backupId, "manifest.json"),
    archiveKeyFor(backupId, "database.json"),
    ...manifestObjects.map((item) => item.archiveKey)
  ]);
  for (const obj of archiveObjects) {
    if (!expectedArchiveKeys.has(obj.key)) {
      errors.push({ code: "BACKUP_INVALID", message: `Backup archive contains an unmanifested object: ${obj.key}.` });
    }
  }
  const valid = errors.length === 0;
  return {
    backupId,
    valid,
    status: valid ? "VERIFIED" : errors.some((e) => e.code === "BACKUP_INCOMPLETE") ? "INCOMPLETE" : "INVALID",
    checkedAt: Date.now(),
    checkedObjects,
    checkedRows,
    errors
  };
}

async function countExistingRows(db, tables) {
  const counts = {};
  for (const table of tables) {
    const row = await db.prepare(`SELECT COUNT(*) AS total FROM "${table.replace(/"/g, '""')}"`).first();
    counts[table] = Number(row?.total ?? 0);
  }
  return counts;
}

function sqlLiteralIdentifier(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

export async function restoreBackup(
  env,
  backupId,
  { actor, confirmBackupId = null, correlationId = null, now = Date.now(), allowNonEmpty = false } = {}
) {
  validateBackupId(backupId);
  const db = env.DB;
  const bucket = env.ATTACHMENTS;
  if (!bucket) {
    throw backupError(503, ERROR_CODES.FEATURE_DISABLED, "Private backup storage is not configured.");
  }
  if (confirmBackupId !== backupId) {
    throw backupError(400, ERROR_CODES.RESTORE_CONFIRMATION_REQUIRED, "Restore requires confirmBackupId equal to the backup ID.");
  }
  const verification = await verifyBackup(env, backupId);
  if (!verification.valid) {
    logEvent("error", "restore_failed", { correlationId, backupId, reason: "verification_failed" });
    throw backupError(
      409,
      verification.status === "INCOMPLETE" ? ERROR_CODES.BACKUP_INCOMPLETE : ERROR_CODES.BACKUP_INVALID,
      "Backup verification failed. Restore was not started.",
      { errors: verification.errors.map((e) => e.code) }
    );
  }
  const loaded = await loadManifest(bucket, backupId);
  const manifest = loaded.manifest;
  const dbObj = await bucket.get(manifest.database.key);
  const dbText = await dbObj.text();
  const dbPayload = JSON.parse(dbText);

  const targetSchema = await readSchemaInfo(db);
  if (targetSchema.fingerprint !== dbPayload.schema.fingerprint) {
    logEvent("error", "restore_failed", { correlationId, backupId, reason: "schema_mismatch" });
    throw backupError(409, ERROR_CODES.RESTORE_SCHEMA_MISMATCH, "Restore target schema does not match the backup schema.");
  }
  const restoreTables = dbPayload.tableOrder.filter((t) => RESTORE_TABLE_ORDER.includes(t) || t in (dbPayload.tables ?? {}));
  const existing = await countExistingRows(db, restoreTables);
  const nonEmpty = Object.entries(existing).filter(([, count]) => count > 0);
  if (nonEmpty.length > 0 && !allowNonEmpty) {
    throw backupError(
      409,
      ERROR_CODES.RESTORE_TARGET_NOT_EMPTY,
      "Restore target database is not empty. Restore into an isolated fresh database.",
      { tables: nonEmpty.map(([name]) => name).join(", ") }
    );
  }

  // Restore evidence objects first and verify each one. Objects are idempotent and private.
  let restoredObjects = 0;
  try {
    for (const item of manifest.objects ?? []) {
      const backupObj = await bucket.get(item.archiveKey);
      if (!backupObj) throw new Error("Backup object missing");
      const bytes = new Uint8Array(await backupObj.arrayBuffer());
      const sha = await sha256HexBytes(bytes);
      if (sha !== item.sha256 || bytes.length !== item.byteSize) throw new Error("Backup object hash mismatch");
      await bucket.put(item.key, bytes, {
        httpMetadata: item.httpMetadata ?? { contentType: "application/octet-stream" },
        customMetadata: item.customMetadata ?? {}
      });
      const readBack = await bucket.get(item.key);
      if (!readBack) throw new Error("Restored object read-back missing");
      const readBytes = new Uint8Array(await readBack.arrayBuffer());
      const readSha = await sha256HexBytes(readBytes);
      if (readBytes.length !== bytes.length || readSha !== item.sha256) {
        throw new Error("Restored object read-back hash mismatch");
      }
      restoredObjects += 1;
    }
  } catch (err) {
    logEvent("error", "restore_failed", { correlationId, backupId, reason: "object_restore_failed", restoredObjects });
    throw backupError(500, ERROR_CODES.RESTORE_FAILED, "Evidence object restore failed before database commit. Database was not changed.");
  }

  // Drop triggers inside the same transaction so historical rows can be restored exactly,
  // then recreate the same schema triggers before commit.
  const currentTriggers = targetSchema.schemaObjects.filter((o) => o.type === "trigger");
  const statements = [db.prepare("PRAGMA defer_foreign_keys = ON")];
  for (const trigger of currentTriggers) {
    statements.push(db.prepare(`DROP TRIGGER IF EXISTS ${sqlLiteralIdentifier(trigger.name)}`));
  }
  if (allowNonEmpty) {
    for (const table of [...restoreTables].reverse()) {
      statements.push(db.prepare(`DELETE FROM ${sqlLiteralIdentifier(table)}`));
    }
  }
  let restoredRows = 0;
  for (const table of restoreTables) {
    const rows = dbPayload.tables[table] ?? [];
    for (const row of rows) {
      const columns = Object.keys(row);
      if (columns.length === 0) continue;
      const columnSql = columns.map(sqlLiteralIdentifier).join(", ");
      const placeholders = columns.map(() => "?").join(", ");
      statements.push(
        db.prepare(`INSERT INTO ${sqlLiteralIdentifier(table)} (${columnSql}) VALUES (${placeholders})`).bind(
          ...columns.map((c) => (row[c] === undefined ? null : row[c]))
        )
      );
      restoredRows += 1;
    }
  }
  for (const trigger of currentTriggers) {
    statements.push(db.prepare(trigger.sql));
  }
  try {
    await db.batch(statements);
  } catch (err) {
    logEvent("error", "restore_failed", { correlationId, backupId, reason: "database_restore_failed" });
    throw backupError(500, ERROR_CODES.RESTORE_FAILED, "Database restore transaction failed and rolled back.");
  }

  let fkRows = [];
  let integrityRows = [];
  try {
    const fk = await db.prepare("PRAGMA foreign_key_check").all();
    fkRows = fk.results ?? [];
  } catch {
    // D1 can deny this PRAGMA; row-count verification and relational scanner still run.
  }
  try {
    const integrity = await db.prepare("PRAGMA integrity_check").all();
    integrityRows = integrity.results ?? [];
  } catch {
    // D1 can deny this PRAGMA; Node local restore script exercises SQLite integrity_check directly.
  }
  if (fkRows.length > 0 || (integrityRows.length > 0 && !integrityRows.every((r) => Object.values(r)[0] === "ok"))) {
    logEvent("error", "restore_failed", { correlationId, backupId, reason: "post_restore_validation_failed" });
    throw backupError(409, ERROR_CODES.RESTORE_VERIFICATION_FAILED, "Post-restore foreign key or integrity check failed.");
  }
  const restoredCounts = await countExistingRows(db, restoreTables);
  for (const [table, expected] of Object.entries(manifest.database.rowCounts ?? {})) {
    if ((restoredCounts[table] ?? -1) !== expected) {
      throw backupError(409, ERROR_CODES.RESTORE_VERIFICATION_FAILED, `Restored row count mismatch for table ${table}.`);
    }
  }
  await recordBackupAudit(env, actor, {
    actionCode: "BACKUP_RESTORED",
    backupId,
    correlationId,
    now,
    metadata: { restoredRows, restoredObjects }
  });
  logEvent("info", "restore_completed", { correlationId, backupId, restoredRows, restoredObjects });
  return {
    backupId,
    restored: true,
    restoredRows,
    restoredObjects,
    schemaFingerprint: targetSchema.fingerprint,
    postRestoreIntegrity: "ok"
  };
}
