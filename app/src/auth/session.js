import { generateId, nowUtcMs } from "../lib/ids.js";
import { generateOpaqueToken, sha256Hex } from "./password.js";

export const SESSION_COOKIE_NAME = "pttpb_session";
export const SESSION_ABSOLUTE_MS = 8 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = 30 * 60 * 1000;

export function parseCookies(header) {
  const out = {};
  const raw = String(header ?? "");
  if (!raw) return out;
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

export function extractSessionToken(request) {
  const authHeader = request.headers.get("Authorization")?.trim();
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (token) return token;
  }
  const cookies = parseCookies(request.headers.get("Cookie"));
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  return cookieToken || null;
}

export function buildSessionCookie(token, { maxAgeSeconds, secure }) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function buildClearSessionCookie({ secure }) {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    "Max-Age=0"
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function isSecureRequest(request) {
  try {
    const url = new URL(request.url);
    return url.protocol === "https:";
  } catch {
    return true;
  }
}

export async function createSession(db, userId) {
  const now = nowUtcMs();
  const token = generateOpaqueToken(32);
  const tokenHash = await sha256Hex(token);
  const sessionId = generateId("sess");
  const expiresAt = now + SESSION_ABSOLUTE_MS;
  const idleExpiresAt = now + SESSION_IDLE_MS;
  await db
    .prepare(
      `INSERT INTO user_sessions (
         session_id, user_id, token_hash, created_at, last_seen_at, expires_at, idle_expires_at,
         revoked_at, revoke_reason
       ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)`
    )
    .bind(sessionId, userId, tokenHash, now, now, expiresAt, idleExpiresAt)
    .run();
  return { sessionId, token, expiresAt, idleExpiresAt, createdAt: now };
}

export async function revokeSessionByToken(db, token, reason = "LOGOUT") {
  if (!token) return false;
  const tokenHash = await sha256Hex(token);
  const now = nowUtcMs();
  const res = await db
    .prepare(
      `UPDATE user_sessions
       SET revoked_at = ?, revoke_reason = ?
       WHERE token_hash = ? AND revoked_at IS NULL`
    )
    .bind(now, reason, tokenHash)
    .run();
  return Number(res?.meta?.changes ?? 0) > 0;
}

export async function revokeAllUserSessions(db, userId, reason, { exceptSessionId = null } = {}) {
  const now = nowUtcMs();
  if (exceptSessionId) {
    return db
      .prepare(
        `UPDATE user_sessions
         SET revoked_at = ?, revoke_reason = ?
         WHERE user_id = ? AND revoked_at IS NULL AND session_id <> ?`
      )
      .bind(now, reason, userId, exceptSessionId)
      .run();
  }
  return db
    .prepare(
      `UPDATE user_sessions SET revoked_at = ?, revoke_reason = ? WHERE user_id = ? AND revoked_at IS NULL`
    )
    .bind(now, reason, userId)
    .run();
}

/**
 * Resolves a session token to a trusted server-side identity with effective location scope.
 * Returns null for missing, revoked, expired, or idle-expired sessions.
 */
export async function resolveSessionIdentity(db, token) {
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT s.session_id, s.user_id, s.created_at AS session_created_at, s.last_seen_at,
              s.expires_at, s.idle_expires_at, s.revoked_at,
              u.username, u.display_name, u.role, u.status, u.employee_number,
              u.position_title, u.join_date, u.profile_photo_ref, u.auth_subject
       FROM user_sessions s
       INNER JOIN users u ON u.user_id = s.user_id
       WHERE s.token_hash = ?`
    )
    .bind(tokenHash)
    .first();
  if (!row) return null;
  const now = nowUtcMs();
  if (row.revoked_at !== null && row.revoked_at !== undefined) return null;
  if (Number(row.expires_at) <= now) return null;
  if (Number(row.idle_expires_at) <= now) return null;

  // Throttled session activity update to avoid a D1 write on every request.
  if (now - Number(row.last_seen_at) > 60 * 1000) {
    await db
      .prepare(`UPDATE user_sessions SET last_seen_at = ?, idle_expires_at = ? WHERE session_id = ? AND revoked_at IS NULL`)
      .bind(now, now + SESSION_IDLE_MS, row.session_id)
      .run();
  }

  const isSuperuser = row.role === "SUPERUSER";
  let locationRows = [];
  if (!isSuperuser) {
    const res = await db
      .prepare(
        `SELECT s.work_location_id, wl.customer_id, wl.location_code, wl.location_name
         FROM user_location_scopes s
         INNER JOIN work_locations wl ON wl.work_location_id = s.work_location_id
         WHERE s.user_id = ?
           AND s.status = 'ACTIVE'
           AND s.valid_from <= ?
           AND (s.valid_until IS NULL OR s.valid_until > ?)
         ORDER BY s.created_at ASC, s.scope_id ASC`
      )
      .bind(row.user_id, now, now)
      .all();
    locationRows = res.results ?? [];
  }
  const locationIds = [...new Set(locationRows.map((r) => r.work_location_id))];
  const customerIds = [...new Set(locationRows.map((r) => r.customer_id))];

  return {
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    status: row.status,
    authSource: "SESSION",
    sessionId: row.session_id,
    sessionExpiresAt: Number(row.expires_at),
    profilePhotoRef: row.profile_photo_ref ?? null,
    employeeNumber: row.employee_number ?? null,
    positionTitle: row.position_title ?? null,
    joinDate: row.join_date ?? null,
    scopeAll: isSuperuser,
    locationIds,
    customerIds,
    assignedLocations: locationRows.map((r) => ({
      workLocationId: r.work_location_id,
      customerId: r.customer_id,
      locationCode: r.location_code,
      locationName: r.location_name
    }))
  };
}
