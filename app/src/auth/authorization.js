import { ApiError, ERROR_CODES } from "../lib/errors.js";
import { resolveSessionIdentity, extractSessionToken } from "./session.js";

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
 * Authentication mode resolution.
 *   - Dev identity headers are allowed ONLY when ENVIRONMENT=development AND
 *     ALLOW_DEV_AUTH_ADAPTER=true. They are rejected in every other configuration.
 *   - Production/default uses application-owned D1 credentials and opaque sessions.
 *     There is no silent fallback to the development identity adapter.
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

  return "LOCAL_CREDENTIAL_SESSION";
}

/**
 * Default isolated AuthorizationAdapter.
 * 1. Resolves a trusted D1 session (opaque cookie or Bearer token) with server-side role/scope.
 * 2. In explicit development mode only, falls back to synthetic X-Dev-* headers.
 * Client-supplied roles or user IDs are never trusted in production.
 */
export const defaultAuthAdapter = {
  async resolveIdentity(request, env) {
    const mode = getAuthMode(env);

    // D1-backed sessions are available in every mode, including production.
    if (env?.DB) {
      const token = extractSessionToken(request);
      if (token) {
        const sessionIdentity = await resolveSessionIdentity(env.DB, token);
        if (sessionIdentity) return sessionIdentity;
      }
    }

    if (mode !== "DEV_ADAPTER_NON_PRODUCTION") {
      return null;
    }

    const rawUserId = request.headers.get("X-Dev-User-Id")?.trim();
    const rawRole = request.headers.get("X-Dev-User-Role")?.trim().toUpperCase();
    const rawDisplayName = request.headers.get("X-Dev-User-Name")?.trim();

    if (!rawUserId || !rawRole) {
      return null;
    }
    if (!VALID_ROLE_SET.has(rawRole)) {
      throw new ApiError(401, ERROR_CODES.UNAUTHENTICATED, "Invalid development role header.");
    }

    // Legacy dev adapter identities are not backed by the user directory and keep
    // the pre-Task-04 development read behaviour. This path is never active in production.
    return {
      userId: rawUserId.slice(0, 80),
      username: rawUserId.slice(0, 80),
      displayName: (rawDisplayName || `Dev ${rawRole}`).slice(0, 100),
      role: rawRole,
      status: "ACTIVE",
      authSource: "DEV_ADAPTER_NON_PRODUCTION",
      scopeAll: true,
      locationIds: [],
      customerIds: [],
      assignedLocations: []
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
      "Authentication required. Sign in with a valid active account."
    );
  }
  if (identity.status !== "ACTIVE") {
    throw new ApiError(403, ERROR_CODES.ACCOUNT_INACTIVE, "Account is inactive or suspended.");
  }
  if (!VALID_ROLE_SET.has(identity.role)) {
    throw new ApiError(403, ERROR_CODES.FORBIDDEN, "Account is not authorized.");
  }
  return identity;
}

export function requireSuperuser(identity) {
  if (!identity || identity.status !== "ACTIVE" || identity.role !== ROLES.SUPERUSER) {
    throw new ApiError(403, ERROR_CODES.FORBIDDEN, "Only a Superuser account is authorized for this action.");
  }
}

/**
 * Enforces Master Data management permission (Superuser only per Permission Matrix v2.0).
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

export function canManageUsers(identity) {
  return Boolean(identity && identity.status === "ACTIVE" && identity.role === ROLES.SUPERUSER);
}

/**
 * Location scope helpers. Superuser has global access; every other role is limited
 * to explicitly granted, effective Work Location scopes. Role never grants global access.
 */
export function isGlobalScope(identity) {
  if (!identity) return false;
  if (identity.scopeAll === true) return true;
  if (identity.role === ROLES.SUPERUSER) return identity.scopeAll !== false;
  return false;
}

export function scopeFilter(identity) {
  if (isGlobalScope(identity)) {
    return { all: true, locationIds: [], customerIds: [] };
  }
  return {
    all: false,
    locationIds: Array.isArray(identity?.locationIds) ? identity.locationIds : [],
    customerIds: Array.isArray(identity?.customerIds) ? identity.customerIds : []
  };
}

export function canAccessLocation(identity, locationId) {
  if (!identity || !locationId) return false;
  if (isGlobalScope(identity)) return true;
  return Array.isArray(identity.locationIds) && identity.locationIds.includes(locationId);
}

export function canAccessCustomer(identity, customerId) {
  if (!identity || !customerId) return false;
  if (isGlobalScope(identity)) return true;
  return Array.isArray(identity.customerIds) && identity.customerIds.includes(customerId);
}

/**
 * Builds a SQL condition restricting a ticket query to authorized locations/customers.
 * Caller must bind returned params in order.
 */
export function buildTicketScopeSql(scope, alias = "t") {
  if (
    !scope ||
    scope.all ||
    (scope.locationIds.length === 0 && scope.customerIds.length === 0)
  ) {
    if (!scope || scope.all) return { sql: "1 = 1", params: [] };
    return { sql: "1 = 0", params: [] };
  }
  const locationIds = scope.locationIds;
  const customerIds = scope.customerIds;
  const parts = [];
  const params = [];
  if (locationIds.length > 0) {
    parts.push(`(${alias}.work_location_id IS NOT NULL AND ${alias}.work_location_id IN (${locationIds.map(() => "?").join(",")}))`);
    params.push(...locationIds);
  }
  if (customerIds.length > 0) {
    parts.push(`(${alias}.ticket_kind = 'REPORT' AND ${alias}.customer_id IN (${customerIds.map(() => "?").join(",")}))`);
    params.push(...customerIds);
  }
  return { sql: parts.length ? `(${parts.join(" OR ")})` : "1 = 0", params };
}

export function buildBatchScopeSql(scope, alias = "b") {
  if (!scope || scope.all) return { sql: "1 = 1", params: [] };
  if (!scope.locationIds.length) return { sql: "1 = 0", params: [] };
  return {
    sql: `${alias}.work_location_id IN (${scope.locationIds.map(() => "?").join(",")})`,
    params: [...scope.locationIds]
  };
}

export function isTicketRowInScope(identity, row) {
  if (!row) return false;
  if (isGlobalScope(identity)) return true;
  if (row.work_location_id) return canAccessLocation(identity, row.work_location_id);
  if (row.ticket_kind === "REPORT") return canAccessCustomer(identity, row.customer_id);
  return false;
}

/**
 * Ticket capability summary per Final Decisions v1.0 section 6.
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
