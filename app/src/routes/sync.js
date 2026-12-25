import { requireAuthenticated, scopeFilter, buildTicketScopeSql } from "../auth/authorization.js";
import {
  submitCompletion,
  submitPending
} from "../db/ticket-repository.js";
import { completeWorkStage } from "../db/evidence-repository.js";
import {
  computeCommandHash,
  getReceipt,
  handleReceiptReplay
} from "../lib/commands.js";
import { ApiError, ERROR_CODES } from "../lib/errors.js";
import { jsonResponse, readJsonBody } from "../lib/response.js";
import {
  validateCompletionPayload,
  validatePendingPayload
} from "../lib/ticket-validation.js";
import {
  validateStagePayload,
  validateSyncCommandItem
} from "../lib/evidence-validation.js";

const MAX_SYNC_COMMANDS = 10;
const CHANGE_LIMIT = 50;

const SYNC_COMMAND_CONFIG = Object.freeze({
  COMPLETE_WORK_STAGE: {
    validate: (payload) => validateStagePayload(payload, null),
    execute: (db, ticketId, ctx, payload, actor, correlationId) =>
      completeWorkStage(db, ticketId, ctx, payload, actor, correlationId)
  },
  SUBMIT_PENDING: {
    validate: (payload) => validatePendingPayload(payload),
    execute: (db, ticketId, ctx, payload, actor, correlationId) =>
      submitPending(db, ticketId, ctx, payload, actor, correlationId)
  },
  SUBMIT_COMPLETION: {
    validate: (payload) => validateCompletionPayload(payload),
    execute: (db, ticketId, ctx, payload, actor, correlationId) =>
      submitCompletion(db, ticketId, ctx, payload, actor, correlationId)
  }
});

const CONFLICT_CODES = new Set([
  "STALE_VERSION",
  "IDEMPOTENCY_KEY_REUSED",
  "INVALID_STATE_TRANSITION",
  "TICKET_NOT_ACTIONABLE"
]);

function rejectedResult(commandId, ticketId, apiErr, outcome = "REJECTED") {
  return {
    commandId: commandId ?? null,
    ticketId: ticketId ?? null,
    outcome,
    httpStatus: apiErr.status ?? 400,
    errorCode: apiErr.code ?? ERROR_CODES.VALIDATION_ERROR,
    message: apiErr.message ?? "Synchronization operation was rejected.",
    retryable: false,
    preserveLocalPayload: true,
    ...(apiErr.fieldErrors ? { fieldErrors: apiErr.fieldErrors } : {}),
    ...(apiErr.canonical ? { canonical: apiErr.canonical } : {})
  };
}

export async function handleSyncCommands(request, env, correlationId, authAdapter) {
  const actor = await requireAuthenticated(request, env, authAdapter);
  const body = await readJsonBody(request);
  const extraTop = Object.keys(body).filter((key) => key !== "commands");
  if (extraTop.length > 0) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, `Unsupported sync field(s): ${extraTop.join(", ")}.`);
  }
  if (!Array.isArray(body.commands) || body.commands.length < 1) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "commands must be a non-empty array.");
  }
  if (body.commands.length > MAX_SYNC_COMMANDS) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, `At most ${MAX_SYNC_COMMANDS} commands are allowed per sync request.`);
  }

  const results = [];
  for (const rawItem of body.commands) {
    const rawCommandId = typeof rawItem?.commandId === "string" ? rawItem.commandId.trim() : null;
    const rawTicketId = typeof rawItem?.ticketId === "string" ? rawItem.ticketId.trim() : null;
    let item;
    try {
      item = validateSyncCommandItem(rawItem);
    } catch (err) {
      if (err instanceof ApiError) {
        results.push(rejectedResult(rawCommandId, rawTicketId, err));
        continue;
      }
      throw err;
    }

    const config = SYNC_COMMAND_CONFIG[item.commandType];
    if (!config) {
      results.push(
        rejectedResult(
          item.commandId,
          item.ticketId,
          new ApiError(
            403,
            ERROR_CODES.OFFLINE_OPERATION_FORBIDDEN,
            "This operation is online-only and cannot be executed through offline synchronization."
          )
        )
      );
      continue;
    }

    try {
      const payloadHash = await computeCommandHash({
        commandType: item.commandType,
        ticketId: item.ticketId,
        expectedVersion: item.expectedVersion,
        payload: item.payload
      });
      const existingReceipt = await getReceipt(env.DB, item.commandId);
      if (existingReceipt) {
        const replay = handleReceiptReplay(existingReceipt, {
          actor,
          payloadHash,
          commandId: item.commandId
        });
        results.push({
          commandId: item.commandId,
          ticketId: item.ticketId,
          outcome: "ACCEPTED",
          httpStatus: replay.status,
          entity: replay.body?.entity ?? null,
          body: replay.body,
          replayed: true
        });
        continue;
      }
      const payload = config.validate(item.payload);
      const result = await config.execute(
        env.DB,
        item.ticketId,
        {
          expectedVersion: item.expectedVersion,
          commandId: item.commandId,
          payloadHash
        },
        payload,
        actor,
        correlationId
      );
      results.push({
        commandId: item.commandId,
        ticketId: item.ticketId,
        outcome: "ACCEPTED",
        httpStatus: result.status,
        entity: result.body?.entity ?? null,
        body: result.body
      });
    } catch (err) {
      if (err instanceof ApiError) {
        const outcome = CONFLICT_CODES.has(err.code) ? "CONFLICT" : "REJECTED";
        results.push(rejectedResult(item.commandId, item.ticketId, err, outcome));
      } else {
        console.error(
          JSON.stringify({
            level: "error",
            event: "sync_command_internal_error",
            correlationId,
            commandId: item.commandId,
            errorName: err?.name ?? "Error"
          })
        );
        results.push({
          commandId: item.commandId,
          ticketId: item.ticketId,
          outcome: "FAILED",
          httpStatus: 500,
          errorCode: ERROR_CODES.INTERNAL_ERROR,
          message: "Synchronization operation failed temporarily. Retry with the same operation ID.",
          retryable: true,
          preserveLocalPayload: true
        });
      }
    }
  }

  return jsonResponse({ results }, 200, correlationId);
}

function decodeSyncCursor(cursor) {
  try {
    const padded = cursor.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (cursor.length % 4)) % 4);
    const parsed = JSON.parse(atob(padded));
    if (!parsed || typeof parsed !== "object" || !Number.isFinite(parsed.u) || typeof parsed.i !== "string" || !parsed.i) {
      return null;
    }
    return { updatedAt: Number(parsed.u), ticketId: parsed.i };
  } catch {
    return null;
  }
}

function encodeSyncCursor(obj) {
  return btoa(JSON.stringify({ u: Number(obj.u), i: obj.i }))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export async function handleSyncChanges(request, env, url, correlationId, authAdapter) {
  const actor = await requireAuthenticated(request, env, authAdapter);
  const allowed = new Set(["cursor"]);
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
  const rawCursor = url.searchParams.get("cursor");
  let cursor = null;
  if (rawCursor !== null) {
    if (!rawCursor.trim()) {
      throw new ApiError(400, ERROR_CODES.CURSOR_INVALID, "Sync cursor is invalid.");
    }
    cursor = decodeSyncCursor(rawCursor.trim());
    if (!cursor) {
      throw new ApiError(400, ERROR_CODES.CURSOR_INVALID, "Sync cursor is invalid.");
    }
  }

  const conditions = [];
  const params = [];
  if (cursor) {
    conditions.push("(t.updated_at > ? OR (t.updated_at = ? AND t.ticket_id > ?))");
    params.push(cursor.updatedAt, cursor.updatedAt, cursor.ticketId);
  }
  const scopeSql = buildTicketScopeSql(scopeFilter(actor), "t");
  conditions.push(scopeSql.sql);
  params.push(...scopeSql.params);
  const whereSql = conditions.length > 0 ? conditions.join(" AND ") : "1 = 1";

  const res = await env.DB.prepare(
    `SELECT t.ticket_id, t.ticket_ref, t.ticket_kind, t.ticket_type, t.status, t.version, t.updated_at
     FROM tickets t
     WHERE ${whereSql}
     ORDER BY t.updated_at ASC, t.ticket_id ASC
     LIMIT ?`
  )
    .bind(...params, CHANGE_LIMIT + 1)
    .all();
  const rows = res.results ?? [];
  const page = rows.slice(0, CHANGE_LIMIT);
  const hasMore = rows.length > CHANGE_LIMIT;
  const last = page[page.length - 1];
  const nextCursor = hasMore && last ? encodeSyncCursor({ u: last.updated_at, i: last.ticket_id }) : null;
  return jsonResponse(
    {
      items: page.map((row) => ({
        ticketId: row.ticket_id,
        ticketRef: row.ticket_ref,
        ticketKind: row.ticket_kind,
        ticketType: row.ticket_type,
        status: row.status,
        version: Number(row.version),
        updatedAt: Number(row.updated_at)
      })),
      nextCursor,
      limit: CHANGE_LIMIT
    },
    200,
    correlationId
  );
}
