import { requireAuthenticated, requireSuperuser } from "../auth/authorization.js";
import {
  createUser,
  getUserDetail,
  getUserRowById,
  issueActivationCode,
  listUsers,
  setUserLocationScopes,
  updateUser
} from "../db/user-repository.js";
import { ApiError, ERROR_CODES } from "../lib/errors.js";
import { jsonResponse, readJsonBody } from "../lib/response.js";
import {
  USER_ROLES,
  USER_STATUSES,
  validateCreateUser,
  validateUpdateUser,
  validateWorkLocationScopePayload
} from "../lib/user-validation.js";

async function requireAdminActor(request, env, authAdapter) {
  const actor = await requireAuthenticated(request, env, authAdapter);
  requireSuperuser(actor);
  return actor;
}

function assertNoDuplicateOrUnknownParams(url, allowed) {
  const seen = new Set();
  for (const key of url.searchParams.keys()) {
    if (!allowed.has(key)) {
      throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, `Unsupported query parameter: ${key}.`);
    }
    if (seen.has(key)) {
      throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, `Duplicate query parameter: ${key}.`);
    }
    seen.add(key);
  }
}

export async function handleListUsers(request, env, url, correlationId, authAdapter) {
  await requireAdminActor(request, env, authAdapter);
  assertNoDuplicateOrUnknownParams(url, new Set(["q", "status", "role", "limit", "offset"]));
  const search = url.searchParams.get("q") ?? "";
  const status = (url.searchParams.get("status") ?? "ALL").trim().toUpperCase();
  if (!["ALL", ...USER_STATUSES].includes(status)) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "status must be ALL, ACTIVE, INACTIVE, or SUSPENDED.");
  }
  const role = (url.searchParams.get("role") ?? "ALL").trim().toUpperCase();
  if (!["ALL", ...USER_ROLES].includes(role)) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "role is not valid.");
  }
  const limitRaw = url.searchParams.get("limit");
  const offsetRaw = url.searchParams.get("offset");
  const limit = limitRaw === null ? 50 : Number(limitRaw);
  const offset = offsetRaw === null ? 0 : Number(offsetRaw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "limit must be an integer between 1 and 100.");
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "offset must be a non-negative integer.");
  }
  const result = await listUsers(env.DB, { search, status, role, limit, offset });
  return jsonResponse(result, 200, correlationId);
}

export async function handleCreateUser(request, env, correlationId, authAdapter) {
  const actor = await requireAdminActor(request, env, authAdapter);
  const body = await readJsonBody(request);
  const input = validateCreateUser(body);
  const created = await createUser(env.DB, input, actor, correlationId);
  return jsonResponse({ data: created }, 201, correlationId);
}

export async function handleGetUser(request, env, userId, correlationId, authAdapter) {
  await requireAdminActor(request, env, authAdapter);
  const user = await getUserDetail(env.DB, userId);
  if (!user) throw new ApiError(404, ERROR_CODES.USER_NOT_FOUND, "User was not found.");
  return jsonResponse({ data: user }, 200, correlationId);
}

export async function handleUpdateUser(request, env, userId, correlationId, authAdapter) {
  const actor = await requireAdminActor(request, env, authAdapter);
  const existing = await getUserRowById(env.DB, userId);
  if (!existing) throw new ApiError(404, ERROR_CODES.USER_NOT_FOUND, "User was not found.");
  const body = await readJsonBody(request);
  const input = validateUpdateUser(body, existing);
  const updated = await updateUser(env.DB, userId, input, actor, correlationId);
  return jsonResponse({ data: updated }, 200, correlationId);
}

export async function handleSetUserLocationScopes(request, env, userId, correlationId, authAdapter) {
  const actor = await requireAdminActor(request, env, authAdapter);
  const body = await readJsonBody(request);
  const input = validateWorkLocationScopePayload(body);
  const updated = await setUserLocationScopes(env.DB, userId, input, actor, correlationId);
  return jsonResponse({ data: updated }, 200, correlationId);
}

export async function handleIssueActivationCode(request, env, userId, correlationId, authAdapter) {
  const actor = await requireAdminActor(request, env, authAdapter);
  // Body is optional; reject unexpected non-empty body fields.
  const text = await request.text();
  if (text.trim()) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new ApiError(400, ERROR_CODES.INVALID_JSON, "Request body must be valid JSON.");
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && Object.keys(parsed).length > 0) {
      throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "This endpoint takes no body fields.");
    }
  }
  const result = await issueActivationCode(env.DB, userId, actor, correlationId);
  return jsonResponse({ data: result }, 200, correlationId);
}

export async function handleDeleteUser() {
  throw new ApiError(
    405,
    ERROR_CODES.USER_HARD_DELETE_FORBIDDEN,
    "Users with account history cannot be hard-deleted. Deactivate the account instead."
  );
}
