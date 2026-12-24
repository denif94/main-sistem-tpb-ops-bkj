import { ApiError, ERROR_CODES } from "../lib/errors.js";

/**
 * Canonical application roles from PRD v2.0 & Permission Matrix v2.0.
 */
export const ROLES = Object.freeze({
  TECHNICIAN: "TECHNICIAN",
  SUPERVISOR: "SUPERVISOR",
  MANAGER: "MANAGER",
  SUPERUSER: "SUPERUSER"
});

const VALID_ROLE_SET = new Set(Object.values(ROLES));

/**
 * Checks whether the development-only identity adapter is explicitly opted in.
 * IMPORTANT SECURITY RULE:
 *   - Disabled by default (ALLOW_DEV_AUTH_ADAPTER must equal exact string "true").
 *   - Strictly rejected whenever ENVIRONMENT === "production".
 *   - Only allowed when ENVIRONMENT === "development".
 *   - Does NOT provide production authentication or security.
 */
export function getAuthMode(env) {
  const environment = String(env?.ENVIRONMENT ?? "production").trim().toLowerCase();
  const allowDev = String(env?.ALLOW_DEV_AUTH_ADAPTER ?? "false").trim().toLowerCase() === "true";

  if (allowDev && environment !== "development") {
    throw new ApiError(
      500,
      ERROR_CODES.AUTH_CONFIG_INVALID,
      "Development authentication adapter is forbidden outside explicit development mode."
    );
  }

  if (allowDev && environment === "development") {
    return "DEV_ADAPTER_NON_PRODUCTION";
  }

  return "UNCONFIGURED_FAIL_CLOSED";
}

/**
 * Default isolated AuthorizationAdapter.
 * Production authentication provider is NOT yet approved/configured (Firebase Auth Spark
 * remains an unapproved candidate only).
 *
 * When a production identity provider is approved in a future task, swap this adapter
 * without changing route/business logic.
 */
export const defaultAuthAdapter = {
  async resolveIdentity(request, env) {
    const mode = getAuthMode(env);

    if (mode !== "DEV_ADAPTER_NON_PRODUCTION") {
      // Fail-closed: never trust client-supplied identity headers when dev adapter is disabled.
      return null;
    }

    const rawUserId = request.headers.get("X-Dev-User-Id")?.trim();
    const rawRole = request.headers.get("X-Dev-User-Role")?.trim().toUpperCase();
    const rawDisplayName = request.headers.get("X-Dev-User-Name")?.trim();

    if (!rawUserId || !rawRole) {
      return null;
    }
    if (!VALID_ROLE_SET.has(rawRole)) {
      throw new ApiError(
        401,
        ERROR_CODES.UNAUTHENTICATED,
        "Invalid development role header."
      );
    }

    return {
      userId: rawUserId.slice(0, 80),
      displayName: (rawDisplayName || `Dev ${rawRole}`).slice(0, 100),
      role: rawRole,
      status: "ACTIVE",
      authSource: "DEV_ADAPTER_NON_PRODUCTION"
    };
  }
};

/**
 * Ensures the request has a valid, active authenticated identity.
 */
export async function requireAuthenticated(request, env, authAdapter = defaultAuthAdapter) {
  const identity = await authAdapter.resolveIdentity(request, env);
  if (!identity) {
    throw new ApiError(
      401,
      ERROR_CODES.UNAUTHENTICATED,
      "Authentication required. No approved production identity provider is configured, and the development identity adapter is disabled by default."
    );
  }
  if (identity.status !== "ACTIVE" || !VALID_ROLE_SET.has(identity.role)) {
    throw new ApiError(403, ERROR_CODES.FORBIDDEN, "Account is not authorized.");
  }
  return identity;
}

/**
 * Enforces Master Data management permission (Superuser only per Permission Matrix v2.0).
 * Technician, Supervisor, and Manager are strictly rejected server-side.
 */
export function requireMasterDataWrite(identity) {
  if (!identity || identity.role !== ROLES.SUPERUSER) {
    throw new ApiError(
      403,
      ERROR_CODES.FORBIDDEN,
      "Only Superuser accounts are authorized to create or modify Customer Master and Work Location records."
    );
  }
}

export function canManageMasterData(identity) {
  return Boolean(identity && identity.status === "ACTIVE" && identity.role === ROLES.SUPERUSER);
}

/**
 * Ticket capability summary per Final Decisions v1.0 section 6.
 * Only a summary for UI visibility; every route enforces its own guards server-side.
 */
export function getTicketCapabilities(identity) {
  const active = Boolean(identity && identity.status === "ACTIVE" && VALID_ROLE_SET.has(identity.role));
  if (!active) {
    return {
      canCreateTicket: false,
      canClaimTicket: false,
      canExecuteTicket: false,
      canVerifyTicket: false,
      canCancelTicket: false,
      canRequestCancellation: false
    };
  }
  const isManager = identity.role === ROLES.MANAGER;
  return {
    canCreateTicket: true,
    canClaimTicket: !isManager,
    canExecuteTicket: !isManager,
    canVerifyTicket: identity.role === ROLES.SUPERVISOR,
    canCancelTicket: identity.role === ROLES.SUPERUSER,
    canRequestCancellation: true
  };
}

export function isFieldExecutionRole(identity) {
  return Boolean(
    identity &&
      identity.status === "ACTIVE" &&
      [ROLES.TECHNICIAN, ROLES.SUPERVISOR, ROLES.SUPERUSER].includes(identity.role)
  );
}

/**
 * Mobilization Batch capability summary per Final Decisions v1.0 section 6.
 * Only a summary for UI visibility; routes and repository enforce guards server-side.
 * Relation-based permissions (Batch PIC) are evaluated against each Batch record.
 */
export function getBatchCapabilities(identity) {
  const active = Boolean(identity && identity.status === "ACTIVE" && VALID_ROLE_SET.has(identity.role));
  if (!active) {
    return {
      canViewBatches: false,
      canCreateBatch: false,
      canModifyBatch: false,
      canStartBatch: false,
      canCloseBatch: false,
      canCancelBatch: false,
      canReassignPic: false
    };
  }
  const isManager = identity.role === ROLES.MANAGER;
  return {
    canViewBatches: true,
    canCreateBatch: !isManager,
    canModifyBatch: !isManager,
    canStartBatch: !isManager,
    canCloseBatch: !isManager,
    canCancelBatch: identity.role === ROLES.SUPERUSER,
    canReassignPic: identity.role === ROLES.SUPERVISOR || identity.role === ROLES.SUPERUSER
  };
}
