import { BATCH_STATUSES } from "./batch-constants.js";
import { ApiError, ERROR_CODES } from "./errors.js";

const MAX_ID = 128;
const MAX_PHOTO_REF = 500;
const MAX_REASON = 500;
const MAX_INITIAL_TICKETS = 50;

function trimmedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function optionalTrimmed(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return "__INVALID__";
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function fail(message, fieldErrors, code = ERROR_CODES.VALIDATION_ERROR) {
  throw new ApiError(400, code, message, fieldErrors ?? null);
}

function rejectUnknown(payload, allowedKeys) {
  const extra = Object.keys(payload).filter((k) => !allowedKeys.has(k));
  if (extra.length > 0) {
    fail(`Unsupported payload field(s): ${extra.join(", ")}.`);
  }
}

export function validateBatchListStatus(raw) {
  const status = String(raw ?? "ALL").trim().toUpperCase();
  if (status === "ALL" || BATCH_STATUSES.includes(status)) return status;
  fail("status must be ALL, OPEN, IN_PROGRESS, RETURNING, CLOSED, or CANCELLED.");
}

export function validateCreateBatchPayload(payload) {
  rejectUnknown(payload, new Set(["customerId", "workLocationId", "picUserId", "ticketIds"]));
  const fieldErrors = {};

  const customerId = trimmedString(payload.customerId);
  if (!customerId) fieldErrors.customerId = "Customer is required.";
  else if (customerId.length > MAX_ID) fieldErrors.customerId = "Customer ID is invalid.";

  const workLocationId = trimmedString(payload.workLocationId);
  if (!workLocationId) fieldErrors.workLocationId = "Work Location is required.";
  else if (workLocationId.length > MAX_ID) fieldErrors.workLocationId = "Work Location ID is invalid.";

  const picUserId = optionalTrimmed(payload.picUserId);
  if (picUserId === "__INVALID__") {
    fieldErrors.picUserId = "PIC user ID must be text.";
  } else if (picUserId && picUserId.length > 80) {
    fieldErrors.picUserId = "PIC user ID is invalid.";
  }

  let ticketIds = [];
  if (payload.ticketIds !== undefined && payload.ticketIds !== null) {
    if (!Array.isArray(payload.ticketIds)) {
      fieldErrors.ticketIds = "ticketIds must be an array.";
    } else if (payload.ticketIds.length > MAX_INITIAL_TICKETS) {
      fieldErrors.ticketIds = `At most ${MAX_INITIAL_TICKETS} initial Tickets can be attached.`;
    } else {
      const seen = new Set();
      for (const item of payload.ticketIds) {
        const id = trimmedString(item);
        if (!id || id.length > MAX_ID) {
          fieldErrors.ticketIds = "Every ticketId must be a non-empty valid ID.";
          break;
        }
        if (seen.has(id)) {
          fieldErrors.ticketIds = "ticketIds must not contain duplicates.";
          break;
        }
        seen.add(id);
        ticketIds.push(id);
      }
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    fail("Mobilization Batch validation failed.", fieldErrors);
  }

  return {
    customerId,
    workLocationId,
    picUserId: picUserId ?? null,
    ticketIds
  };
}

export function validateAttachTicketPayload(payload) {
  rejectUnknown(payload, new Set(["ticketId"]));
  const ticketId = trimmedString(payload.ticketId);
  if (!ticketId) {
    fail("Ticket ID is required.", { ticketId: "Select an eligible Ticket." });
  }
  if (ticketId.length > MAX_ID) {
    fail("Ticket ID is invalid.", { ticketId: "Ticket ID is invalid." });
  }
  return { ticketId };
}

export function validateDetachTicketPayload(payload) {
  rejectUnknown(payload, new Set(["reasonCode"]));
  const reasonCode = optionalTrimmed(payload.reasonCode);
  if (reasonCode === "__INVALID__") {
    fail("reasonCode must be text.", { reasonCode: "Reason code must be text." });
  }
  if (reasonCode && reasonCode.length > MAX_REASON) {
    fail("Reason is too long.", { reasonCode: `Reason must be at most ${MAX_REASON} characters.` });
  }
  return { reasonCode: reasonCode ?? null };
}

export function validatePhotoPayload(payload, kind) {
  const primaryKey = kind === "start" ? "departurePhotoRef" : "returnPhotoRef";
  rejectUnknown(payload, new Set([primaryKey, "photoRef"]));
  const raw = payload[primaryKey] ?? payload.photoRef;
  const photoRef = trimmedString(raw);
  if (!photoRef) {
    fail(
      kind === "start"
        ? "A departure photo reference is required to start mobilization."
        : "A return-arrival photo reference is required to start return mobilization.",
      { [primaryKey]: "Provide the required photo reference." },
      ERROR_CODES.EVIDENCE_INCOMPLETE
    );
  }
  if (photoRef.length > MAX_PHOTO_REF) {
    fail("Photo reference is too long.", { [primaryKey]: `Photo reference must be at most ${MAX_PHOTO_REF} characters.` });
  }
  return { photoRef };
}

export function validateCloseBatchPayload(payload) {
  rejectUnknown(payload, new Set(["reason", "reasonCode"]));
  const reason = trimmedString(payload.reason ?? payload.reasonCode);
  if (reason.length > MAX_REASON) {
    fail("Reason is too long.", { reason: `Reason must be at most ${MAX_REASON} characters.` });
  }
  return { reason: reason || null };
}

export function validateBatchPicPayload(payload) {
  rejectUnknown(payload, new Set(["picUserId", "reason", "reasonCode"]));
  const fieldErrors = {};
  const picUserId = trimmedString(payload.picUserId);
  if (!picUserId) fieldErrors.picUserId = "PIC user ID is required.";
  else if (picUserId.length > 80) fieldErrors.picUserId = "PIC user ID is invalid.";

  const reason = trimmedString(payload.reason ?? payload.reasonCode);
  if (reason.length > MAX_REASON) fieldErrors.reason = `Reason must be at most ${MAX_REASON} characters.`;

  if (Object.keys(fieldErrors).length > 0) {
    fail("Batch PIC reassignment validation failed.", fieldErrors);
  }
  return { picUserId, reason: reason || null };
}
