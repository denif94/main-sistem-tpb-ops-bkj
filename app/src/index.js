import {
  canManageMasterData,
  canManageUsers,
  defaultAuthAdapter,
  getAuthMode,
  getBatchCapabilities,
  getTicketCapabilities
} from "./auth/authorization.js";
import {
  handleActivateAccount,
  handleBootstrapSuperuser,
  handleChangePassword,
  handleGetSession,
  handleLogin,
  handleLogout
} from "./routes/auth.js";
import {
  handleCreateUser,
  handleDeleteUser,
  handleGetUser,
  handleIssueActivationCode,
  handleListUsers,
  handleSetUserLocationScopes,
  handleUpdateUser
} from "./routes/users.js";
import { runWitaBoundaryPending } from "./jobs/wita-boundary.js";
import { ApiError, ERROR_CODES } from "./lib/errors.js";
import { generateCorrelationId, generateId } from "./lib/ids.js";
import { errorResponse, jsonResponse } from "./lib/response.js";
import { assertSameOriginMutation, enforceRateLimit } from "./lib/rate-limit.js";
import {
  handleCreateCustomer,
  handleGetCustomer,
  handleListCustomers,
  handleUpdateCustomer
} from "./routes/customers.js";
import {
  handleCreateLocation,
  handleGetLocation,
  handleListCustomerLocations,
  handleUpdateLocation
} from "./routes/locations.js";
import {
  handleConfirmAttachment,
  handleCreateUploadIntent,
  handleDeleteAttachment,
  handleGetAttachment,
  handleGetAttachmentContent,
  handleUploadAttachmentContent
} from "./routes/attachments.js";
import { handleSyncChanges, handleSyncCommands } from "./routes/sync.js";
import {
  handleCreateBackup,
  handleIntegrityCheck,
  handleListBackups,
  handleRestoreBackup,
  handleVerifyBackup
} from "./routes/backups.js";
import { diagnosticEventForError, logEvent, routeGroupForLog } from "./lib/logger.js";
import {
  handleAttachTicket,
  handleBatchCommand,
  handleCreateBatch,
  handleDeleteBatch,
  handleDetachTicket,
  handleGetBatch,
  handleListBatchSuggestionsForBatch,
  handleListBatchSuggestionsForTicket,
  handleListBatches
} from "./routes/batches.js";
import {
  handleCompleteWorkStage,
  handleCreateTicket,
  handleDeleteTicket,
  handleGetTicket,
  handleGetTicketEvents,
  handleListMyTickets,
  handleListSupervisors,
  handleListTicketHistory,
  handleListTickets,
  handleTicketCommand
} from "./routes/tickets.js";

function decodeSegment(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Invalid URL path parameter.");
  }
}

export function createAppHandler(authAdapter = defaultAuthAdapter) {
  return async function handleRequest(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();
    const correlationId = generateCorrelationId(request);

    if (!pathname.startsWith("/api/")) {
      if (env.ASSETS && typeof env.ASSETS.fetch === "function") {
        return env.ASSETS.fetch(request);
      }
      return jsonResponse(
        { error: { code: ERROR_CODES.NOT_FOUND, message: "Resource not found." } },
        404,
        correlationId
      );
    }

    try {
      assertSameOriginMutation(request, method);

      // Bounded API rate limits for sensitive and resource-intensive endpoints (L-03).
      if (method === "POST" && pathname === "/api/v1/auth/login") {
        await enforceRateLimit(env.DB, "login-ip", request, 60, 60 * 1000);
      } else if (method === "POST" && pathname === "/api/v1/auth/change-password") {
        await enforceRateLimit(env.DB, "change-password", request, 30, 60 * 1000);
      } else if (method === "POST" && pathname === "/api/v1/sync/commands") {
        await enforceRateLimit(env.DB, "sync-commands", request, 120, 60 * 1000);
      } else if (method === "POST" && pathname === "/api/v1/attachments/upload-intents") {
        await enforceRateLimit(env.DB, "upload-intents", request, 180, 60 * 1000);
      } else if (method === "POST" && pathname === "/api/v1/admin/backups") {
        await enforceRateLimit(env.DB, "backup-create", request, 30, 60 * 1000);
      } else if (method === "POST" && /^\/api\/v1\/admin\/backups\/[^/]+\/restore$/.test(pathname)) {
        await enforceRateLimit(env.DB, "backup-restore", request, 10, 60 * 1000);
      } else if (method === "GET" && pathname === "/api/v1/admin/integrity") {
        await enforceRateLimit(env.DB, "integrity-scan", request, 30, 60 * 1000);
      }

      // GET /api/v1/health — liveness check (no sensitive config exposed)
      if (pathname === "/api/v1/health" && method === "GET") {
        return jsonResponse({ status: "ok", module: "customer-master-work-location" }, 200, correlationId);
      }

      // GET /api/v1/auth-mode — explicit authentication mode metadata (no secrets)
      if (pathname === "/api/v1/auth-mode" && method === "GET") {
        const mode = getAuthMode(env);
        return jsonResponse(
          {
            authMode: mode,
            devAdapterEnabled: mode === "DEV_ADAPTER_NON_PRODUCTION",
            localCredentialAuth: mode === "LOCAL_CREDENTIAL_SESSION",
            productionSecurityApproved: false
          },
          200,
          correlationId
        );
      }

      // Authentication endpoints
      if (pathname === "/api/v1/auth/login") {
        if (method === "POST") return await handleLogin(request, env, correlationId);
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }
      if (pathname === "/api/v1/auth/logout") {
        if (method === "POST") return await handleLogout(request, env, correlationId);
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }
      if (pathname === "/api/v1/auth/activate") {
        if (method === "POST") return await handleActivateAccount(request, env, correlationId);
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }
      if (pathname === "/api/v1/auth/change-password") {
        if (method === "POST") return await handleChangePassword(request, env, correlationId, authAdapter);
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }
      if (pathname === "/api/v1/auth/bootstrap-superuser") {
        if (method === "POST") return await handleBootstrapSuperuser(request, env, correlationId);
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }
      if (pathname === "/api/v1/auth/session") {
        if (method === "GET") return await handleGetSession(request, env, correlationId, authAdapter);
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // Admin user management (Superuser only)
      if (pathname === "/api/v1/admin/users") {
        if (method === "GET") return await handleListUsers(request, env, url, correlationId, authAdapter);
        if (method === "POST") return await handleCreateUser(request, env, correlationId, authAdapter);
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }
      const adminUserActivationMatch = pathname.match(/^\/api\/v1\/admin\/users\/([^/]+)\/activation-code$/);
      if (adminUserActivationMatch) {
        const userId = decodeSegment(adminUserActivationMatch[1]);
        if (method === "POST") {
          return await handleIssueActivationCode(request, env, userId, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }
      const adminUserScopesMatch = pathname.match(/^\/api\/v1\/admin\/users\/([^/]+)\/location-scopes$/);
      if (adminUserScopesMatch) {
        const userId = decodeSegment(adminUserScopesMatch[1]);
        if (method === "PUT") {
          return await handleSetUserLocationScopes(request, env, userId, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }
      const adminUserMatch = pathname.match(/^\/api\/v1\/admin\/users\/([^/]+)$/);
      if (adminUserMatch) {
        const userId = decodeSegment(adminUserMatch[1]);
        if (method === "GET") return await handleGetUser(request, env, userId, correlationId, authAdapter);
        if (method === "PATCH") return await handleUpdateUser(request, env, userId, correlationId, authAdapter);
        if (method === "DELETE") return await handleDeleteUser();
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // Task 06: Private backup, restore and integrity diagnostics (Superuser only)
      if (pathname === "/api/v1/admin/backups") {
        if (method === "GET") {
          return await handleListBackups(request, env, correlationId, authAdapter);
        }
        if (method === "POST") {
          return await handleCreateBackup(request, env, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }
      const backupRestoreMatch = pathname.match(/^\/api\/v1\/admin\/backups\/([^/]+)\/restore$/);
      if (backupRestoreMatch) {
        const backupId = decodeSegment(backupRestoreMatch[1]);
        if (method === "POST") {
          return await handleRestoreBackup(request, env, backupId, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }
      const backupVerifyMatch = pathname.match(/^\/api\/v1\/admin\/backups\/([^/]+)$/);
      if (backupVerifyMatch) {
        const backupId = decodeSegment(backupVerifyMatch[1]);
        if (method === "GET") {
          return await handleVerifyBackup(request, env, backupId, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }
      if (pathname === "/api/v1/admin/integrity") {
        if (method === "GET") {
          return await handleIntegrityCheck(request, env, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // Task 05: Evidence upload intents and private attachment access
      if (pathname === "/api/v1/attachments/upload-intents") {
        if (method === "POST") {
          return await handleCreateUploadIntent(request, env, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }
      const attachmentContentMatch = pathname.match(/^\/api\/v1\/attachments\/([^/]+)\/content$/);
      if (attachmentContentMatch) {
        const attachmentId = decodeSegment(attachmentContentMatch[1]);
        if (method === "GET") {
          return await handleGetAttachmentContent(request, env, attachmentId, correlationId, authAdapter);
        }
        if (method === "PUT") {
          return await handleUploadAttachmentContent(request, env, attachmentId, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }
      const attachmentConfirmMatch = pathname.match(/^\/api\/v1\/attachments\/([^/]+)\/confirm$/);
      if (attachmentConfirmMatch) {
        const attachmentId = decodeSegment(attachmentConfirmMatch[1]);
        if (method === "POST") {
          return await handleConfirmAttachment(request, env, attachmentId, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }
      const attachmentMatch = pathname.match(/^\/api\/v1\/attachments\/([^/]+)$/);
      if (attachmentMatch) {
        const attachmentId = decodeSegment(attachmentMatch[1]);
        if (method === "GET") {
          return await handleGetAttachment(request, env, attachmentId, correlationId, authAdapter);
        }
        if (method === "DELETE") {
          return await handleDeleteAttachment();
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // Task 05: Offline synchronization endpoints
      if (pathname === "/api/v1/sync/commands") {
        if (method === "POST") {
          return await handleSyncCommands(request, env, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }
      if (pathname === "/api/v1/sync/changes") {
        if (method === "GET") {
          return await handleSyncChanges(request, env, url, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // GET /api/v1/me — returns resolved actor identity and capabilities
      if (pathname === "/api/v1/me" && method === "GET") {
        const mode = getAuthMode(env);
        const identity = await authAdapter.resolveIdentity(request, env);
        if (!identity || identity.status !== "ACTIVE") {
          return jsonResponse(
            {
              authenticated: false,
              authMode: mode,
              canManageMasterData: false,
              canManageUsers: false,
              user: null
            },
            401,
            correlationId
          );
        }
        return jsonResponse(
          {
            authenticated: true,
            authMode: mode,
            authSource: identity.authSource,
            canManageMasterData: canManageMasterData(identity),
            canManageUsers: canManageUsers(identity),
            ticketCapabilities: getTicketCapabilities(identity),
            batchCapabilities: getBatchCapabilities(identity),
            user: {
              userId: identity.userId,
              username: identity.username ?? identity.userId,
              displayName: identity.displayName,
              role: identity.role,
              status: identity.status,
              employeeNumber: identity.employeeNumber ?? null,
              positionTitle: identity.positionTitle ?? null,
              joinDate: identity.joinDate ?? null,
              profilePhotoRef: identity.profilePhotoRef ?? null,
              assignedLocations: identity.assignedLocations ?? [],
              scopeAll: Boolean(identity.scopeAll)
            }
          },
          200,
          correlationId
        );
      }

      // /api/v1/mobilization-batches/suggestions — read-only same-Customer/Location suggestions
      if (pathname === "/api/v1/mobilization-batches/suggestions") {
        if (method === "GET") {
          return await handleListBatchSuggestionsForTicket(request, env, url, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/mobilization-batches — list (GET) and online create (POST)
      if (pathname === "/api/v1/mobilization-batches") {
        if (method === "GET") {
          return await handleListBatches(request, env, url, correlationId, authAdapter);
        }
        if (method === "POST") {
          return await handleCreateBatch(request, env, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/mobilization-batches/:batchId/suggestions
      const batchSuggestionsMatch = pathname.match(/^\/api\/v1\/mobilization-batches\/([^/]+)\/suggestions$/);
      if (batchSuggestionsMatch) {
        const batchId = decodeSegment(batchSuggestionsMatch[1]);
        if (method === "GET") {
          return await handleListBatchSuggestionsForBatch(request, env, batchId, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/mobilization-batches/:batchId/tickets/:ticketId — detach Ticket
      const batchTicketMatch = pathname.match(/^\/api\/v1\/mobilization-batches\/([^/]+)\/tickets\/([^/]+)$/);
      if (batchTicketMatch) {
        const batchId = decodeSegment(batchTicketMatch[1]);
        const ticketId = decodeSegment(batchTicketMatch[2]);
        if (method === "DELETE") {
          return await handleDetachTicket(request, env, batchId, ticketId, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/mobilization-batches/:batchId/tickets — add Ticket
      const batchTicketsMatch = pathname.match(/^\/api\/v1\/mobilization-batches\/([^/]+)\/tickets$/);
      if (batchTicketsMatch) {
        const batchId = decodeSegment(batchTicketsMatch[1]);
        if (method === "POST") {
          return await handleAttachTicket(request, env, batchId, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/mobilization-batches/:batchId/:action — start, return, close, cancel, pic
      const batchActionMatch = pathname.match(
        /^\/api\/v1\/mobilization-batches\/([^/]+)\/(start|return|close|cancel|pic)$/
      );
      if (batchActionMatch) {
        const batchId = decodeSegment(batchActionMatch[1]);
        const action = batchActionMatch[2];
        if (method === "POST") {
          return await handleBatchCommand(request, env, batchId, action, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/mobilization-batches/:batchId — detail (GET) or forbidden hard delete
      const batchMatch = pathname.match(/^\/api\/v1\/mobilization-batches\/([^/]+)$/);
      if (batchMatch) {
        const batchId = decodeSegment(batchMatch[1]);
        if (method === "GET") {
          return await handleGetBatch(request, env, batchId, correlationId, authAdapter);
        }
        if (method === "DELETE") {
          return await handleDeleteBatch();
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/supervisors — local-development eligible Supervisor directory
      if (pathname === "/api/v1/supervisors") {
        if (method === "GET") {
          return await handleListSupervisors(request, env, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/tickets/mine — Tickets currently claimed/executed/verified by the actor
      if (pathname === "/api/v1/tickets/mine") {
        if (method === "GET") {
          return await handleListMyTickets(request, env, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/tickets/history — authorized Closed/History list (CLOSED and CANCELLED)
      if (pathname === "/api/v1/tickets/history") {
        if (method === "GET") {
          return await handleListTicketHistory(request, env, url, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/tickets — canonical queue (GET) and online create (POST)
      if (pathname === "/api/v1/tickets") {
        if (method === "GET") {
          return await handleListTickets(request, env, url, correlationId, authAdapter);
        }
        if (method === "POST") {
          return await handleCreateTicket(request, env, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/tickets/:ticketId/events
      const ticketEventsMatch = pathname.match(/^\/api\/v1\/tickets\/([^/]+)\/events$/);
      if (ticketEventsMatch) {
        const ticketId = decodeSegment(ticketEventsMatch[1]);
        if (method === "GET") {
          return await handleGetTicketEvents(request, env, url, ticketId, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/tickets/:ticketId/work-stages — complete the next evidence stage
      const ticketStageMatch = pathname.match(/^\/api\/v1\/tickets\/([^/]+)\/work-stages$/);
      if (ticketStageMatch) {
        const ticketId = decodeSegment(ticketStageMatch[1]);
        if (method === "POST") {
          return await handleCompleteWorkStage(request, env, ticketId, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/tickets/:ticketId/:action
      const ticketActionMatch = pathname.match(
        /^\/api\/v1\/tickets\/([^/]+)\/(claim|release|start|pending|completion|verification|cancel-request|cancel|dispatch|force-release|reassign-verifier)$/
      );
      if (ticketActionMatch) {
        const ticketId = decodeSegment(ticketActionMatch[1]);
        const action = ticketActionMatch[2];
        if (method === "POST") {
          return await handleTicketCommand(request, env, ticketId, action, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/tickets/:ticketId
      const ticketMatch = pathname.match(/^\/api\/v1\/tickets\/([^/]+)$/);
      if (ticketMatch) {
        const ticketId = decodeSegment(ticketMatch[1]);
        if (method === "GET") {
          return await handleGetTicket(request, env, ticketId, correlationId, authAdapter);
        }
        if (method === "DELETE") {
          return await handleDeleteTicket();
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/customers
      if (pathname === "/api/v1/customers") {
        if (method === "GET") {
          return await handleListCustomers(request, env, url, correlationId, authAdapter);
        }
        if (method === "POST") {
          return await handleCreateCustomer(request, env, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/customers/:customerId/locations
      const custLocationsMatch = pathname.match(/^\/api\/v1\/customers\/([^/]+)\/locations$/);
      if (custLocationsMatch) {
        const customerId = decodeSegment(custLocationsMatch[1]);
        if (method === "GET") {
          return await handleListCustomerLocations(request, env, customerId, correlationId, authAdapter);
        }
        if (method === "POST") {
          return await handleCreateLocation(request, env, customerId, correlationId, authAdapter);
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/customers/:customerId
      const customerMatch = pathname.match(/^\/api\/v1\/customers\/([^/]+)$/);
      if (customerMatch) {
        const customerId = decodeSegment(customerMatch[1]);
        if (method === "GET") {
          return await handleGetCustomer(request, env, customerId, correlationId, authAdapter);
        }
        if (method === "PATCH") {
          return await handleUpdateCustomer(request, env, customerId, correlationId, authAdapter);
        }
        if (method === "DELETE") {
          throw new ApiError(
            405,
            ERROR_CODES.HARD_DELETE_FORBIDDEN,
            "Customers cannot be hard-deleted. Set status to INACTIVE to archive safely."
          );
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      // /api/v1/locations/:locationId
      const locationMatch = pathname.match(/^\/api\/v1\/locations\/([^/]+)$/);
      if (locationMatch) {
        const locationId = decodeSegment(locationMatch[1]);
        if (method === "GET") {
          return await handleGetLocation(request, env, locationId, correlationId, authAdapter);
        }
        if (method === "PATCH") {
          return await handleUpdateLocation(request, env, locationId, correlationId, authAdapter);
        }
        if (method === "DELETE") {
          throw new ApiError(
            405,
            ERROR_CODES.HARD_DELETE_FORBIDDEN,
            "Work Locations cannot be hard-deleted. Set status to INACTIVE to deactivate safely."
          );
        }
        throw new ApiError(405, ERROR_CODES.METHOD_NOT_ALLOWED, `Method ${method} is not allowed on this resource.`);
      }

      throw new ApiError(404, ERROR_CODES.NOT_FOUND, "API endpoint not found.");
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 500;
      const code = err instanceof ApiError ? err.code : ERROR_CODES.INTERNAL_ERROR;
      logEvent(status >= 500 ? "error" : "warn", diagnosticEventForError({ status, code, pathname }), {
        correlationId,
        method,
        route: routeGroupForLog(pathname),
        status,
        errorCode: code
      });
      return errorResponse(err, correlationId);
    }
  };
}

const defaultHandler = createAppHandler(defaultAuthAdapter);

export default {
  async fetch(request, env) {
    return defaultHandler(request, env);
  },
  /**
   * Cloudflare Cron Trigger entry point (cron: 0 16 * * * UTC = 00:00 Asia/Makassar).
   * The scheduled event timestamp is authoritative. A missing/invalid timestamp is
   * rejected and never falls back to the wall clock. The job itself enforces the
   * 00:00-00:05 WITA delivery window and rejects daytime invocation.
   */
  async scheduled(event, env) {
    const rawScheduledTime = event?.scheduledTime;
    const scheduledTime = typeof rawScheduledTime === "number" ? rawScheduledTime : Number(rawScheduledTime);
    if (!Number.isFinite(scheduledTime) || scheduledTime <= 0) {
      const result = {
        jobName: "WITA_DAY_BOUNDARY_PENDING",
        executionId: generateId("wita"),
        businessDate: null,
        executionTimestamp: null,
        status: "SKIPPED_INVALID_TIMESTAMP",
        skipped: true,
        alreadyCompleted: false,
        completed: false,
        reason: "INVALID_SCHEDULED_TIME",
        processedCount: 0,
        skippedCount: 0,
        remainingCount: null,
        processedTicketIds: [],
        releasedClaimTicketIds: [],
        error: null
      };
      logEvent("warn", "wita_boundary_run_skipped", {
        jobName: result.jobName,
        executionId: result.executionId,
        businessDate: null,
        executionTimestamp: null,
        status: result.status,
        processedCount: 0,
        skippedCount: 0,
        remainingCount: null,
        reason: result.reason,
        error: null
      });
      return result;
    }
    return runWitaBoundaryPending(env.DB, { now: scheduledTime });
  }
};
