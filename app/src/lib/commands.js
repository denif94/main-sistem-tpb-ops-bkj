import { ApiError, ERROR_CODES } from "./errors.js";

const COMMAND_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const CREATE_COMMAND_KEYS = new Set(["commandId", "schemaVersion", "payload"]);
const EXISTING_COMMAND_KEYS = new Set(["commandId", "schemaVersion", "expectedVersion", "payload"]);

export function assertPayloadKeys(payload, allowedKeys) {
  const disallowed = Object.keys(payload).filter((k) => !allowedKeys.has(k));
  if (disallowed.length > 0) {
    throw commandError(
      new ApiError(400, ERROR_CODES.VALIDATION_ERROR, `Unsupported payload field(s): ${disallowed.join(", ")}.`),
      null,
      { preserveLocalPayload: false }
    );
  }
}

export function extractCommandId(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const raw = body.commandId;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 128);
}

/**
 * Attaches command-envelope metadata to an ApiError so the response uses the canonical
 * flat error contract (ok:false, errorCode, retryable, preserveLocalPayload, commandId).
 */
export function commandError(err, commandId = null, extra = {}) {
  if (err instanceof ApiError) {
    if (!Object.prototype.hasOwnProperty.call(err, "commandId") || commandId !== null) {
      err.commandId = commandId;
    }
    if (Object.prototype.hasOwnProperty.call(extra, "preserveLocalPayload")) {
      err.preserveLocalPayload = Boolean(extra.preserveLocalPayload);
    } else if (!Object.prototype.hasOwnProperty.call(err, "preserveLocalPayload")) {
      err.preserveLocalPayload = false;
    }
    if (extra.canonical) err.canonical = extra.canonical;
    if (extra.retryable !== undefined) err.retryable = Boolean(extra.retryable);
  }
  return err;
}

export function parseCommandEnvelope(body, { requireExpectedVersion = false, allowedPayloadKeys = null } = {}) {
  const commandId = extractCommandId(body);
  const fail = (message, fieldErrors) =>
    commandError(new ApiError(400, ERROR_CODES.VALIDATION_ERROR, message, fieldErrors ?? null), commandId);

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw fail("Request body must be a command envelope object.");
  }

  if (!commandId || !COMMAND_ID_PATTERN.test(commandId)) {
    throw fail("commandId is required and must be 1-128 safe characters.");
  }

  const allowedTop = requireExpectedVersion ? EXISTING_COMMAND_KEYS : CREATE_COMMAND_KEYS;
  const disallowedTop = Object.keys(body).filter((k) => !allowedTop.has(k));
  if (disallowedTop.length > 0) {
    throw fail(`Unsupported command field(s): ${disallowedTop.join(", ")}.`);
  }

  if (body.schemaVersion !== 1) {
    throw fail("schemaVersion must be exactly 1.");
  }

  if (!body.payload || typeof body.payload !== "object" || Array.isArray(body.payload)) {
    throw fail("payload must be a JSON object.");
  }

  if (requireExpectedVersion) {
    const ev = body.expectedVersion;
    if (typeof ev !== "number" || !Number.isInteger(ev) || ev < 1) {
      throw fail("expectedVersion must be a positive integer.");
    }
  } else if (body.expectedVersion !== undefined) {
    throw fail("expectedVersion must be omitted for create commands.");
  }

  if (allowedPayloadKeys) {
    const disallowedPayload = Object.keys(body.payload).filter((k) => !allowedPayloadKeys.has(k));
    if (disallowedPayload.length > 0) {
      throw fail(`Unsupported payload field(s): ${disallowedPayload.join(", ")}.`);
    }
  }

  return {
    commandId,
    expectedVersion: requireExpectedVersion ? body.expectedVersion : undefined,
    payload: body.payload
  };
}

function stableStringify(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function stableJson(value) {
  return stableStringify(value);
}

export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function computeCommandHash({ commandType, ticketId, expectedVersion, payload }) {
  return sha256Hex(
    stableStringify({
      commandType,
      ticketId: ticketId ?? null,
      expectedVersion: expectedVersion ?? null,
      payload
    })
  );
}

export async function getReceipt(db, commandId) {
  return db
    .prepare(
      `SELECT command_id, actor_user_id, actor_role, command_type, entity_type, entity_id,
              payload_hash, result_status, result_json, committed_at
       FROM command_receipts WHERE command_id = ?`
    )
    .bind(commandId)
    .first();
}

/**
 * Returns the stored original response for an identical retry.
 * Same commandId with a different actor or payload hash is rejected.
 */
export function handleReceiptReplay(receipt, { actor, payloadHash, commandId }) {
  if (receipt.actor_user_id !== actor.userId || receipt.payload_hash !== payloadHash) {
    throw commandError(
      new ApiError(
        409,
        ERROR_CODES.IDEMPOTENCY_KEY_REUSED,
        "This commandId was already used with a different payload."
      ),
      commandId,
      { preserveLocalPayload: true }
    );
  }
  return {
    status: Number(receipt.result_status) || 200,
    body: JSON.parse(receipt.result_json)
  };
}

export function buildCommandAccepted({ commandId, ticketId, version, status, extra = {} }) {
  return {
    ok: true,
    commandId,
    outcome: "ACCEPTED",
    entity: {
      id: ticketId,
      version,
      status,
      ...extra
    }
  };
}

/**
 * Receipt insert gated by the ticket row reaching the expected new version.
 * When the optimistic UPDATE affected zero rows, this inserts zero receipts.
 */
export function gatedReceiptStatement(db, receipt) {
  return db
    .prepare(
      `INSERT INTO command_receipts (
         command_id, actor_user_id, actor_role, command_type, entity_type, entity_id,
         payload_hash, result_status, result_json, committed_at, detail_expires_at, permanent_tombstone
       )
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1
       WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
    )
    .bind(
      receipt.commandId,
      receipt.actor.userId,
      receipt.actor.role,
      receipt.commandType,
      "TICKET",
      receipt.ticketId,
      receipt.payloadHash,
      receipt.resultStatus,
      JSON.stringify(receipt.resultBody),
      receipt.now,
      receipt.now + 30 * 24 * 60 * 60 * 1000,
      receipt.ticketId,
      receipt.nextVersion
    );
}

export function unconditionalReceiptStatement(db, receipt) {
  return db
    .prepare(
      `INSERT INTO command_receipts (
         command_id, actor_user_id, actor_role, command_type, entity_type, entity_id,
         payload_hash, result_status, result_json, committed_at, detail_expires_at, permanent_tombstone
       ) VALUES (?, ?, ?, ?, 'TICKET', ?, ?, ?, ?, ?, ?, 1)`
    )
    .bind(
      receipt.commandId,
      receipt.actor.userId,
      receipt.actor.role,
      receipt.commandType,
      receipt.ticketId,
      receipt.payloadHash,
      receipt.resultStatus,
      JSON.stringify(receipt.resultBody),
      receipt.now,
      receipt.now + 30 * 24 * 60 * 60 * 1000
    );
}

export async function computeBatchCommandHash({ commandType, batchId = null, ticketId = null, expectedVersion = null, payload }) {
  return sha256Hex(
    stableStringify({
      commandType,
      batchId: batchId ?? null,
      ticketId: ticketId ?? null,
      expectedVersion: expectedVersion ?? null,
      payload
    })
  );
}

/** Batch receipt insert gated by the Batch row reaching the expected new version. */
export function gatedBatchReceiptStatement(db, receipt) {
  return db
    .prepare(
      `INSERT INTO command_receipts (
         command_id, actor_user_id, actor_role, command_type, entity_type, entity_id,
         payload_hash, result_status, result_json, committed_at, detail_expires_at, permanent_tombstone
       )
       SELECT ?, ?, ?, ?, 'MOBILIZATION_BATCH', ?, ?, ?, ?, ?, ?, 1
       WHERE EXISTS (SELECT 1 FROM mobilization_batches WHERE batch_id = ? AND version = ?)`
    )
    .bind(
      receipt.commandId,
      receipt.actor.userId,
      receipt.actor.role,
      receipt.commandType,
      receipt.batchId,
      receipt.payloadHash,
      receipt.resultStatus,
      JSON.stringify(receipt.resultBody),
      receipt.now,
      receipt.now + 30 * 24 * 60 * 60 * 1000,
      receipt.batchId,
      receipt.nextVersion
    );
}

export function unconditionalBatchReceiptStatement(db, receipt) {
  return db
    .prepare(
      `INSERT INTO command_receipts (
         command_id, actor_user_id, actor_role, command_type, entity_type, entity_id,
         payload_hash, result_status, result_json, committed_at, detail_expires_at, permanent_tombstone
       ) VALUES (?, ?, ?, ?, 'MOBILIZATION_BATCH', ?, ?, ?, ?, ?, ?, 1)`
    )
    .bind(
      receipt.commandId,
      receipt.actor.userId,
      receipt.actor.role,
      receipt.commandType,
      receipt.batchId,
      receipt.payloadHash,
      receipt.resultStatus,
      JSON.stringify(receipt.resultBody),
      receipt.now,
      receipt.now + 30 * 24 * 60 * 60 * 1000
    );
}
