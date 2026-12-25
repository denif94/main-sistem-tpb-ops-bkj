import { isTicketRowInScope, isFieldExecutionRole } from "../auth/authorization.js";
import { generateOpaqueToken, sha256Hex as sha256HexText } from "../auth/password.js";
import { generateId, nowUtcMs } from "../lib/ids.js";
import { ApiError, ERROR_CODES, mapDatabaseError } from "../lib/errors.js";
import {
  ATTACHMENT_LIMITS,
  allowedCategoriesForStage,
  getStageDefinition
} from "../lib/evidence-constants.js";
import {
  inspectEvidenceBytes,
  normalizeSha256
} from "../lib/evidence-validation.js";

async function sha256HexBytes(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function mapAttachmentRow(row) {
  return {
    attachmentId: row.attachment_id,
    clientAttachmentId: row.client_attachment_id ?? null,
    entityType: row.entity_type,
    entityId: row.entity_id,
    ticketId: row.ticket_id,
    customerId: row.customer_id,
    workLocationId: row.work_location_id ?? null,
    workflowStage: row.workflow_stage,
    executionId: row.execution_id ?? null,
    stageLabel: getStageDefinition(row.workflow_stage)?.label ?? row.workflow_stage,
    category: row.category,
    otherDescription: row.other_description ?? null,
    mediaType: row.media_type,
    byteSize: Number(row.byte_size),
    sha256: row.sha256,
    uploadState: row.upload_state,
    objectKey: row.object_key,
    uploadedBy: row.uploaded_by,
    capturedBy: row.captured_by,
    capturedAt: Number(row.captured_at),
    source: row.source,
    fileName: row.file_name ?? null,
    width: row.width_px ?? null,
    height: row.height_px ?? null,
    uploadedAt: row.uploaded_at ?? null,
    serverReceivedAt: row.server_received_at ?? null,
    verifiedAt: row.verified_at ?? null,
    failureReason: row.failure_reason ?? null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    contentUrl: `/api/v1/attachments/${encodeURIComponent(row.attachment_id)}/content`
  };
}

function attachmentError(status, code, message, fieldErrors = null) {
  return new ApiError(status, code, message, fieldErrors);
}

async function auditAttachment(db, {
  actorId,
  actorRole,
  actionCode,
  attachmentId,
  ticketId,
  reasonText = null,
  metadata = null,
  now,
  correlationId = null
}) {
  await db
    .prepare(
      `INSERT INTO audit_events (
         audit_event_id, actor_user_id, actor_role, action_code,
         entity_type, entity_id, prior_version, new_version,
         reason_text, correlation_id, source, metadata_json, occurred_at
       ) VALUES (?, ?, ?, ?, 'ATTACHMENT', ?, NULL, NULL, ?, ?, 'API', ?, ?)`
    )
    .bind(
      generateId("aud"),
      actorId,
      actorRole,
      actionCode,
      attachmentId,
      reasonText,
      correlationId,
      metadata ? JSON.stringify({ ...metadata, ticketId }) : JSON.stringify({ ticketId }),
      now
    )
    .run();
}

async function getAttachmentRow(db, attachmentId) {
  return db.prepare(`SELECT * FROM attachments WHERE attachment_id = ?`).bind(attachmentId).first();
}

async function getTicketRowForAttachment(db, ticketId) {
  return db
    .prepare(
      `SELECT ticket_id, ticket_kind, ticket_type, customer_id, work_location_id, status, version, updated_at
       FROM tickets WHERE ticket_id = ?`
    )
    .bind(ticketId)
    .first();
}

async function getActiveExecution(db, ticketId) {
  return db
    .prepare(
      `SELECT * FROM ticket_executions
       WHERE ticket_id = ? AND ended_at IS NULL
       ORDER BY started_at DESC LIMIT 1`
    )
    .bind(ticketId)
    .first();
}

async function getActiveClaim(db, ticketId) {
  return db
    .prepare(
      `SELECT * FROM ticket_claims
       WHERE ticket_id = ? AND state = 'ACTIVE'
       ORDER BY created_at DESC LIMIT 1`
    )
    .bind(ticketId)
    .first();
}

/**
 * Creates a scoped, idempotent upload intent. Only the current active execution owner
 * may add evidence while the Ticket is IN_PROGRESS inside their location scope.
 */
export async function createUploadIntent(db, input, actor, correlationId = null) {
  const now = nowUtcMs();
  const ticket = await getTicketRowForAttachment(db, input.entityId);
  if (!ticket || !isTicketRowInScope(actor, ticket)) {
    throw attachmentError(404, ERROR_CODES.TICKET_NOT_FOUND, "Ticket was not found.");
  }
  if (!isFieldExecutionRole(actor)) {
    throw attachmentError(403, ERROR_CODES.FORBIDDEN, "This role cannot upload Ticket evidence.");
  }

  // Idempotent replay by client-generated local attachment ID.
  if (input.clientAttachmentId) {
    const existing = await db
      .prepare(`SELECT * FROM attachments WHERE uploaded_by = ? AND client_attachment_id = ?`)
      .bind(actor.userId, input.clientAttachmentId)
      .first();
    if (existing) {
      const same =
        existing.ticket_id === input.entityId &&
        (input.executionId === undefined || existing.execution_id === input.executionId) &&
        existing.workflow_stage === input.workflowStage &&
        existing.category === input.category &&
        existing.sha256 === input.sha256 &&
        Number(existing.byte_size) === input.byteSize &&
        existing.media_type === input.mediaType;
      if (!same) {
        throw attachmentError(
          409,
          ERROR_CODES.IDEMPOTENCY_KEY_REUSED,
          "This clientAttachmentId was already used with different evidence metadata."
        );
      }
      return {
        status: existing.upload_state === "VERIFIED" ? 200 : 201,
        body: { data: mapAttachmentRow(existing), uploadToken: null, idempotentReplay: true }
      };
    }
  }

  if (ticket.status !== "IN_PROGRESS") {
    throw attachmentError(
      409,
      ERROR_CODES.INVALID_STATE_TRANSITION,
      "Evidence upload is allowed only while the Ticket is IN_PROGRESS."
    );
  }
  const activeExecution = await getActiveExecution(db, ticket.ticket_id);
  if (!activeExecution || activeExecution.technician_id !== actor.userId) {
    throw attachmentError(403, ERROR_CODES.CLAIM_NOT_OWNED, "Only the active execution owner can upload this Ticket's evidence.");
  }
  input.executionId = activeExecution.execution_id;
  const activeClaim = await getActiveClaim(db, ticket.ticket_id);
  if (!activeClaim || activeClaim.assigned_to !== actor.userId) {
    throw attachmentError(403, ERROR_CODES.CLAIM_NOT_OWNED, "Execution owner does not match the active claim owner.");
  }

  const allowedCategories = allowedCategoriesForStage(input.workflowStage);
  if (!allowedCategories.includes(input.category)) {
    throw attachmentError(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "Evidence category is not allowed for this workflow stage.");
  }
  if (ticket.ticket_kind === "REPORT") {
    if (input.mediaType === "application/pdf" && ticket.ticket_kind !== "REPORT") {
      throw attachmentError(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "PDF evidence is allowed only for Report Tickets.");
    }
    if (input.workflowStage === "HANDOVER" && input.category === "FINAL_DOCUMENT" && input.mediaType !== "application/pdf") {
      throw attachmentError(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "Final report output must be a PDF document.");
    }
  } else if (input.mediaType !== "image/jpeg") {
    throw attachmentError(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "Operational Ticket evidence must be JPEG photos.");
  }

  const duplicate = await db
    .prepare(
      `SELECT attachment_id, upload_state FROM attachments
       WHERE ticket_id = ? AND sha256 = ?
         AND upload_state IN ('UPLOAD_AUTHORIZED', 'UPLOADED', 'VERIFIED')
       LIMIT 1`
    )
    .bind(ticket.ticket_id, input.sha256)
    .first();
  if (duplicate) {
    throw attachmentError(
      409,
      ERROR_CODES.DUPLICATE_EVIDENCE,
      "This exact evidence content is already registered for the Ticket."
    );
  }

  const countRow = await db
    .prepare(
      `SELECT
         SUM(CASE WHEN media_type = 'image/jpeg' AND upload_state IN ('UPLOAD_AUTHORIZED', 'UPLOADED', 'VERIFIED') THEN 1 ELSE 0 END) AS photos,
         SUM(CASE WHEN media_type = 'application/pdf' AND upload_state IN ('UPLOAD_AUTHORIZED', 'UPLOADED', 'VERIFIED') THEN 1 ELSE 0 END) AS pdfs
       FROM attachments WHERE ticket_id = ?`
    )
    .bind(ticket.ticket_id)
    .first();
  const photos = Number(countRow?.photos ?? 0);
  const pdfs = Number(countRow?.pdfs ?? 0);
  if (input.mediaType === "image/jpeg" && photos >= ATTACHMENT_LIMITS.MAX_PHOTOS_PER_TICKET) {
    throw attachmentError(409, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "A Ticket can have at most 20 photos.");
  }
  if (input.mediaType === "application/pdf" && pdfs >= ATTACHMENT_LIMITS.MAX_PDFS_PER_TICKET) {
    throw attachmentError(409, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "A Ticket can have at most 5 PDF documents.");
  }

  const attachmentId = generateId("att");
  const uploadToken = generateOpaqueToken(24);
  const uploadTokenHash = await sha256HexText(uploadToken);
  const objectKey = `evidence/${ticket.ticket_id}/${input.workflowStage.toLowerCase()}/${attachmentId}`;
  const row = {
    attachment_id: attachmentId,
    client_attachment_id: input.clientAttachmentId ?? null,
    entity_type: "TICKET",
    entity_id: ticket.ticket_id,
    ticket_id: ticket.ticket_id,
    customer_id: ticket.customer_id,
    work_location_id: ticket.work_location_id ?? null,
    execution_id: activeExecution.execution_id,
    workflow_stage: input.workflowStage,
    category: input.category,
    other_description: input.otherDescription ?? null,
    media_type: input.mediaType,
    byte_size: input.byteSize,
    sha256: input.sha256,
    upload_state: "UPLOAD_AUTHORIZED",
    object_key: objectKey,
    upload_token_hash: uploadTokenHash,
    upload_token_expires_at: now + ATTACHMENT_LIMITS.UPLOAD_TOKEN_TTL_MS,
    uploaded_by: actor.userId,
    uploaded_by_role: actor.role,
    captured_by: actor.userId,
    captured_at: input.capturedAt,
    source: input.source,
    file_name: input.fileName ?? null,
    created_at: now,
    updated_at: now
  };

  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO attachments (
             attachment_id, client_attachment_id, entity_type, entity_id, ticket_id, customer_id,
             work_location_id, workflow_stage, category, other_description, media_type, byte_size,
             sha256, upload_state, object_key, upload_token_hash, upload_token_expires_at,
             uploaded_by, uploaded_by_role, captured_by, captured_at, source, file_name,
             created_at, updated_at, execution_id
           ) VALUES (?, ?, 'TICKET', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UPLOAD_AUTHORIZED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          row.attachment_id,
          row.client_attachment_id,
          row.entity_id,
          row.ticket_id,
          row.customer_id,
          row.work_location_id,
          row.workflow_stage,
          row.category,
          row.other_description,
          row.media_type,
          row.byte_size,
          row.sha256,
          row.object_key,
          row.upload_token_hash,
          row.upload_token_expires_at,
          row.uploaded_by,
          row.uploaded_by_role,
          row.captured_by,
          row.captured_at,
          row.source,
          row.file_name,
          row.created_at,
          row.updated_at,
          row.execution_id
        ),
      db
        .prepare(
          `INSERT INTO audit_events (
             audit_event_id, actor_user_id, actor_role, action_code,
             entity_type, entity_id, prior_version, new_version,
             reason_text, correlation_id, source, metadata_json, occurred_at
           ) VALUES (?, ?, ?, 'ATTACHMENT_UPLOAD_INTENT_CREATED', 'ATTACHMENT', ?, NULL, NULL, NULL, ?, ?, ?, ?)`
        )
        .bind(
          generateId("aud"),
          actor.userId,
          actor.role,
          attachmentId,
          correlationId,
          actor.authSource ?? "API",
          JSON.stringify({
            ticketId: ticket.ticket_id,
            workflowStage: input.workflowStage,
            category: input.category,
            mediaType: input.mediaType,
            byteSize: input.byteSize,
            sha256: input.sha256
          }),
          now
        )
    ]);
  } catch (err) {
    const mapped = mapDatabaseError(err);
    if (mapped) throw mapped;
    throw err;
  }

  return {
    status: 201,
    body: {
      data: mapAttachmentRow(row),
      uploadToken,
      uploadUrl: `/api/v1/attachments/${encodeURIComponent(attachmentId)}/content`,
      uploadTokenExpiresAt: row.upload_token_expires_at
    }
  };
}

async function markAttachmentFailure(db, row, state, failureReason, actor, now, correlationId) {
  await db.batch([
    db
      .prepare(
        `UPDATE attachments
         SET upload_state = ?, failure_reason = ?, updated_at = ?
         WHERE attachment_id = ? AND upload_state = ?`
      )
      .bind(state, failureReason, now, row.attachment_id, row.upload_state),
    db
      .prepare(
        `INSERT INTO audit_events (
           audit_event_id, actor_user_id, actor_role, action_code,
           entity_type, entity_id, prior_version, new_version,
           reason_text, correlation_id, source, metadata_json, occurred_at
         ) VALUES (?, ?, ?, ?, 'ATTACHMENT', ?, NULL, NULL, ?, ?, ?, ?, ?)`
      )
      .bind(
        generateId("aud"),
        actor.userId,
        actor.role,
        state === "INTEGRITY_FAILED" ? "ATTACHMENT_INTEGRITY_FAILED" : "ATTACHMENT_UPLOAD_REJECTED",
        row.attachment_id,
        failureReason,
        correlationId,
        actor.authSource ?? "API",
        JSON.stringify({ ticketId: row.ticket_id, failureReason }),
        now
      )
  ]);
}

async function loadR2Bytes(bucket, key) {
  const object = await bucket.get(key);
  if (!object) return null;
  const bytes = new Uint8Array(await object.arrayBuffer());
  return { object, bytes };
}

/**
 * Uploads bytes through the server. Validates size, SHA-256 and image/PDF structure
 * before the object is accepted and transitions D1 state to UPLOADED.
 * Calling again with the same bytes/attachment is idempotent.
 */
export async function uploadAttachmentContent(env, attachmentId, bytes, actor, { uploadToken = null, correlationId = null } = {}) {
  const db = env.DB;
  const row = await getAttachmentRow(db, attachmentId);
  if (!row) {
    throw attachmentError(404, ERROR_CODES.ATTACHMENT_NOT_FOUND, "Attachment was not found.");
  }

  let effectiveActor = actor;
  if (!effectiveActor) {
    const token = typeof uploadToken === "string" ? uploadToken.trim() : "";
    if (!token) {
      throw attachmentError(401, ERROR_CODES.UNAUTHENTICATED, "Authentication is required.");
    }
    const tokenHash = await sha256HexText(token);
    const now = nowUtcMs();
    if (tokenHash !== row.upload_token_hash || Number(row.upload_token_expires_at) <= now) {
      throw attachmentError(401, ERROR_CODES.UNAUTHENTICATED, "Upload authorization is invalid or expired.");
    }
    effectiveActor = {
      userId: row.uploaded_by,
      role: row.uploaded_by_role,
      authSource: "UPLOAD_TOKEN"
    };
  } else if (effectiveActor.userId !== row.uploaded_by) {
    throw attachmentError(403, ERROR_CODES.FORBIDDEN, "Only the uploader can upload this attachment.");
  }

  if (row.upload_state === "VERIFIED") {
    const bucket = env.ATTACHMENTS;
    if (!bucket) throw attachmentError(503, ERROR_CODES.FEATURE_DISABLED, "Private attachment storage is not configured.");
    const existing = await loadR2Bytes(bucket, row.object_key);
    if (!existing) throw attachmentError(409, ERROR_CODES.ATTACHMENT_INTEGRITY_FAILED, "Verified object is unavailable.");
    const hash = await sha256HexBytes(bytes);
    if (existing.bytes.length !== bytes.length || hash !== row.sha256 || bytes.length !== Number(row.byte_size)) {
      throw attachmentError(409, ERROR_CODES.OBJECT_KEY_CONFLICT, "Object key already contains different content.");
    }
    return { status: 200, body: { data: mapAttachmentRow(row) } };
  }
  if (["UPLOAD_REJECTED", "INTEGRITY_FAILED"].includes(row.upload_state)) {
    throw attachmentError(409, ERROR_CODES.ATTACHMENT_NOT_READY, "This attachment failed validation. Create a new upload intent.");
  }
  if (!["UPLOAD_AUTHORIZED", "UPLOADED"].includes(row.upload_state)) {
    throw attachmentError(409, ERROR_CODES.ATTACHMENT_NOT_READY, "Attachment is not ready for upload.");
  }

  const now = nowUtcMs();
  const actualBytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);

  if (actualBytes.length !== Number(row.byte_size)) {
    await markAttachmentFailure(db, row, "INTEGRITY_FAILED", "BYTE_SIZE_MISMATCH", effectiveActor, now, correlationId);
    throw attachmentError(409, ERROR_CODES.ATTACHMENT_INTEGRITY_FAILED, "Uploaded byte size does not match the declared size.");
  }
  const actualSha = await sha256HexBytes(actualBytes);
  if (actualSha !== row.sha256) {
    await markAttachmentFailure(db, row, "INTEGRITY_FAILED", "SHA256_MISMATCH", effectiveActor, now, correlationId);
    throw attachmentError(409, ERROR_CODES.ATTACHMENT_INTEGRITY_FAILED, "Uploaded content hash does not match the declared SHA-256.");
  }

  let dimensions;
  try {
    dimensions = inspectEvidenceBytes(row.media_type, actualBytes);
  } catch (err) {
    const code = err instanceof ApiError ? err.code : ERROR_CODES.ATTACHMENT_POLICY_REJECTED;
    const message = err instanceof ApiError ? err.message : "Evidence content is not valid.";
    await markAttachmentFailure(db, row, "UPLOAD_REJECTED", code, effectiveActor, now, correlationId);
    throw attachmentError(400, code, message, err instanceof ApiError ? err.fieldErrors : null);
  }

  const bucket = env.ATTACHMENTS;
  if (!bucket) {
    throw attachmentError(503, ERROR_CODES.FEATURE_DISABLED, "Private attachment storage is not configured.");
  }

  const existing = await loadR2Bytes(bucket, row.object_key);
  if (existing) {
    const existingHash = await sha256HexBytes(existing.bytes);
    const matches =
      existing.bytes.length === actualBytes.length &&
      existingHash === row.sha256 &&
      existing.object.customMetadata?.attachmentId === row.attachment_id;
    if (!matches) {
      throw attachmentError(409, ERROR_CODES.OBJECT_KEY_CONFLICT, "Object key already contains different content.");
    }
  } else {
    await bucket.put(row.object_key, actualBytes, {
      httpMetadata: { contentType: row.media_type },
      customMetadata: {
        attachmentId: row.attachment_id,
        sha256: row.sha256,
        byteSize: String(row.byte_size)
      }
    });
    const readBack = await loadR2Bytes(bucket, row.object_key);
    if (!readBack) {
      await markAttachmentFailure(db, row, "INTEGRITY_FAILED", "R2_WRITE_READBACK_MISSING", effectiveActor, now, correlationId);
      throw attachmentError(409, ERROR_CODES.ATTACHMENT_INTEGRITY_FAILED, "Stored object could not be read back.");
    }
    const readBackHash = await sha256HexBytes(readBack.bytes);
    if (
      readBackHash !== row.sha256 ||
      readBack.bytes.length !== Number(row.byte_size) ||
      readBack.object.customMetadata?.attachmentId !== row.attachment_id
    ) {
      await markAttachmentFailure(db, row, "INTEGRITY_FAILED", "R2_READBACK_MISMATCH", effectiveActor, now, correlationId);
      throw attachmentError(409, ERROR_CODES.ATTACHMENT_INTEGRITY_FAILED, "Stored object failed read-back verification.");
    }
  }

  try {
    await db.batch([
      db
        .prepare(
          `UPDATE attachments
           SET upload_state = 'UPLOADED', width_px = ?, height_px = ?,
               uploaded_at = ?, server_received_at = ?, updated_at = ?
           WHERE attachment_id = ? AND upload_state IN ('UPLOAD_AUTHORIZED', 'UPLOADED')`
        )
        .bind(
          dimensions.width ?? null,
          dimensions.height ?? null,
          now,
          now,
          now,
          row.attachment_id
        ),
      db
        .prepare(
          `INSERT INTO audit_events (
             audit_event_id, actor_user_id, actor_role, action_code,
             entity_type, entity_id, prior_version, new_version,
             reason_text, correlation_id, source, metadata_json, occurred_at
           ) VALUES (?, ?, ?, 'ATTACHMENT_UPLOADED', 'ATTACHMENT', ?, NULL, NULL, NULL, ?, ?, ?, ?)`
        )
        .bind(
          generateId("aud"),
          effectiveActor.userId,
          effectiveActor.role,
          row.attachment_id,
          correlationId,
          effectiveActor.authSource ?? "API",
          JSON.stringify({
            ticketId: row.ticket_id,
            sha256: row.sha256,
            byteSize: Number(row.byte_size),
            width: dimensions.width ?? null,
            height: dimensions.height ?? null
          }),
          now
        )
    ]);
  } catch (err) {
    const mapped = mapDatabaseError(err);
    if (mapped) throw mapped;
    throw err;
  }

  const updated = await getAttachmentRow(db, attachmentId);
  return { status: 200, body: { data: mapAttachmentRow(updated) } };
}

/**
 * Reads the object back from R2, recalculates SHA-256 and only then marks it VERIFIED.
 */
export async function confirmAttachment(env, attachmentId, actor, correlationId = null, { uploadToken = null } = {}) {
  const db = env.DB;
  const row = await getAttachmentRow(db, attachmentId);
  if (!row) {
    throw attachmentError(404, ERROR_CODES.ATTACHMENT_NOT_FOUND, "Attachment was not found.");
  }
  let effectiveActor = actor;
  if (!effectiveActor) {
    const token = typeof uploadToken === "string" ? uploadToken.trim() : "";
    if (!token) throw attachmentError(401, ERROR_CODES.UNAUTHENTICATED, "Authentication is required.");
    const tokenHash = await sha256HexText(token);
    if (tokenHash !== row.upload_token_hash || Number(row.upload_token_expires_at) <= nowUtcMs()) {
      throw attachmentError(401, ERROR_CODES.UNAUTHENTICATED, "Upload authorization is invalid or expired.");
    }
    effectiveActor = { userId: row.uploaded_by, role: row.uploaded_by_role, authSource: "UPLOAD_TOKEN" };
  } else if (effectiveActor.userId !== row.uploaded_by) {
    throw attachmentError(403, ERROR_CODES.FORBIDDEN, "Only the uploader can confirm this attachment.");
  }
  if (row.upload_state === "VERIFIED") {
    return { status: 200, body: { data: mapAttachmentRow(row) } };
  }
  if (row.upload_state !== "UPLOADED") {
    throw attachmentError(409, ERROR_CODES.ATTACHMENT_NOT_READY, "Attachment must be uploaded before confirmation.");
  }
  const bucket = env.ATTACHMENTS;
  if (!bucket) throw attachmentError(503, ERROR_CODES.FEATURE_DISABLED, "Private attachment storage is not configured.");
  const stored = await loadR2Bytes(bucket, row.object_key);
  const now = nowUtcMs();
  if (!stored) {
    throw attachmentError(409, ERROR_CODES.ATTACHMENT_INTEGRITY_FAILED, "Stored object is missing. Retry upload with the same attachment.");
  }
  const storedHash = await sha256HexBytes(stored.bytes);
  if (
    storedHash !== row.sha256 ||
    stored.bytes.length !== Number(row.byte_size) ||
    stored.object.customMetadata?.attachmentId !== row.attachment_id
  ) {
    await markAttachmentFailure(db, row, "INTEGRITY_FAILED", "CONFIRM_READBACK_MISMATCH", effectiveActor, now, correlationId);
    throw attachmentError(409, ERROR_CODES.ATTACHMENT_INTEGRITY_FAILED, "Stored object failed integrity verification.");
  }

  await db.batch([
    db
      .prepare(
        `UPDATE attachments
         SET upload_state = 'VERIFIED', verified_at = ?, updated_at = ?
         WHERE attachment_id = ? AND upload_state = 'UPLOADED'`
      )
      .bind(now, now, row.attachment_id),
    db
      .prepare(
        `INSERT INTO audit_events (
           audit_event_id, actor_user_id, actor_role, action_code,
           entity_type, entity_id, prior_version, new_version,
           reason_text, correlation_id, source, metadata_json, occurred_at
         ) VALUES (?, ?, ?, 'ATTACHMENT_VERIFIED', 'ATTACHMENT', ?, NULL, NULL, NULL, ?, ?, ?, ?)`
      )
      .bind(
        generateId("aud"),
        effectiveActor.userId,
        effectiveActor.role,
        row.attachment_id,
        correlationId,
        effectiveActor.authSource ?? "API",
        JSON.stringify({ ticketId: row.ticket_id, sha256: row.sha256, byteSize: Number(row.byte_size) }),
        now
      )
  ]);
  const updated = await getAttachmentRow(db, attachmentId);
  return { status: 200, body: { data: mapAttachmentRow(updated) } };
}

/**
 * Returns attachment metadata if the actor can access the Ticket.
 */
export async function getAttachmentMetadata(db, attachmentId, actor, { includeContentUrl = true } = {}) {
  const row = await getAttachmentRow(db, attachmentId);
  if (!row) return null;
  const ticket = await getTicketRowForAttachment(db, row.ticket_id);
  if (!ticket || !isTicketRowInScope(actor, ticket)) return null;
  const mapped = mapAttachmentRow(row);
  if (!includeContentUrl) delete mapped.contentUrl;
  if (actor.userId !== row.uploaded_by && row.upload_state !== "VERIFIED") {
    // Do not expose incomplete upload metadata to other users.
    return null;
  }
  return mapped;
}

/**
 * Returns private object bytes for an authorized verified attachment.
 */
export async function getAttachmentBytes(env, attachmentId, actor) {
  const db = env.DB;
  const row = await getAttachmentRow(db, attachmentId);
  if (!row) return null;
  const ticket = await getTicketRowForAttachment(db, row.ticket_id);
  if (!ticket || !isTicketRowInScope(actor, ticket)) return null;
  if (row.upload_state !== "VERIFIED") {
    throw attachmentError(409, ERROR_CODES.ATTACHMENT_NOT_READY, "Attachment is not verified for download.");
  }
  const bucket = env.ATTACHMENTS;
  if (!bucket) throw attachmentError(503, ERROR_CODES.FEATURE_DISABLED, "Private attachment storage is not configured.");
  const stored = await loadR2Bytes(bucket, row.object_key);
  if (!stored) {
    throw attachmentError(409, ERROR_CODES.ATTACHMENT_INTEGRITY_FAILED, "Stored evidence object is unavailable.");
  }
  return { row, bytes: stored.bytes };
}

export { auditAttachment };
