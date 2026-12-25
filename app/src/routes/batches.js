import { getBatchCapabilities, requireAuthenticated, ROLES } from "../auth/authorization.js";
import {
  attachTicketToBatch,
  cancelBatch,
  closeBatch,
  createBatch,
  detachTicketFromBatch,
  getBatchDetail,
  listBatchSuggestionsForBatch,
  listBatchSuggestionsForTicket,
  listBatches,
  reassignBatchPic,
  startBatch,
  startBatchReturn
} from "../db/batch-repository.js";
import { BATCH_STATUSES } from "../lib/batch-constants.js";
import {
  validateAttachTicketPayload,
  validateBatchListStatus,
  validateBatchPicPayload,
  validateCloseBatchPayload,
  validateCreateBatchPayload,
  validateDetachTicketPayload,
  validatePhotoPayload
} from "../lib/batch-validation.js";
import {
  commandError,
  computeBatchCommandHash,
  extractCommandId,
  getReceipt,
  handleReceiptReplay,
  parseCommandEnvelope
} from "../lib/commands.js";
import { ApiError, ERROR_CODES } from "../lib/errors.js";
import { jsonResponse, readJsonBody } from "../lib/response.js";
import { validateCancelPayload } from "../lib/ticket-validation.js";

function flatError(status, code, message, fieldErrors = null) {
  return commandError(new ApiError(status, code, message, fieldErrors), null);
}

function assertNoDuplicateOrUnknownParams(url, allowed) {
  const seen = new Set();
  for (const key of url.searchParams.keys()) {
    if (!allowed.has(key)) {
      throw flatError(400, ERROR_CODES.VALIDATION_ERROR, `Unsupported query parameter: ${key}.`);
    }
    if (seen.has(key)) {
      throw flatError(400, ERROR_CODES.VALIDATION_ERROR, `Duplicate query parameter: ${key}.`);
    }
    seen.add(key);
  }
}

async function authenticateBatch(request, env, authAdapter) {
  try {
    return await requireAuthenticated(request, env, authAdapter);
  } catch (err) {
    throw commandError(err, null);
  }
}

export async function handleListBatches(request, env, url, correlationId, authAdapter) {
  const actor = await authenticateBatch(request, env, authAdapter);
  assertNoDuplicateOrUnknownParams(url, new Set(["status", "customerId", "workLocationId", "limit", "offset"]));

  const status = validateBatchListStatus(url.searchParams.get("status"));
  const customerIdRaw = url.searchParams.get("customerId");
  const locationIdRaw = url.searchParams.get("workLocationId");
  if (customerIdRaw !== null && customerIdRaw.trim() === "") {
    throw flatError(400, ERROR_CODES.VALIDATION_ERROR, "customerId must not be empty.");
  }
  if (locationIdRaw !== null && locationIdRaw.trim() === "") {
    throw flatError(400, ERROR_CODES.VALIDATION_ERROR, "workLocationId must not be empty.");
  }
  const limitRaw = url.searchParams.get("limit");
  const offsetRaw = url.searchParams.get("offset");
  const limit = limitRaw === null ? 20 : Number(limitRaw);
  const offset = offsetRaw === null ? 0 : Number(offsetRaw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw flatError(400, ERROR_CODES.VALIDATION_ERROR, "limit must be an integer between 1 and 100.");
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw flatError(400, ERROR_CODES.VALIDATION_ERROR, "offset must be a non-negative integer.");
  }

  const result = await listBatches(env.DB, {
    status: status || "ALL",
    customerId: customerIdRaw ? customerIdRaw.trim() : null,
    workLocationId: locationIdRaw ? locationIdRaw.trim() : null,
    limit,
    offset,
    actor
  });
  return jsonResponse(result, 200, correlationId);
}

export async function handleGetBatch(request, env, batchId, correlationId, authAdapter) {
  const actor = await authenticateBatch(request, env, authAdapter);
  const detail = await getBatchDetail(env.DB, batchId, actor);
  if (!detail) {
    throw flatError(404, ERROR_CODES.BATCH_NOT_FOUND, "Mobilization Batch was not found.");
  }
  return jsonResponse({ data: detail }, 200, correlationId);
}

export async function handleListBatchSuggestionsForTicket(request, env, url, correlationId, authAdapter) {
  const actor = await authenticateBatch(request, env, authAdapter);
  assertNoDuplicateOrUnknownParams(url, new Set(["ticketId", "batchId"]));
  const ticketId = (url.searchParams.get("ticketId") ?? "").trim();
  const batchId = (url.searchParams.get("batchId") ?? "").trim();
  if ((!ticketId && !batchId) || (ticketId && batchId)) {
    throw flatError(400, ERROR_CODES.VALIDATION_ERROR, "Provide exactly one of ticketId or batchId.");
  }
  if (ticketId) {
    const result = await listBatchSuggestionsForTicket(env.DB, ticketId, actor);
    return jsonResponse(result, 200, correlationId);
  }
  const result = await listBatchSuggestionsForBatch(env.DB, batchId, actor);
  return jsonResponse(result, 200, correlationId);
}

export async function handleListBatchSuggestionsForBatch(request, env, batchId, correlationId, authAdapter) {
  const actor = await authenticateBatch(request, env, authAdapter);
  const result = await listBatchSuggestionsForBatch(env.DB, batchId, actor);
  return jsonResponse(result, 200, correlationId);
}

export async function handleCreateBatch(request, env, correlationId, authAdapter) {
  const actor = await authenticateBatch(request, env, authAdapter);
  if (!getBatchCapabilities(actor).canCreateBatch) {
    throw flatError(403, ERROR_CODES.FORBIDDEN, "This role cannot create Mobilization Batches.");
  }

  let commandId = null;
  try {
    const body = await readJsonBody(request);
    commandId = extractCommandId(body);
    const envelope = parseCommandEnvelope(body);
    const payloadHash = await computeBatchCommandHash({
      commandType: "CREATE_BATCH",
      batchId: null,
      ticketId: null,
      expectedVersion: null,
      payload: envelope.payload
    });
    const existingReceipt = await getReceipt(env.DB, envelope.commandId);
    if (existingReceipt) {
      const replay = handleReceiptReplay(existingReceipt, {
        actor,
        payloadHash,
        commandId: envelope.commandId
      });
      return jsonResponse(replay.body, replay.status, correlationId);
    }
    const input = validateCreateBatchPayload(envelope.payload);
    const result = await createBatch(env.DB, input, actor, correlationId, {
      commandId: envelope.commandId,
      payloadHash
    });
    return jsonResponse(result.body, result.status, correlationId);
  } catch (err) {
    throw commandError(err, commandId);
  }
}

const BATCH_COMMAND_CONFIG = Object.freeze({
  start: {
    commandType: "START_BATCH",
    validate: (payload) => validatePhotoPayload(payload, "start"),
    execute: (db, batchId, ctx, payload, actor, correlationId) =>
      startBatch(db, batchId, ctx, payload, actor, correlationId)
  },
  return: {
    commandType: "START_BATCH_RETURN",
    validate: (payload) => validatePhotoPayload(payload, "return"),
    execute: (db, batchId, ctx, payload, actor, correlationId) =>
      startBatchReturn(db, batchId, ctx, payload, actor, correlationId)
  },
  close: {
    commandType: "CLOSE_BATCH",
    validate: (payload) => validateCloseBatchPayload(payload),
    execute: (db, batchId, ctx, payload, actor, correlationId) =>
      closeBatch(db, batchId, ctx, payload, actor, correlationId)
  },
  cancel: {
    commandType: "CANCEL_BATCH",
    validate: (payload) => validateCancelPayload(payload),
    execute: (db, batchId, ctx, payload, actor, correlationId) =>
      cancelBatch(db, batchId, ctx, payload, actor, correlationId)
  },
  pic: {
    commandType: "REASSIGN_BATCH_PIC",
    validate: (payload) => validateBatchPicPayload(payload),
    execute: (db, batchId, ctx, payload, actor, correlationId) =>
      reassignBatchPic(db, batchId, ctx, payload, actor, correlationId)
  }
});

export async function handleBatchCommand(request, env, batchId, action, correlationId, authAdapter) {
  const actor = await authenticateBatch(request, env, authAdapter);
  const config = BATCH_COMMAND_CONFIG[action];
  if (!config) {
    throw flatError(404, ERROR_CODES.NOT_FOUND, "API endpoint not found.");
  }
  let commandId = null;
  try {
    const body = await readJsonBody(request);
    commandId = extractCommandId(body);
    const envelope = parseCommandEnvelope(body, { requireExpectedVersion: true });
    const payloadHash = await computeBatchCommandHash({
      commandType: config.commandType,
      batchId,
      ticketId: null,
      expectedVersion: envelope.expectedVersion,
      payload: envelope.payload
    });
    const existingReceipt = await getReceipt(env.DB, envelope.commandId);
    if (existingReceipt) {
      const replay = handleReceiptReplay(existingReceipt, {
        actor,
        payloadHash,
        commandId: envelope.commandId
      });
      return jsonResponse(replay.body, replay.status, correlationId);
    }
    const payload = config.validate(envelope.payload);
    const result = await config.execute(
      env.DB,
      batchId,
      {
        expectedVersion: envelope.expectedVersion,
        commandId: envelope.commandId,
        payloadHash
      },
      payload,
      actor,
      correlationId
    );
    return jsonResponse(result.body, result.status, correlationId);
  } catch (err) {
    throw commandError(err, commandId);
  }
}

export async function handleAttachTicket(request, env, batchId, correlationId, authAdapter) {
  const actor = await authenticateBatch(request, env, authAdapter);
  let commandId = null;
  try {
    const body = await readJsonBody(request);
    commandId = extractCommandId(body);
    const envelope = parseCommandEnvelope(body, { requireExpectedVersion: true });
    const payloadHash = await computeBatchCommandHash({
      commandType: "ATTACH_BATCH_TICKET",
      batchId,
      ticketId: envelope.payload?.ticketId ?? null,
      expectedVersion: envelope.expectedVersion,
      payload: envelope.payload
    });
    const existingReceipt = await getReceipt(env.DB, envelope.commandId);
    if (existingReceipt) {
      const replay = handleReceiptReplay(existingReceipt, {
        actor,
        payloadHash,
        commandId: envelope.commandId
      });
      return jsonResponse(replay.body, replay.status, correlationId);
    }
    const payload = validateAttachTicketPayload(envelope.payload);
    const result = await attachTicketToBatch(
      env.DB,
      batchId,
      {
        expectedVersion: envelope.expectedVersion,
        commandId: envelope.commandId,
        payloadHash
      },
      payload,
      actor,
      correlationId
    );
    return jsonResponse(result.body, result.status, correlationId);
  } catch (err) {
    throw commandError(err, commandId);
  }
}

export async function handleDetachTicket(request, env, batchId, ticketId, correlationId, authAdapter) {
  const actor = await authenticateBatch(request, env, authAdapter);
  let commandId = null;
  try {
    const body = await readJsonBody(request);
    commandId = extractCommandId(body);
    const envelope = parseCommandEnvelope(body, { requireExpectedVersion: true });
    const payloadHash = await computeBatchCommandHash({
      commandType: "DETACH_BATCH_TICKET",
      batchId,
      ticketId,
      expectedVersion: envelope.expectedVersion,
      payload: envelope.payload
    });
    const existingReceipt = await getReceipt(env.DB, envelope.commandId);
    if (existingReceipt) {
      const replay = handleReceiptReplay(existingReceipt, {
        actor,
        payloadHash,
        commandId: envelope.commandId
      });
      return jsonResponse(replay.body, replay.status, correlationId);
    }
    const payload = validateDetachTicketPayload(envelope.payload);
    const result = await detachTicketFromBatch(
      env.DB,
      batchId,
      ticketId,
      {
        expectedVersion: envelope.expectedVersion,
        commandId: envelope.commandId,
        payloadHash
      },
      payload,
      actor,
      correlationId
    );
    return jsonResponse(result.body, result.status, correlationId);
  } catch (err) {
    throw commandError(err, commandId);
  }
}

export async function handleDeleteBatch() {
  throw flatError(
    405,
    ERROR_CODES.BATCH_HARD_DELETE_FORBIDDEN,
    "Mobilization Batches cannot be hard-deleted. Preserve batch and membership history."
  );
}

export { BATCH_STATUSES };
