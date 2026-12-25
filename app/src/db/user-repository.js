import { nowUtcMs, generateId } from "../lib/ids.js";
import { ApiError, ERROR_CODES, mapDatabaseError } from "../lib/errors.js";
import {
  generateOpaqueToken,
  hashNewPassword,
  sha256Hex,
  verifyPassword
} from "../auth/password.js";
import { validatePassword } from "../lib/user-validation.js";

const ACTIVATION_CODE_TTL_MS = 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;
const LOGIN_LOCK_MS = 15 * 60 * 1000;

function mapUserRow(row) {
  return {
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    status: row.status,
    employeeNumber: row.employee_number ?? null,
    positionTitle: row.position_title ?? null,
    joinDate: row.join_date ?? null,
    profilePhotoRef: row.profile_photo_ref ?? null,
    version: row.version,
    hasPassword: row.has_password !== undefined ? Boolean(row.has_password) : undefined,
    scopeCount: row.active_scope_count !== undefined ? Number(row.active_scope_count) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapScopeRow(row) {
  return {
    scopeId: row.scope_id,
    userId: row.user_id,
    workLocationId: row.work_location_id,
    locationCode: row.location_code ?? null,
    locationName: row.location_name ?? null,
    customerId: row.customer_id ?? null,
    customerName: row.customer_name ?? null,
    status: row.status,
    validFrom: row.valid_from,
    validUntil: row.valid_until ?? null,
    grantedBy: row.granted_by,
    reasonCode: row.reason_code,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function auditInsert(db, { actor, actionCode, entityId, priorVersion = null, newVersion = null, reasonText = null, correlationId = null, metadata = null, now, entityType = "USER" }) {
  return db
    .prepare(
      `INSERT INTO audit_events (
         audit_event_id, actor_user_id, actor_role, action_code,
         entity_type, entity_id, prior_version, new_version,
         reason_text, correlation_id, source, metadata_json, occurred_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      generateId("aud"),
      actor.userId,
      actor.role,
      actionCode,
      entityType,
      entityId,
      priorVersion,
      newVersion,
      reasonText,
      correlationId,
      actor.authSource ?? "LOCAL_CREDENTIAL_SESSION",
      metadata ? JSON.stringify(metadata) : null,
      now
    );
}

function mapUserWriteError(err) {
  const mapped = mapDatabaseError(err);
  if (mapped) throw mapped;
  throw err;
}

export async function listUsers(db, { search = "", status = "ALL", role = "ALL", limit = 50, offset = 0 } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const conditions = ["1 = 1"];
  const params = [];
  if (status && status !== "ALL") {
    conditions.push("u.status = ?");
    params.push(status);
  }
  if (role && role !== "ALL") {
    conditions.push("u.role = ?");
    params.push(role);
  }
  const term = String(search ?? "").trim();
  if (term) {
    const escaped = `%${term.replace(/[\\%_]/g, "\\$&")}%`;
    conditions.push(
      "(u.username LIKE ? ESCAPE '\\' OR u.display_name LIKE ? ESCAPE '\\' OR COALESCE(u.employee_number, '') LIKE ? ESCAPE '\\')"
    );
    params.push(escaped, escaped, escaped);
  }
  const whereSql = conditions.join(" AND ");
  const listSql = `
    SELECT u.*,
           EXISTS (SELECT 1 FROM user_credentials c WHERE c.user_id = u.user_id) AS has_password,
           (SELECT COUNT(*) FROM user_location_scopes s WHERE s.user_id = u.user_id AND s.status = 'ACTIVE') AS active_scope_count
    FROM users u
    WHERE ${whereSql}
    ORDER BY u.display_name COLLATE NOCASE ASC, u.user_id ASC
    LIMIT ? OFFSET ?
  `;
  const countSql = `SELECT COUNT(*) AS total FROM users u WHERE ${whereSql}`;
  const [rowsRes, countRes] = await db.batch([
    db.prepare(listSql).bind(...params, safeLimit, safeOffset),
    db.prepare(countSql).bind(...params)
  ]);
  const items = (rowsRes.results ?? []).map(mapUserRow);
  const total = Number(countRes.results?.[0]?.total ?? 0);
  return {
    items,
    total,
    limit: safeLimit,
    offset: safeOffset,
    pageSize: safeLimit,
    nextOffset: safeOffset + items.length < total ? safeOffset + items.length : null
  };
}

export async function getUserRowById(db, userId) {
  return db
    .prepare(
      `SELECT u.*,
              EXISTS (SELECT 1 FROM user_credentials c WHERE c.user_id = u.user_id) AS has_password
       FROM users u WHERE u.user_id = ?`
    )
    .bind(userId)
    .first();
}

export async function getUserDetail(db, userId) {
  const row = await getUserRowById(db, userId);
  if (!row) return null;
  const [credRes, scopesRes] = await db.batch([
    db
      .prepare(`SELECT password_changed_at, created_at, updated_at FROM user_credentials WHERE user_id = ?`)
      .bind(userId),
    db
      .prepare(
        `SELECT s.*, wl.location_code, wl.location_name, wl.customer_id,
                c.customer_name
         FROM user_location_scopes s
         INNER JOIN work_locations wl ON wl.work_location_id = s.work_location_id
         LEFT JOIN customers c ON c.customer_id = wl.customer_id
         WHERE s.user_id = ?
         ORDER BY s.status ASC, s.created_at DESC, s.scope_id DESC
         LIMIT 300`
      )
      .bind(userId)
  ]);
  const scopes = (scopesRes.results ?? []).map(mapScopeRow);
  const credRow = credRes.results?.[0] ?? null;
  return {
    ...mapUserRow(row),
    credentials: {
      hasPassword: Boolean(credRow),
      passwordChangedAt: credRow?.password_changed_at ?? null
    },
    locationScopes: scopes.filter((s) => s.status === "ACTIVE"),
    scopeHistory: scopes
  };
}

async function validateLocationIdsExist(db, ids) {
  if (!ids.length) return;
  const placeholders = ids.map(() => "?").join(",");
  const res = await db
    .prepare(`SELECT work_location_id FROM work_locations WHERE work_location_id IN (${placeholders})`)
    .bind(...ids)
    .all();
  const found = new Set((res.results ?? []).map((r) => r.work_location_id));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "One or more Work Locations do not exist.", {
      workLocationIds: "Select valid Work Locations."
    });
  }
}

function scopeInsertStatement(db, { scopeId, userId, workLocationId, validFrom, grantedBy, reasonCode, now, auditId, actor, correlationId, reasonText }) {
  return [
    db
      .prepare(
        `INSERT INTO user_location_scopes (
           scope_id, user_id, work_location_id, valid_from, valid_until, status,
           granted_by, reason_code, version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, NULL, 'ACTIVE', ?, ?, 1, ?, ?)`
      )
      .bind(scopeId, userId, workLocationId, validFrom, grantedBy, reasonCode, now, now),
    auditInsert(db, {
      actor: { ...actor, userId: actor.userId, role: actor.role },
      actionCode: "USER_LOCATION_SCOPE_GRANTED",
      entityId: userId,
      reasonText: reasonText ?? null,
      correlationId,
      metadata: { scopeId, workLocationId, reasonCode },
      now
    })
  ];
}

export async function createUser(db, input, actor, correlationId) {
  await validateLocationIdsExist(db, input.workLocationIds);
  const now = nowUtcMs();
  const userId = generateId("usr");
  const statements = [
    db
      .prepare(
        `INSERT INTO users (
           user_id, username, auth_subject, employee_number, display_name, role, status,
           profile_photo_ref, position_title, join_date, version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .bind(
        userId,
        input.username,
        `local:${userId}`,
        input.employeeNumber ?? null,
        input.displayName,
        input.role,
        input.status,
        input.profilePhotoRef ?? null,
        input.positionTitle ?? null,
        input.joinDate ?? null,
        now,
        now
      ),
    auditInsert(db, {
      actor,
      actionCode: "USER_CREATED",
      entityId: userId,
      priorVersion: null,
      newVersion: 1,
      reasonText: input.reason ?? null,
      correlationId,
      metadata: { username: input.username, role: input.role, status: input.status },
      now
    })
  ];
  for (const workLocationId of input.workLocationIds) {
    statements.push(
      ...scopeInsertStatement(db, {
        scopeId: generateId("scope"),
        userId,
        workLocationId,
        validFrom: now,
        grantedBy: actor.userId,
        reasonCode: "ADMIN_ASSIGNMENT",
        now,
        actor,
        correlationId,
        reasonText: input.reason ?? null
      })
    );
  }
  try {
    await db.batch(statements);
  } catch (err) {
    mapUserWriteError(err);
  }
  return getUserDetail(db, userId);
}

export async function updateUser(db, userId, input, actor, correlationId) {
  const existing = await getUserRowById(db, userId);
  if (!existing) throw new ApiError(404, ERROR_CODES.USER_NOT_FOUND, "User was not found.");

  if (actor.userId === userId && (input.role !== existing.role || input.status !== existing.status)) {
    throw new ApiError(
      403,
      ERROR_CODES.SELF_ROLE_CHANGE_FORBIDDEN,
      "Users cannot change their own role or account status."
    );
  }

  const removingSuperuser =
    existing.role === "SUPERUSER" && (input.role !== "SUPERUSER" || input.status !== "ACTIVE");
  if (removingSuperuser) {
    const other = await db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM users WHERE role = 'SUPERUSER' AND status = 'ACTIVE' AND user_id <> ?`
      )
      .bind(userId)
      .first();
    if (Number(other?.cnt ?? 0) < 1) {
      throw new ApiError(
        409,
        ERROR_CODES.LAST_SUPERUSER_FORBIDDEN,
        "At least one ACTIVE Superuser account must remain."
      );
    }
  }

  const now = nowUtcMs();
  const nextVersion = existing.version + 1;
  const statusChangedToInactive = input.status !== "ACTIVE" && existing.status === "ACTIVE";
  const statements = [
    db
      .prepare(
        `UPDATE users
         SET display_name = ?, employee_number = ?, position_title = ?, join_date = ?,
             profile_photo_ref = ?, role = ?, status = ?, version = version + 1, updated_at = ?
         WHERE user_id = ? AND version = ?`
      )
      .bind(
        input.displayName,
        input.employeeNumber ?? null,
        input.positionTitle ?? null,
        input.joinDate ?? null,
        input.profilePhotoRef ?? null,
        input.role,
        input.status,
        now,
        userId,
        input.expectedVersion
      ),
    db
      .prepare(
        `INSERT INTO audit_events (
           audit_event_id, actor_user_id, actor_role, action_code,
           entity_type, entity_id, prior_version, new_version,
           reason_text, correlation_id, source, metadata_json, occurred_at
         )
         SELECT ?, ?, ?, ?, 'USER', ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM users WHERE user_id = ? AND version = ?)`
      )
      .bind(
        generateId("aud"),
        actor.userId,
        actor.role,
        input.status !== existing.status ? "USER_STATUS_CHANGED" : "USER_UPDATED",
        userId,
        existing.version,
        nextVersion,
        input.reason ?? null,
        correlationId,
        actor.authSource ?? "LOCAL_CREDENTIAL_SESSION",
        JSON.stringify({
          previousRole: existing.role,
          newRole: input.role,
          previousStatus: existing.status,
          newStatus: input.status
        }),
        now,
        userId,
        nextVersion
      )
  ];
  if (statusChangedToInactive) {
    statements.push(
      db
        .prepare(
          `UPDATE user_sessions SET revoked_at = ?, revoke_reason = 'ACCOUNT_DISABLED'
           WHERE user_id = ? AND revoked_at IS NULL
             AND EXISTS (SELECT 1 FROM users WHERE user_id = ? AND version = ? AND status <> 'ACTIVE')`
        )
        .bind(now, userId, userId, nextVersion)
    );
  }

  let results;
  try {
    results = await db.batch(statements);
  } catch (err) {
    mapUserWriteError(err);
  }
  if (Number(results?.[0]?.meta?.changes ?? 0) !== 1) {
    throw new ApiError(409, ERROR_CODES.STALE_VERSION, "This user was modified by another request. Reload and try again.");
  }
  return getUserDetail(db, userId);
}

export async function setUserLocationScopes(db, userId, input, actor, correlationId) {
  const user = await getUserRowById(db, userId);
  if (!user) throw new ApiError(404, ERROR_CODES.USER_NOT_FOUND, "User was not found.");
  await validateLocationIdsExist(db, input.workLocationIds);

  const activeRes = await db
    .prepare(`SELECT * FROM user_location_scopes WHERE user_id = ? AND status = 'ACTIVE'`)
    .bind(userId)
    .all();
  const active = activeRes.results ?? [];
  const requested = new Set(input.workLocationIds);
  const activeByLocation = new Map(active.map((s) => [s.work_location_id, s]));
  const toAdd = input.workLocationIds.filter((id) => !activeByLocation.has(id));
  const toRemove = active.filter((s) => !requested.has(s.work_location_id));

  const now = nowUtcMs();
  const statements = [];
  for (const scope of toRemove) {
    statements.push(
      db
        .prepare(
          `UPDATE user_location_scopes
           SET status = 'INACTIVE',
               valid_until = CASE WHEN ? > valid_from THEN ? ELSE valid_from + 1 END,
               version = version + 1, updated_at = ?
           WHERE scope_id = ? AND status = 'ACTIVE'`
        )
        .bind(now, now, now, scope.scope_id),
      auditInsert(db, {
        actor,
        actionCode: "USER_LOCATION_SCOPE_REVOKED",
        entityId: userId,
        reasonText: input.reason ?? null,
        correlationId,
        metadata: { scopeId: scope.scope_id, workLocationId: scope.work_location_id },
        now
      })
    );
  }
  for (const workLocationId of toAdd) {
    statements.push(
      ...scopeInsertStatement(db, {
        scopeId: generateId("scope"),
        userId,
        workLocationId,
        validFrom: now,
        grantedBy: actor.userId,
        reasonCode: "ADMIN_ASSIGNMENT",
        now,
        actor,
        correlationId,
        reasonText: input.reason ?? null
      })
    );
  }
  if (statements.length > 0) {
    try {
      await db.batch(statements);
    } catch (err) {
      mapUserWriteError(err);
    }
  }
  return getUserDetail(db, userId);
}

export async function issueActivationCode(db, userId, actor, correlationId) {
  const user = await getUserRowById(db, userId);
  if (!user) throw new ApiError(404, ERROR_CODES.USER_NOT_FOUND, "User was not found.");
  if (user.status !== "ACTIVE") {
    throw new ApiError(409, ERROR_CODES.ACCOUNT_INACTIVE, "Activation codes can be issued only for ACTIVE accounts.");
  }
  const now = nowUtcMs();
  const expiresAt = now + ACTIVATION_CODE_TTL_MS;
  const rawBytes = new Uint8Array(10);
  crypto.getRandomValues(rawBytes);
  const hex = [...rawBytes].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  const activationCode = hex.match(/.{4}/g).join("-");
  const codeHash = await sha256Hex(activationCode);
  await db.batch([
    db
      .prepare(`UPDATE user_activation_codes SET used_at = ? WHERE user_id = ? AND used_at IS NULL`)
      .bind(now, userId),
    db
      .prepare(
        `INSERT INTO user_activation_codes (code_id, user_id, code_hash, expires_at, used_at, created_by, created_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?)`
      )
      .bind(generateId("act"), userId, codeHash, expiresAt, actor.userId, now),
    auditInsert(db, {
      actor,
      actionCode: "USER_ACTIVATION_CODE_ISSUED",
      entityId: userId,
      reasonText: "Activation code issued",
      correlationId,
      metadata: { expiresAt },
      now
    })
  ]);
  return { activationCode, expiresAt, userId };
}

export async function activateAccount(db, { username, activationCode, newPassword }) {
  const user = await db.prepare(`SELECT * FROM users WHERE username = ?`).bind(username).first();
  if (!user || user.status !== "ACTIVE") {
    throw new ApiError(400, ERROR_CODES.ACTIVATION_CODE_INVALID, "Activation code is invalid.");
  }
  const codeHash = await sha256Hex(String(activationCode).trim().toUpperCase());
  const codeRow = await db
    .prepare(
      `SELECT * FROM user_activation_codes
       WHERE user_id = ? AND code_hash = ? AND used_at IS NULL
       ORDER BY created_at DESC LIMIT 1`
    )
    .bind(user.user_id, codeHash)
    .first();
  if (!codeRow) {
    throw new ApiError(400, ERROR_CODES.ACTIVATION_CODE_INVALID, "Activation code is invalid or already used.");
  }
  const now = nowUtcMs();
  if (Number(codeRow.expires_at) <= now) {
    throw new ApiError(400, ERROR_CODES.ACTIVATION_CODE_EXPIRED, "Activation code has expired.");
  }
  const passwordError = validatePassword(newPassword, user.username);
  if (passwordError) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Password validation failed.", { newPassword: passwordError });
  }
  const cred = await hashNewPassword(newPassword);
  // Consume the activation code first. The code UPDATE is guarded by used_at IS NULL, so in a
  // concurrent activation only one request can change 1 row. The credential upsert and the audit
  // insert use SELECT ... WHERE changes() = 1, so a losing request writes nothing and the batch
  // commits no credential or audit change before the post-batch error is thrown.
  const results = await db.batch([
    db
      .prepare(
        `UPDATE user_activation_codes SET used_at = ?
         WHERE code_id = ? AND user_id = ? AND used_at IS NULL AND expires_at > ?`
      )
      .bind(now, codeRow.code_id, user.user_id, now),
    db
      .prepare(
        `INSERT INTO user_credentials (
           user_id, password_hash, password_salt, password_iterations, password_changed_at, created_at, updated_at
         )
         SELECT ?, ?, ?, ?, ?, ?, ?
         WHERE changes() = 1
         ON CONFLICT(user_id) DO UPDATE SET
           password_hash = excluded.password_hash,
           password_salt = excluded.password_salt,
           password_iterations = excluded.password_iterations,
           password_changed_at = excluded.password_changed_at,
           updated_at = excluded.updated_at`
      )
      .bind(user.user_id, cred.passwordHash, cred.passwordSalt, cred.passwordIterations, now, now, now),
    db
      .prepare(
        `INSERT INTO audit_events (
           audit_event_id, actor_user_id, actor_role, action_code,
           entity_type, entity_id, prior_version, new_version,
           reason_text, correlation_id, source, metadata_json, occurred_at
         )
         SELECT ?, ?, ?, 'ACCOUNT_ACTIVATED', 'USER', ?, NULL, ?, NULL, NULL, 'LOCAL_CREDENTIAL_SESSION', NULL, ?
         WHERE changes() = 1`
      )
      .bind(generateId("aud"), user.user_id, user.role, user.user_id, user.version, now)
  ]);
  if (Number(results?.[0]?.meta?.changes ?? 0) !== 1) {
    throw new ApiError(400, ERROR_CODES.ACTIVATION_CODE_INVALID, "Activation code is invalid or already used.");
  }
  return { userId: user.user_id, username: user.username, displayName: user.display_name, role: user.role };
}

export async function changePassword(db, identity, currentPassword, newPassword) {
  if (identity.authSource !== "SESSION" || !identity.sessionId) {
    throw new ApiError(400, ERROR_CODES.CURRENT_PASSWORD_INVALID, "Password change requires an active signed-in session.");
  }
  const cred = await db
    .prepare(`SELECT * FROM user_credentials WHERE user_id = ?`)
    .bind(identity.userId)
    .first();
  if (!cred) {
    throw new ApiError(400, ERROR_CODES.CURRENT_PASSWORD_INVALID, "Current password is invalid.");
  }
  const ok = await verifyPassword(
    currentPassword,
    cred.password_salt,
    cred.password_hash,
    cred.password_iterations
  );
  if (!ok) {
    throw new ApiError(400, ERROR_CODES.CURRENT_PASSWORD_INVALID, "Current password is invalid.", {
      currentPassword: "Current password is incorrect."
    });
  }
  const passwordError = validatePassword(newPassword, identity.username);
  if (passwordError) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Password validation failed.", { newPassword: passwordError });
  }
  const now = nowUtcMs();
  const next = await hashNewPassword(newPassword);
  await db.batch([
    db
      .prepare(
        `UPDATE user_credentials
         SET password_hash = ?, password_salt = ?, password_iterations = ?, password_changed_at = ?, updated_at = ?
         WHERE user_id = ?`
      )
      .bind(next.passwordHash, next.passwordSalt, next.passwordIterations, now, now, identity.userId),
    db
      .prepare(
        `UPDATE user_sessions SET revoked_at = ?, revoke_reason = 'PASSWORD_CHANGED'
         WHERE user_id = ? AND revoked_at IS NULL AND session_id <> ?`
      )
      .bind(now, identity.userId, identity.sessionId),
    auditInsert(db, {
      actor: identity,
      actionCode: "USER_PASSWORD_CHANGED",
      entityId: identity.userId,
      reasonText: null,
      correlationId: null,
      metadata: null,
      now
    })
  ]);
  return { ok: true };
}

export async function bootstrapSuperuser(db, { username, password, displayName }) {
  const countRow = await db.prepare(`SELECT COUNT(*) AS cnt FROM users`).first();
  if (Number(countRow?.cnt ?? 0) > 0) {
    throw new ApiError(409, ERROR_CODES.BOOTSTRAP_ALREADY_DONE, "Bootstrap is available only when no users exist.");
  }
  const passwordError = validatePassword(password, username);
  if (passwordError) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Password validation failed.", { newPassword: passwordError });
  }
  const now = nowUtcMs();
  const userId = generateId("usr");
  const cred = await hashNewPassword(password);
  await db.batch([
    db
      .prepare(
        `INSERT INTO users (
           user_id, username, auth_subject, employee_number, display_name, role, status,
           profile_photo_ref, position_title, join_date, version, created_at, updated_at
         ) VALUES (?, ?, ?, NULL, ?, 'SUPERUSER', 'ACTIVE', NULL, NULL, NULL, 1, ?, ?)`
      )
      .bind(userId, username, `local:${userId}`, displayName || "Initial Superuser", now, now),
    db
      .prepare(
        `INSERT INTO user_credentials (
           user_id, password_hash, password_salt, password_iterations, password_changed_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(userId, cred.passwordHash, cred.passwordSalt, cred.passwordIterations, now, now, now),
    auditInsert(db, {
      actor: { userId, role: "SUPERUSER", authSource: "LOCAL_CREDENTIAL_SESSION" },
      actionCode: "BOOTSTRAP_SUPERUSER_CREATED",
      entityId: userId,
      newVersion: 1,
      reasonText: "Local development bootstrap",
      correlationId: null,
      metadata: { username },
      now
    })
  ]);
  return { userId, username, role: "SUPERUSER", status: "ACTIVE" };
}

export async function findUserByUsername(db, username) {
  return db
    .prepare(
      `SELECT u.*, c.password_hash, c.password_salt, c.password_iterations
       FROM users u
       LEFT JOIN user_credentials c ON c.user_id = u.user_id
       WHERE u.username = ?`
    )
    .bind(username)
    .first();
}

export async function getLoginLock(db, limitKey) {
  return db.prepare(`SELECT * FROM login_rate_limits WHERE limit_key = ?`).bind(limitKey).first();
}

export async function recordLoginFailure(db, limitKey) {
  const now = nowUtcMs();
  const row = await getLoginLock(db, limitKey);
  const withinWindow = row && now - Number(row.window_started_at) < LOGIN_WINDOW_MS;
  const windowStart = withinWindow ? Number(row.window_started_at) : now;
  const failedCount = withinWindow ? Number(row.failed_count) + 1 : 1;
  const lockedUntil = failedCount >= LOGIN_MAX_FAILURES ? now + LOGIN_LOCK_MS : null;
  await db
    .prepare(
      `INSERT INTO login_rate_limits (limit_key, failed_count, window_started_at, locked_until, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(limit_key) DO UPDATE SET
         failed_count = excluded.failed_count,
         window_started_at = excluded.window_started_at,
         locked_until = excluded.locked_until,
         updated_at = excluded.updated_at`
    )
    .bind(limitKey, failedCount, windowStart, lockedUntil, now)
    .run();
}

export async function clearLoginFailures(db, limitKey) {
  await db.prepare(`DELETE FROM login_rate_limits WHERE limit_key = ?`).bind(limitKey).run();
}

export async function listActiveSupervisorsFromDb(db) {
  const res = await db
    .prepare(
      `SELECT user_id, display_name, role FROM users
       WHERE role = 'SUPERVISOR' AND status = 'ACTIVE'
       ORDER BY display_name COLLATE NOCASE ASC LIMIT 100`
    )
    .all();
  return (res.results ?? []).map((r) => ({
    userId: r.user_id,
    displayName: r.display_name,
    role: r.role
  }));
}
