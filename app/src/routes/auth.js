import {
  getAuthMode,
  getBatchCapabilities,
  getTicketCapabilities,
  requireAuthenticated
} from "../auth/authorization.js";
import {
  buildClearSessionCookie,
  buildSessionCookie,
  createSession,
  extractSessionToken,
  isSecureRequest,
  revokeSessionByToken
} from "../auth/session.js";
import { verifyPassword } from "../auth/password.js";
import {
  activateAccount,
  bootstrapSuperuser,
  changePassword,
  clearLoginFailures,
  findUserByUsername,
  getLoginLock,
  getUserDetail,
  recordLoginFailure
} from "../db/user-repository.js";
import { ApiError, ERROR_CODES } from "../lib/errors.js";
import { generateId, nowUtcMs } from "../lib/ids.js";
import { jsonResponse, readJsonBody } from "../lib/response.js";
import {
  validateActivationPayload,
  validateChangePasswordPayload,
  validateLoginPayload,
  validatePassword
} from "../lib/user-validation.js";

const LOGIN_WINDOW_MS = 15 * 60 * 1000;

function clientIp(request) {
  return request.headers.get("CF-Connecting-IP")?.trim() || null;
}

function userLimitKeys(username, request) {
  const keys = [`login:user:${username.toLowerCase()}`];
  const ip = clientIp(request);
  if (ip) keys.push(`login:ip:${ip}`);
  return keys;
}

async function assertNotLocked(db, keys) {
  const now = nowUtcMs();
  for (const key of keys) {
    const row = await getLoginLock(db, key);
    if (!row) continue;
    if (row.locked_until && Number(row.locked_until) > now) {
      throw new ApiError(
        429,
        ERROR_CODES.TOO_MANY_ATTEMPTS,
        "Too many failed login attempts. Try again later."
      );
    }
    if (!row.locked_until && now - Number(row.window_started_at) > LOGIN_WINDOW_MS) {
      // Stale window; treated as no active failures.
    }
  }
}

function buildLoginResponse(db, detail) {
  const identity = {
    userId: detail.userId,
    username: detail.username,
    displayName: detail.displayName,
    role: detail.role,
    status: detail.status,
    authSource: "SESSION"
  };
  return {
    authenticated: true,
    user: {
      userId: detail.userId,
      username: detail.username,
      displayName: detail.displayName,
      role: detail.role,
      status: detail.status,
      employeeNumber: detail.employeeNumber,
      positionTitle: detail.positionTitle,
      joinDate: detail.joinDate,
      profilePhotoRef: detail.profilePhotoRef,
      version: detail.version,
      assignedLocations: detail.locationScopes.map((s) => ({
        workLocationId: s.workLocationId,
        locationCode: s.locationCode,
        locationName: s.locationName,
        customerId: s.customerId
      }))
    },
    canManageMasterData: detail.role === "SUPERUSER",
    canManageUsers: detail.role === "SUPERUSER",
    ticketCapabilities: getTicketCapabilities(identity),
    batchCapabilities: getBatchCapabilities(identity)
  };
}

async function auditAuthEvent(db, { actorUserId, actorRole, actionCode, entityId, reason = null, metadata = null }) {
  await db
    .prepare(
      `INSERT INTO audit_events (
         audit_event_id, actor_user_id, actor_role, action_code,
         entity_type, entity_id, prior_version, new_version,
         reason_text, correlation_id, source, metadata_json, occurred_at
       ) VALUES (?, ?, ?, ?, 'USER', ?, NULL, NULL, ?, NULL, 'LOCAL_CREDENTIAL_SESSION', ?, ?)`
    )
    .bind(
      generateId("aud"),
      actorUserId,
      actorRole,
      actionCode,
      entityId,
      reason,
      metadata ? JSON.stringify(metadata) : null,
      nowUtcMs()
    )
    .run();
}

export async function handleLogin(request, env, correlationId) {
  const body = await readJsonBody(request);
  const input = validateLoginPayload(body);
  const keys = userLimitKeys(input.username, request);
  await assertNotLocked(env.DB, keys);

  const user = await findUserByUsername(env.DB, input.username);
  if (!user) {
    // Equalize PBKDF2 work for unknown usernames to reduce timing-based account enumeration.
    await verifyPassword(input.password, "AAAAAAAAAAAAAAAAAAAAAA==", "0".repeat(64), 100000);
    for (const key of keys) await recordLoginFailure(env.DB, key);
    throw new ApiError(401, ERROR_CODES.INVALID_CREDENTIALS, "Invalid username or password.");
  }
  if (!user.password_hash) {
    await verifyPassword(input.password, "AAAAAAAAAAAAAAAAAAAAAA==", "0".repeat(64), 100000);
    for (const key of keys) await recordLoginFailure(env.DB, key);
    throw new ApiError(403, ERROR_CODES.ACCOUNT_NOT_ACTIVATED, "Account has not been activated yet.");
  }
  const passwordOk = await verifyPassword(
    input.password,
    user.password_salt,
    user.password_hash,
    user.password_iterations
  );
  if (!passwordOk) {
    for (const key of keys) await recordLoginFailure(env.DB, key);
    throw new ApiError(401, ERROR_CODES.INVALID_CREDENTIALS, "Invalid username or password.");
  }
  if (user.status !== "ACTIVE") {
    throw new ApiError(403, ERROR_CODES.ACCOUNT_INACTIVE, "Account is inactive or suspended.");
  }

  for (const key of keys) await clearLoginFailures(env.DB, key);
  const session = await createSession(env.DB, user.user_id);
  await auditAuthEvent(env.DB, {
    actorUserId: user.user_id,
    actorRole: user.role,
    actionCode: "USER_LOGGED_IN",
    entityId: user.user_id
  });
  const detail = await getUserDetail(env.DB, user.user_id);
  const payload = {
    ...buildLoginResponse(env.DB, detail),
    expiresAt: session.expiresAt
  };
  const cookie = buildSessionCookie(session.token, {
    maxAgeSeconds: Math.floor((session.expiresAt - nowUtcMs()) / 1000),
    secure: isSecureRequest(request)
  });
  return jsonResponse(payload, 200, correlationId, { "Set-Cookie": cookie });
}

export async function handleLogout(request, env, correlationId) {
  const token = extractSessionToken(request);
  let actor = null;
  if (token) {
    const { resolveSessionIdentity } = await import("../auth/session.js");
    actor = await resolveSessionIdentity(env.DB, token);
    await revokeSessionByToken(env.DB, token, "LOGOUT");
    if (actor) {
      await auditAuthEvent(env.DB, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: "USER_LOGGED_OUT",
        entityId: actor.userId
      });
    }
  }
  const cookie = buildClearSessionCookie({ secure: isSecureRequest(request) });
  return jsonResponse({ ok: true, authenticated: false }, 200, correlationId, { "Set-Cookie": cookie });
}

export async function handleActivateAccount(request, env, correlationId) {
  const body = await readJsonBody(request);
  const input = validateActivationPayload(body);
  const result = await activateAccount(env.DB, input);
  return jsonResponse({ data: result }, 200, correlationId);
}

export async function handleChangePassword(request, env, correlationId, authAdapter) {
  const identity = await requireAuthenticated(request, env, authAdapter);
  const body = await readJsonBody(request);
  const input = validateChangePasswordPayload(body);
  const result = await changePassword(env.DB, identity, input.currentPassword, input.newPassword);
  return jsonResponse(result, 200, correlationId);
}

/**
 * Development-only local bootstrap: creates the first Superuser only when no users exist.
 * Rejected unless ENVIRONMENT=development and the dev adapter is explicitly enabled.
 */
export async function handleBootstrapSuperuser(request, env, correlationId) {
  const mode = getAuthMode(env);
  if (mode !== "DEV_ADAPTER_NON_PRODUCTION") {
    throw new ApiError(
      403,
      ERROR_CODES.FORBIDDEN,
      "Local Superuser bootstrap is available only in explicit development mode."
    );
  }
  const body = await readJsonBody(request);
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "Initial Superuser";
  if (!/^[A-Za-z0-9][A-Za-z0-9._@-]{2,79}$/.test(username)) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Username is invalid.");
  }
  const passwordError = validatePassword(password, username);
  if (passwordError) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Password validation failed.", { newPassword: passwordError });
  }
  const user = await bootstrapSuperuser(env.DB, { username, password, displayName });
  return jsonResponse({ data: user }, 201, correlationId);
}

export async function handleGetSession(request, env, correlationId, authAdapter) {
  const identity = await requireAuthenticated(request, env, authAdapter);
  const detail = await getUserDetail(env.DB, identity.userId);
  if (!detail) {
    throw new ApiError(401, ERROR_CODES.UNAUTHENTICATED, "Authentication required.");
  }
  return jsonResponse(buildLoginResponse(env.DB, detail), 200, correlationId);
}
