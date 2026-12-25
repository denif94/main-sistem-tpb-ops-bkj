import {
  buildCommandAccepted,
  commandError,
  gatedReceiptStatement
} from "../lib/commands.js";
import { ApiError, ERROR_CODES, mapDatabaseError } from "../lib/errors.js";
import { generateId, nowUtcMs } from "../lib/ids.js";
import {
  WORK_STAGE_DEFINITIONS,
  allowedCategoriesForStage,
  getStageDefinition
} from "../lib/evidence-constants.js";
import {
  isFieldExecutionRole,
  isTicketRowInScope,
  ROLES
} from "../auth/authorization.js";

function safeJson(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function mapStageRow(row) {
  return {
    stageRecordId: row.stage_record_id,
    ticketId: row.ticket_id,
    executionId: row.execution_id,
    stageCode: row.stage_code,
    sequence: Number(row.stage_sequence),
    label: getStageDefinition(row.stage_code)?.label ?? row.stage_code,
    outcomeCode: row.outcome_code,
    checklist: safeJson(row.checklist_json, {}),
    identityChanges: row.identity_changes_json ? safeJson(row.identity_changes_json, []) : [],
    evidenceAttachmentIds: safeJson(row.evidence_ids_json, []),
    note: row.note ?? null,
    completedBy: row.completed_by,
    completedAt: Number(row.completed_at),
    ticketVersion: Number(row.ticket_version),
    commandId: row.command_id
  };
}

async function getTicketRow(db, ticketId) {
  return db
    .prepare(
      `SELECT t.ticket_id, t.ticket_kind, t.ticket_type, t.customer_id, t.work_location_id,
              t.status, t.version, t.ticket_ref
       FROM tickets t WHERE t.ticket_id = ?`
    )
    .bind(ticketId)
    .first();
}

function commandStaleError(db, ticketId, expectedVersion, commandId) {
  return db
    .prepare(`SELECT * FROM tickets WHERE ticket_id = ?`)
    .bind(ticketId)
    .first()
    .then((current) => {
      if (!current) {
        return commandError(new ApiError(404, ERROR_CODES.TICKET_NOT_FOUND, "Ticket was not found."), commandId);
      }
      return commandError(
        new ApiError(409, ERROR_CODES.STALE_VERSION, "This Ticket was modified by another request. Reload the latest version and try again."),
        commandId,
        {
          preserveLocalPayload: true,
          canonical: { entityId: current.ticket_id, version: current.version, status: current.status }
        }
      );
    });
}

/**
 * Completes the next required work stage for the active execution.
 * All checks are server-side; evidence must already be VERIFIED and belong to this Ticket/stage.
 */
export async function completeWorkStage(db, ticketId, { expectedVersion, commandId, payloadHash }, payload, actor, correlationId) {
  const ticket = await getTicketRow(db, ticketId);
  if (!ticket || !isTicketRowInScope(actor, ticket)) {
    throw commandError(new ApiError(404, ERROR_CODES.TICKET_NOT_FOUND, "Ticket was not found."), commandId);
  }
  if (ticket.version !== expectedVersion) {
    throw await commandStaleError(db, ticketId, expectedVersion, commandId);
  }
  if (!isFieldExecutionRole(actor)) {
    throw commandError(new ApiError(403, ERROR_CODES.FORBIDDEN, "This role cannot complete Ticket work stages."), commandId);
  }
  if (ticket.status !== "IN_PROGRESS") {
    throw commandError(
      new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Work stages can be completed only while the Ticket is IN_PROGRESS."),
      commandId,
      { preserveLocalPayload: true, canonical: { entityId: ticket.ticket_id, version: ticket.version, status: ticket.status } }
    );
  }
  const activeExecution = await db
    .prepare(`SELECT * FROM ticket_executions WHERE ticket_id = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1`)
    .bind(ticketId)
    .first();
  if (!activeExecution) {
    throw commandError(new ApiError(409, ERROR_CODES.EXECUTION_MISSING, "No active execution exists for this Ticket."), commandId);
  }
  if (activeExecution.technician_id !== actor.userId) {
    throw commandError(new ApiError(403, ERROR_CODES.CLAIM_NOT_OWNED, "Only the active execution owner can complete this work stage."), commandId);
  }
  const activeClaim = await db
    .prepare(`SELECT * FROM ticket_claims WHERE ticket_id = ? AND state = 'ACTIVE' ORDER BY created_at DESC LIMIT 1`)
    .bind(ticketId)
    .first();
  if (!activeClaim || activeClaim.assigned_to !== actor.userId) {
    throw commandError(new ApiError(403, ERROR_CODES.CLAIM_NOT_OWNED, "Execution owner does not match the active claim owner."), commandId);
  }

  const stagesRes = await db
    .prepare(
      `SELECT * FROM ticket_work_stages
       WHERE ticket_id = ? AND execution_id = ?
       ORDER BY stage_sequence ASC, completed_at ASC`
    )
    .bind(ticketId, activeExecution.execution_id)
    .all();
  const completedStages = stagesRes.results ?? [];
  const existing = completedStages.find((s) => s.stage_code === payload.stageCode);
  if (existing) {
    throw commandError(
      new ApiError(409, ERROR_CODES.STAGE_ALREADY_COMPLETED, "This work stage was already completed for the active execution."),
      commandId
    );
  }
  const nextStage = WORK_STAGE_DEFINITIONS[completedStages.length] ?? null;
  if (!nextStage || nextStage.code !== payload.stageCode) {
    throw commandError(
      new ApiError(
        409,
        ERROR_CODES.STAGE_OUT_OF_ORDER,
        nextStage
          ? `Work stages must be completed in order. Next required stage is ${nextStage.code}.`
          : "All six work stages are already completed for this execution."
      ),
      commandId,
      { preserveLocalPayload: true }
    );
  }

  const attachmentRes = await Promise.all(
    payload.evidenceAttachmentIds.map((id) =>
      db.prepare(`SELECT * FROM attachments WHERE attachment_id = ?`).bind(id).first()
    )
  );
  const attachments = attachmentRes.filter(Boolean);
  if (attachments.length !== payload.evidenceAttachmentIds.length) {
    throw commandError(
      new ApiError(400, ERROR_CODES.EVIDENCE_INCOMPLETE, "One or more evidence attachments were not found.", {
        evidenceAttachmentIds: "Use verified attachments belonging to this Ticket and stage."
      }),
      commandId
    );
  }
  const allowedCategories = allowedCategoriesForStage(payload.stageCode);
  for (const attachment of attachments) {
    if (attachment.ticket_id !== ticketId) {
      throw commandError(
        new ApiError(400, ERROR_CODES.EVIDENCE_INCOMPLETE, "Evidence attachment belongs to a different Ticket.", {
          evidenceAttachmentIds: "All evidence must belong to this Ticket."
        }),
        commandId
      );
    }
    if (attachment.execution_id !== activeExecution.execution_id) {
      throw commandError(
        new ApiError(400, ERROR_CODES.EVIDENCE_INCOMPLETE, "Evidence attachment belongs to a different execution.", {
          evidenceAttachmentIds: "All evidence must belong to the active execution."
        }),
        commandId
      );
    }
    if (attachment.workflow_stage !== payload.stageCode) {
      throw commandError(
        new ApiError(400, ERROR_CODES.EVIDENCE_INCOMPLETE, "Evidence attachment belongs to a different workflow stage.", {
          evidenceAttachmentIds: "All evidence must match the completed stage."
        }),
        commandId
      );
    }
    if (attachment.upload_state !== "VERIFIED") {
      throw commandError(
        new ApiError(400, ERROR_CODES.EVIDENCE_INCOMPLETE, "Evidence attachment has not passed server verification.", {
          evidenceAttachmentIds: "Upload and verify all evidence before completing the stage."
        }),
        commandId
      );
    }
    if (!allowedCategories.includes(attachment.category)) {
      throw commandError(
        new ApiError(400, ERROR_CODES.EVIDENCE_INCOMPLETE, "Evidence category is not valid for this stage.", {
          evidenceAttachmentIds: "Use an allowed evidence category for the stage."
        }),
        commandId
      );
    }
  }
  if (ticket.ticket_kind === "REPORT" && payload.stageCode === "HANDOVER") {
    const hasFinalPdf = attachments.some(
      (a) => a.category === "FINAL_DOCUMENT" && a.media_type === "application/pdf"
    );
    if (!hasFinalPdf) {
      throw commandError(
        new ApiError(400, ERROR_CODES.EVIDENCE_INCOMPLETE, "Report Ticket final stage requires a verified final PDF document.", {
          evidenceAttachmentIds: "Upload the final PDF as FINAL_DOCUMENT evidence."
        }),
        commandId
      );
    }
  }
  if (ticket.ticket_kind !== "REPORT") {
    const nonPhoto = attachments.find((a) => a.media_type !== "image/jpeg");
    if (nonPhoto) {
      throw commandError(
        new ApiError(400, ERROR_CODES.ATTACHMENT_POLICY_REJECTED, "Operational field evidence must be JPEG photos.", {
          evidenceAttachmentIds: "Operational Ticket stages accept JPEG photos only."
        }),
        commandId
      );
    }
  }
  if (payload.identityChanges.length > 0) {
    for (const change of payload.identityChanges) {
      const oldAttachment = attachments.find((a) => a.attachment_id === change.oldEvidenceAttachmentId);
      const newAttachment = attachments.find((a) => a.attachment_id === change.newEvidenceAttachmentId);
      if (!oldAttachment || oldAttachment.category !== "IDENTITY_OLD") {
        throw commandError(
          new ApiError(400, ERROR_CODES.EVIDENCE_INCOMPLETE, "Old identity evidence must use category IDENTITY_OLD.", {
            identityChanges: "Upload old and new identity evidence separately."
          }),
          commandId
        );
      }
      if (!newAttachment || newAttachment.category !== "IDENTITY_NEW") {
        throw commandError(
          new ApiError(400, ERROR_CODES.EVIDENCE_INCOMPLETE, "New identity evidence must use category IDENTITY_NEW.", {
            identityChanges: "Upload old and new identity evidence separately."
          }),
          commandId
        );
      }
    }
  }

  const now = nowUtcMs();
  const nextVersion = ticket.version + 1;
  const stageRecordId = generateId("stg");
  const eventId = generateId("evt");
  const auditId = generateId("aud");
  const responseBody = buildCommandAccepted({
    commandId,
    ticketId,
    version: nextVersion,
    status: "IN_PROGRESS",
    extra: { stageCode: payload.stageCode, stageSequence: payload.stageSequence }
  });

  const statements = [
    db
      .prepare(
        `UPDATE tickets
         SET version = version + 1, updated_at = ?
         WHERE ticket_id = ? AND version = ? AND status = 'IN_PROGRESS'`
      )
      .bind(now, ticketId, expectedVersion),
    db
      .prepare(
        `INSERT INTO ticket_work_stages (
           stage_record_id, ticket_id, execution_id, stage_code, stage_sequence,
           outcome_code, checklist_json, identity_changes_json, evidence_ids_json,
           note, completed_by, completed_at, ticket_version, command_id
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
      )
      .bind(
        stageRecordId,
        ticketId,
        activeExecution.execution_id,
        payload.stageCode,
        payload.stageSequence,
        payload.outcomeCode,
        JSON.stringify(payload.checklist),
        payload.identityChanges.length > 0 ? JSON.stringify(payload.identityChanges) : null,
        JSON.stringify(payload.evidenceAttachmentIds),
        payload.note ?? null,
        actor.userId,
        now,
        nextVersion,
        commandId,
        ticketId,
        nextVersion
      ),
    db
      .prepare(
        `INSERT INTO ticket_events (
           ticket_event_id, ticket_id, event_type, actor_user_id, actor_role,
           occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json
         )
         SELECT ?, ?, 'WORK_STAGE_COMPLETED', ?, ?, ?, 'IN_PROGRESS', 'IN_PROGRESS', ?, ?, NULL, ?
         WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
      )
      .bind(
        eventId,
        ticketId,
        actor.userId,
        actor.role,
        now,
        nextVersion,
        commandId,
        JSON.stringify({
          stageRecordId,
          stageCode: payload.stageCode,
          stageSequence: payload.stageSequence,
          outcomeCode: payload.outcomeCode,
          evidenceAttachmentIds: payload.evidenceAttachmentIds,
          identityChanges: payload.identityChanges.length,
          executionId: activeExecution.execution_id
        }),
        ticketId,
        nextVersion
      ),
    db
      .prepare(
        `INSERT INTO audit_events (
           audit_event_id, actor_user_id, actor_role, action_code,
           entity_type, entity_id, prior_version, new_version,
           reason_text, correlation_id, source, metadata_json, occurred_at
         )
         SELECT ?, ?, ?, 'TICKET_WORK_STAGE_COMPLETED', 'TICKET', ?, ?, ?, NULL, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
      )
      .bind(
        auditId,
        actor.userId,
        actor.role,
        ticketId,
        ticket.version,
        nextVersion,
        correlationId,
        actor.authSource,
        JSON.stringify({
          ticketRef: ticket.ticket_ref,
          stageRecordId,
          stageCode: payload.stageCode,
          stageSequence: payload.stageSequence,
          evidenceAttachmentIds: payload.evidenceAttachmentIds
        }),
        now,
        ticketId,
        nextVersion
      ),
    gatedReceiptStatement(db, {
      commandId,
      actor,
      commandType: "COMPLETE_WORK_STAGE",
      ticketId,
      payloadHash,
      resultStatus: 200,
      resultBody: responseBody,
      now,
      nextVersion
    })
  ];

  let results;
  try {
    results = await db.batch(statements);
  } catch (err) {
    const msg = String(err?.message ?? "");
    if (msg.includes("UNIQUE constraint failed") && msg.includes("ticket_work_stages")) {
      throw commandError(
        new ApiError(409, ERROR_CODES.STAGE_ALREADY_COMPLETED, "This work stage was already completed for the active execution."),
        commandId
      );
    }
    const mapped = mapDatabaseError(err);
    if (mapped) throw commandError(mapped, commandId);
    throw err;
  }
  const changes = results?.[0]?.meta?.changes;
  if (changes !== 1) {
    throw await commandStaleError(db, ticketId, expectedVersion, commandId);
  }
  return { status: 200, body: responseBody };
}

export async function getCompletionStageState(db, ticketId, executionId) {
  const stagesRes = await db
    .prepare(
      `SELECT * FROM ticket_work_stages
       WHERE ticket_id = ? AND execution_id = ?
       ORDER BY stage_sequence ASC`
    )
    .bind(ticketId, executionId)
    .all();
  const stages = (stagesRes.results ?? []).map(mapStageRow);
  const attachmentRes = await db
    .prepare(
      `SELECT attachment_id, workflow_stage, media_type, category
       FROM attachments
       WHERE ticket_id = ? AND execution_id = ? AND upload_state = 'VERIFIED'`
    )
    .bind(ticketId, executionId)
    .all();
  const verifiedById = new Map((attachmentRes.results ?? []).map((row) => [row.attachment_id, row]));
  const missingStages = [];
  let hasFinalPdf = false;
  for (const def of WORK_STAGE_DEFINITIONS) {
    const completed = stages.find((s) => s.stageCode === def.code);
    const allowed = allowedCategoriesForStage(def.code);
    const evidenceValid =
      Boolean(completed) &&
      completed.executionId === executionId &&
      completed.evidenceAttachmentIds.length > 0 &&
      completed.evidenceAttachmentIds.every((id) => {
        const att = verifiedById.get(id);
        return Boolean(
          att &&
            att.workflow_stage === def.code &&
            allowed.includes(att.category)
        );
      });
    if (!evidenceValid) {
      missingStages.push(def.code);
      continue;
    }
    if (
      def.code === "HANDOVER" &&
      completed.evidenceAttachmentIds.some((id) => {
        const att = verifiedById.get(id);
        return att && att.category === "FINAL_DOCUMENT" && att.media_type === "application/pdf";
      })
    ) {
      hasFinalPdf = true;
    }
  }
  return { stages, missingStages, hasFinalPdf };
}
