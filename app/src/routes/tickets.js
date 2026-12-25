import { getAuthMode, getTicketCapabilities, requireAuthenticated, ROLES } from "../auth/authorization.js";
import { listEligibleSupervisors } from "../config/supervisors.js";
import { listActiveSupervisorsFromDb } from "../db/user-repository.js";
import {
  cancelTicket,
  claimTicket,
  createTicket,
  dispatchTicket,
  forceReleaseClaim,
  getTicketDetail,
  listMyTickets,
  listTicketEvents,
  listTicketHistory,
  listTicketQueue,
  reassignVerifier,
  releaseClaim,
  requestCancellation,
  startTicket,
  submitCompletion,
  submitPending,
  verifyTicket
} from "../db/ticket-repository.js";
import { completeWorkStage } from "../db/evidence-repository.js";
import { validateStagePayload } from "../lib/evidence-validation.js";
import {
  assertPayloadKeys,
  commandError,
  computeCommandHash,
  extractCommandId,
  getReceipt,
  handleReceiptReplay,
  parseCommandEnvelope
} from "../lib/commands.js";
import { ApiError, ERROR_CODES } from "../lib/errors.js";
import { jsonResponse, readJsonBody } from "../lib/response.js";
import { ALL_TICKET_TYPES } from "../lib/ticket-constants.js";
import {
  validateCancelPayload,
  validateCompletionPayload,
  validateCreateTicketPayload,
  validateDispatchPayload,
  validateForceReleasePayload,
  validatePendingPayload,
  validateReassignVerifierPayload,
  validateReleasePayload,
  validateVerificationPayload
} from "../lib/ticket-validation.js";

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

async function authenticateTicket(request, env, authAdapter) {
  try {
    return await requireAuthenticated(request, env, authAdapter);
  } catch (err) {
    throw commandError(err, null);
  }
}

export async function handleListTickets(request, env, url, correlationId, authAdapter) {
  const actor = await authenticateTicket(request, env, authAdapter);
  assertNoDuplicateOrUnknownParams(url, new Set(["customerId", "cursor"]));
  const customerId = url.searchParams.get("customerId");
  const cursor = url.searchParams.get("cursor");
  if (customerId !== null && customerId.trim() === "") {
    throw flatError(400, ERROR_CODES.VALIDATION_ERROR, "customerId must not be empty.");
  }
  if (cursor !== null && cursor.trim() === "") {
    throw flatError(400, ERROR_CODES.CURSOR_INVALID, "Queue cursor is invalid.");
  }
  const result = await listTicketQueue(env.DB, {
    customerId: customerId ? customerId.trim() : null,
    cursor: cursor ? cursor.trim() : null,
    actor
  });
  return jsonResponse(result, 200, correlationId);
}

export async function handleListTicketHistory(request, env, url, correlationId, authAdapter) {
  const actor = await authenticateTicket(request, env, authAdapter);
  assertNoDuplicateOrUnknownParams(
    url,
    new Set(["status", "ticketType", "customerId", "workLocationId", "q", "limit", "offset"])
  );

  const rawStatus = (url.searchParams.get("status") ?? "ALL").trim().toUpperCase();
  if (!["ALL", "CLOSED", "CANCELLED"].includes(rawStatus)) {
    throw flatError(400, ERROR_CODES.VALIDATION_ERROR, "status must be ALL, CLOSED, or CANCELLED.");
  }
  const rawType = (url.searchParams.get("ticketType") ?? "").trim().toUpperCase();
  if (rawType && !ALL_TICKET_TYPES.includes(rawType)) {
    throw flatError(400, ERROR_CODES.VALIDATION_ERROR, "ticketType is not valid.");
  }
  const customerId = (url.searchParams.get("customerId") ?? "").trim() || null;
  const workLocationId = (url.searchParams.get("workLocationId") ?? "").trim() || null;
  const search = url.searchParams.get("q") ?? "";
  if (search.length > 100) {
    throw flatError(400, ERROR_CODES.VALIDATION_ERROR, "Search term is too long.");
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

  const result = await listTicketHistory(env.DB, {
    status: rawStatus,
    ticketType: rawType || null,
    customerId,
    workLocationId,
    search,
    limit,
    offset,
    actor
  });
  return jsonResponse(result, 200, correlationId);
}

export async function handleListMyTickets(request, env, correlationId, authAdapter) {
  const actor = await authenticateTicket(request, env, authAdapter);
  const result = await listMyTickets(env.DB, actor);
  return jsonResponse(result, 200, correlationId);
}

export async function handleListSupervisors(request, env, correlationId, authAdapter) {
  await authenticateTicket(request, env, authAdapter);
  let mode = "LOCAL_CREDENTIAL_SESSION";
  try {
    mode = getAuthMode(env);
  } catch {
    mode = "UNCONFIGURED_FAIL_CLOSED";
  }
  const dbSupervisors = env?.DB ? await listActiveSupervisorsFromDb(env.DB) : [];
  const seen = new Set();
  const items = [];
  for (const s of dbSupervisors) {
    if (seen.has(s.userId)) continue;
    seen.add(s.userId);
    items.push(s);
  }
  if (mode === "DEV_ADAPTER_NON_PRODUCTION") {
    for (const s of listEligibleSupervisors()) {
      if (seen.has(s.userId)) continue;
      seen.add(s.userId);
      items.push(s);
    }
  }
  return jsonResponse({ items }, 200, correlationId);
}

export async function handleCreateTicket(request, env, correlationId, authAdapter) {
  const actor = await authenticateTicket(request, env, authAdapter);
  if (!getTicketCapabilities(actor).canCreateTicket) {
    throw commandError(new ApiError(403, ERROR_CODES.FORBIDDEN, "This role cannot create Tickets."), null);
  }

  let body;
  let commandId = null;
  try {
    body = await readJsonBody(request);
    commandId = extractCommandId(body);
    const envelope = parseCommandEnvelope(body);
    const payloadHash = await computeCommandHash({
      commandType: "CREATE_TICKET",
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
    const input = validateCreateTicketPayload(envelope.payload);
    const result = await createTicket(env.DB, input, actor, correlationId, {
      commandId: envelope.commandId,
      payloadHash
    });
    return jsonResponse(result.body, result.status, correlationId);
  } catch (err) {
    throw commandError(err, commandId);
  }
}

export async function handleGetTicket(request, env, ticketId, correlationId, authAdapter) {
  const actor = await authenticateTicket(request, env, authAdapter);
  const detail = await getTicketDetail(env.DB, ticketId, actor);
  if (!detail) {
    throw flatError(404, ERROR_CODES.TICKET_NOT_FOUND, "Ticket was not found.");
  }
  return jsonResponse({ data: detail }, 200, correlationId);
}

export async function handleGetTicketEvents(request, env, url, ticketId, correlationId, authAdapter) {
  const actor = await authenticateTicket(request, env, authAdapter);
  assertNoDuplicateOrUnknownParams(url, new Set(["limit", "offset"]));
  const limitRaw = url.searchParams.get("limit");
  const offsetRaw = url.searchParams.get("offset");
  const limit = limitRaw === null ? 100 : Number(limitRaw);
  const offset = offsetRaw === null ? 0 : Number(offsetRaw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw flatError(400, ERROR_CODES.VALIDATION_ERROR, "limit must be an integer between 1 and 200.");
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw flatError(400, ERROR_CODES.VALIDATION_ERROR, "offset must be a non-negative integer.");
  }
  const result = await listTicketEvents(env.DB, ticketId, { limit, offset, actor });
  if (!result) {
    throw flatError(404, ERROR_CODES.TICKET_NOT_FOUND, "Ticket was not found.");
  }
  return jsonResponse(result, 200, correlationId);
}

const COMMAND_PAYLOAD_KEYS = Object.freeze({
  claim: new Set(),
  release: new Set(["reasonCode"]),
  start: new Set(),
  pending: new Set(["reasonCode"]),
  completion: new Set(["evidenceRefs", "attachmentIds", "finalOutputRef", "finalOutputAttachmentId", "note"]),
  verification: new Set(["decision", "reasonCode"]),
  cancel: new Set(["reason"]),
  "cancel-request": new Set(["reason"]),
  dispatch: new Set(["technicianUserId"]),
  "force-release": new Set(["reason"]),
  "reassign-verifier": new Set(["verifierUserId", "reason"])
});

const COMMAND_HANDLERS = Object.freeze({
  claim: {
    type: "CLAIM_TICKET",
    execute: (db, ticketId, ctx, _payload, actor, correlationId) =>
      claimTicket(db, ticketId, ctx, actor, correlationId)
  },
  release: {
    type: "RELEASE_CLAIM",
    execute: (db, ticketId, ctx, payload, actor, correlationId) =>
      releaseClaim(db, ticketId, ctx, validateReleasePayload(payload), actor, correlationId)
  },
  start: {
    type: "START_TICKET",
    execute: (db, ticketId, ctx, _payload, actor, correlationId) =>
      startTicket(db, ticketId, ctx, actor, correlationId)
  },
  pending: {
    type: "SUBMIT_PENDING",
    execute: (db, ticketId, ctx, payload, actor, correlationId) =>
      submitPending(db, ticketId, ctx, validatePendingPayload(payload), actor, correlationId)
  },
  completion: {
    type: "SUBMIT_COMPLETION",
    execute: (db, ticketId, ctx, payload, actor, correlationId) =>
      submitCompletion(db, ticketId, ctx, validateCompletionPayload(payload), actor, correlationId)
  },
  verification: {
    type: "VERIFY_TICKET",
    execute: (db, ticketId, ctx, payload, actor, correlationId) =>
      verifyTicket(db, ticketId, ctx, validateVerificationPayload(payload), actor, correlationId)
  },
  cancel: {
    type: "CANCEL_TICKET",
    execute: (db, ticketId, ctx, payload, actor, correlationId) =>
      cancelTicket(db, ticketId, ctx, validateCancelPayload(payload), actor, correlationId)
  },
  "cancel-request": {
    type: "REQUEST_TICKET_CANCELLATION",
    execute: (db, ticketId, ctx, payload, actor, correlationId) =>
      requestCancellation(db, ticketId, ctx, validateCancelPayload(payload), actor, correlationId)
  },
  dispatch: {
    type: "DISPATCH_TICKET",
    execute: (db, ticketId, ctx, payload, actor, correlationId) =>
      dispatchTicket(db, ticketId, ctx, validateDispatchPayload(payload), actor, correlationId)
  },
  "force-release": {
    type: "FORCE_RELEASE_CLAIM",
    execute: (db, ticketId, ctx, payload, actor, correlationId) =>
      forceReleaseClaim(db, ticketId, ctx, validateForceReleasePayload(payload), actor, correlationId)
  },
  "reassign-verifier": {
    type: "REASSIGN_VERIFIER",
    execute: (db, ticketId, ctx, payload, actor, correlationId) =>
      reassignVerifier(db, ticketId, ctx, validateReassignVerifierPayload(payload), actor, correlationId)
  }
});

export async function handleTicketCommand(request, env, ticketId, action, correlationId, authAdapter) {
  const actor = await authenticateTicket(request, env, authAdapter);
  const handler = COMMAND_HANDLERS[action];
  if (!handler) {
    throw flatError(404, ERROR_CODES.NOT_FOUND, "API endpoint not found.");
  }

  let commandId = null;
  try {
    const body = await readJsonBody(request);
    commandId = extractCommandId(body);
    const envelope = parseCommandEnvelope(body, { requireExpectedVersion: true });
    const payloadHash = await computeCommandHash({
      commandType: handler.type,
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
    try {
      assertPayloadKeys(envelope.payload, COMMAND_PAYLOAD_KEYS[action]);
    } catch (err) {
      throw commandError(err, envelope.commandId);
    }
    if (action === "cancel" && actor.role !== ROLES.SUPERUSER) {
      throw commandError(
        new ApiError(403, ERROR_CODES.FORBIDDEN, "Only a Superuser can execute final Ticket cancellation."),
        envelope.commandId
      );
    }
    const result = await handler.execute(
      env.DB,
      ticketId,
      {
        expectedVersion: envelope.expectedVersion,
        commandId: envelope.commandId,
        payloadHash
      },
      envelope.payload,
      actor,
      correlationId
    );
    return jsonResponse(result.body, result.status, correlationId);
  } catch (err) {
    throw commandError(err, commandId);
  }
}

export async function handleCompleteWorkStage(request, env, ticketId, correlationId, authAdapter) {
  const actor = await authenticateTicket(request, env, authAdapter);
  let commandId = null;
  try {
    const body = await readJsonBody(request);
    commandId = extractCommandId(body);
    const envelope = parseCommandEnvelope(body, { requireExpectedVersion: true });
    const payloadHash = await computeCommandHash({
      commandType: "COMPLETE_WORK_STAGE",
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
    const payload = validateStagePayload(envelope.payload, null);
    const result = await completeWorkStage(
      env.DB,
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

export async function handleDeleteTicket() {
  throw flatError(
    405,
    ERROR_CODES.TICKET_HARD_DELETE_FORBIDDEN,
    "Tickets cannot be hard-deleted. Cancelled tickets remain in history."
  );
}
