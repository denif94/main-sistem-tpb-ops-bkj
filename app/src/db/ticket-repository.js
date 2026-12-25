import { isEligibleSupervisor, LOCAL_DEV_SUPERVISORS } from "../config/supervisors.js";
import {
  ROLES,
  buildTicketScopeSql,
  canAccessCustomer,
  canAccessLocation,
  isFieldExecutionRole,
  isTicketRowInScope,
  scopeFilter
} from "../auth/authorization.js";
import {
  buildCommandAccepted,
  commandError,
  gatedReceiptStatement,
  handleReceiptReplay,
  unconditionalReceiptStatement
} from "../lib/commands.js";
import { ApiError, ERROR_CODES, mapDatabaseError } from "../lib/errors.js";
import { generateId, nowUtcMs } from "../lib/ids.js";
import {
  ACTIONABLE_TICKET_STATUSES,
  OPERATIONAL_TICKET_TYPES,
  PENDING_REASONS,
  REVISION_REASONS,
  TERMINAL_TICKET_STATUSES,
  TICKET_TYPE_LABELS
} from "../lib/ticket-constants.js";
import { getWitaYear } from "../lib/wita.js";
import { WORK_STAGE_DEFINITIONS, getStageRequirements } from "../lib/evidence-constants.js";
import { mapAttachmentRow } from "./attachment-repository.js";
import { getCompletionStageState, mapStageRow } from "./evidence-repository.js";

const QUEUE_PAGE_SIZE = 10;

function supervisorDisplayName(userId) {
  return LOCAL_DEV_SUPERVISORS.find((u) => u.userId === userId)?.displayName ?? userId;
}

function mapTicketSummary(row) {
  return {
    ticketId: row.ticket_id,
    ticketRef: row.ticket_ref,
    ticketKind: row.ticket_kind,
    ticketType: row.ticket_type,
    ticketTypeLabel: TICKET_TYPE_LABELS[row.ticket_type] ?? row.ticket_type,
    customerId: row.customer_id,
    customerCode: row.customer_code ?? null,
    customerName: row.customer_name ?? null,
    workLocationId: row.work_location_id ?? null,
    workLocationCode: row.work_location_code ?? null,
    workLocationName: row.work_location_name ?? null,
    vehicleId: row.vehicle_id ?? null,
    priority: row.priority,
    status: row.status,
    summary: row.summary,
    createdBy: row.created_by,
    verifierUserId: row.verifier_user_id,
    verifierDisplayName: supervisorDisplayName(row.verifier_user_id),
    pendingReasonCode: row.pending_reason_code ?? null,
    pendingReasonLabel: row.pending_reason_code ? PENDING_REASONS[row.pending_reason_code] ?? row.pending_reason_code : null,
    revisionReasonCode: row.revision_reason_code ?? null,
    revisionReasonLabel: row.revision_reason_code
      ? REVISION_REASONS[row.revision_reason_code] ?? row.revision_reason_code
      : null,
    activeClaimUserId: row.active_claim_user_id ?? null,
    activeExecutionUserId: row.active_execution_user_id ?? null,
    dueAt: row.due_at ?? null,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapClaimRow(row) {
  return {
    claimId: row.claim_id,
    ticketId: row.ticket_id,
    claimMode: row.claim_mode,
    requestedBy: row.requested_by,
    assignedTo: row.assigned_to,
    assignedBy: row.assigned_by ?? null,
    state: row.state,
    createdAt: row.created_at,
    endedAt: row.ended_at ?? null,
    endReasonCode: row.end_reason_code ?? null,
    version: row.version
  };
}

function mapExecutionRow(row) {
  return {
    executionId: row.execution_id,
    ticketId: row.ticket_id,
    technicianId: row.technician_id,
    startedBy: row.started_by,
    startedAt: row.started_at,
    endedAt: row.ended_at ?? null,
    endReasonCode: row.end_reason_code ?? null,
    version: row.version
  };
}

function mapSubmissionRow(row) {
  let evidenceRefs = [];
  try {
    const parsed = JSON.parse(row.evidence_refs_json);
    if (Array.isArray(parsed)) evidenceRefs = parsed;
  } catch {
    evidenceRefs = [];
  }
  return {
    submissionId: row.submission_id,
    ticketId: row.ticket_id,
    submissionKind: row.submission_kind,
    submittedBy: row.submitted_by,
    submittedAt: row.submitted_at,
    note: row.note ?? null,
    evidenceRefs,
    finalOutputRef: row.final_output_ref ?? null
  };
}

function mapEventRow(row) {
  return {
    ticketEventId: row.ticket_event_id,
    ticketId: row.ticket_id,
    eventType: row.event_type,
    actorUserId: row.actor_user_id,
    actorRole: row.actor_role,
    occurredAt: row.occurred_at,
    priorStatus: row.prior_status ?? null,
    newStatus: row.new_status ?? null,
    ticketVersion: row.ticket_version,
    commandId: row.command_id ?? null,
    reasonCode: row.reason_code ?? null,
    metadata: row.metadata_json ? safeJsonParse(row.metadata_json) : null
  };
}

function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const TICKET_SELECT = `
  SELECT
    t.*,
    c.customer_code,
    c.customer_name,
    wl.location_code AS work_location_code,
    wl.location_name AS work_location_name,
    (
      SELECT tc.assigned_to FROM ticket_claims tc
      WHERE tc.ticket_id = t.ticket_id AND tc.state = 'ACTIVE'
      ORDER BY tc.created_at DESC LIMIT 1
    ) AS active_claim_user_id,
    (
      SELECT te.technician_id FROM ticket_executions te
      WHERE te.ticket_id = t.ticket_id AND te.ended_at IS NULL
      ORDER BY te.started_at DESC LIMIT 1
    ) AS active_execution_user_id
  FROM tickets t
  INNER JOIN customers c ON c.customer_id = t.customer_id
  LEFT JOIN work_locations wl ON wl.work_location_id = t.work_location_id
`;

async function getTicketRowById(db, ticketId) {
  return db.prepare(`${TICKET_SELECT} WHERE t.ticket_id = ?`).bind(ticketId).first();
}

async function getActiveClaimRow(db, ticketId) {
  return db
    .prepare(
      `SELECT * FROM ticket_claims WHERE ticket_id = ? AND state = 'ACTIVE' ORDER BY created_at DESC LIMIT 1`
    )
    .bind(ticketId)
    .first();
}

async function getActiveExecutionRow(db, ticketId) {
  return db
    .prepare(
      `SELECT * FROM ticket_executions WHERE ticket_id = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1`
    )
    .bind(ticketId)
    .first();
}

async function getLatestExecutionRow(db, ticketId) {
  return db
    .prepare(`SELECT * FROM ticket_executions WHERE ticket_id = ? ORDER BY started_at DESC LIMIT 1`)
    .bind(ticketId)
    .first();
}

async function getLatestSubmissionRow(db, ticketId) {
  return db
    .prepare(`SELECT * FROM ticket_submissions WHERE ticket_id = ? ORDER BY submitted_at DESC, rowid DESC LIMIT 1`)
    .bind(ticketId)
    .first();
}

function notFound(commandId) {
  return commandError(new ApiError(404, ERROR_CODES.TICKET_NOT_FOUND, "Ticket was not found."), commandId);
}

function requireTicketExists(row, commandId) {
  if (!row) throw notFound(commandId);
  return row;
}

function assertTicketInScope(actor, ticket, commandId = null) {
  if (!isTicketRowInScope(actor, ticket)) {
    throw notFound(commandId);
  }
}

async function canUseVerifier(db, actor, verifierUserId) {
  if (actor?.authSource === "DEV_ADAPTER_NON_PRODUCTION" && isEligibleSupervisor(verifierUserId)) {
    return true;
  }
  const row = await db
    .prepare(`SELECT role, status FROM users WHERE user_id = ?`)
    .bind(verifierUserId)
    .first();
  return Boolean(row && row.role === "SUPERVISOR" && row.status === "ACTIVE");
}

function staleVersionError(ticket, commandId) {
  return commandError(
    new ApiError(
      409,
      ERROR_CODES.STALE_VERSION,
      "This Ticket was modified by another request. Reload the latest version and try again."
    ),
    commandId,
    {
      preserveLocalPayload: true,
      canonical: { entityId: ticket.ticket_id, version: ticket.version, status: ticket.status }
    }
  );
}

function assertExpectedVersion(ticket, expectedVersion, commandId) {
  if (ticket.version !== expectedVersion) {
    throw staleVersionError(ticket, commandId);
  }
}

function updateMetaChanges(results) {
  const meta = results?.[0]?.meta;
  return meta && typeof meta.changes === "number" ? meta.changes : 0;
}

async function runTicketBatch(db, statements, commandId) {
  try {
    return await db.batch(statements);
  } catch (err) {
    const mapped = mapDatabaseError(err);
    if (mapped) throw commandError(mapped, commandId);
    throw err;
  }
}

function eventInsertStatement(db, { eventId, ticketId, eventType, actorUserId, actorRole, now, priorStatus, newStatus, nextVersion, commandId, reasonCode = null, metadata = null }) {
  return db
    .prepare(
      `INSERT INTO ticket_events (
         ticket_event_id, ticket_id, event_type, actor_user_id, actor_role,
         occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json
       )
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
    )
    .bind(
      eventId,
      ticketId,
      eventType,
      actorUserId,
      actorRole,
      now,
      priorStatus ?? null,
      newStatus ?? null,
      nextVersion,
      commandId ?? null,
      reasonCode,
      metadata ? JSON.stringify(metadata) : null,
      ticketId,
      nextVersion
    );
}

function auditInsertStatement(db, { auditId, actorUserId, actorRole, actionCode, ticketId, priorVersion, newVersion, reasonText, correlationId, source, metadata, now }) {
  return db
    .prepare(
      `INSERT INTO audit_events (
         audit_event_id, actor_user_id, actor_role, action_code,
         entity_type, entity_id, prior_version, new_version,
         reason_text, correlation_id, source, metadata_json, occurred_at
       )
       SELECT ?, ?, ?, ?, 'TICKET', ?, ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
    )
    .bind(
      auditId,
      actorUserId,
      actorRole,
      actionCode,
      ticketId,
      priorVersion ?? null,
      newVersion,
      reasonText ?? null,
      correlationId,
      source,
      metadata ? JSON.stringify(metadata) : null,
      now,
      ticketId,
      newVersion
    );
}

export async function createTicket(db, input, actor, correlationId, { commandId, payloadHash }) {
  const now = nowUtcMs();

  const customer = await db
    .prepare(`SELECT customer_id, customer_name, status FROM customers WHERE customer_id = ?`)
    .bind(input.customerId)
    .first();
  if (!customer) {
    throw commandError(
      new ApiError(404, ERROR_CODES.CUSTOMER_NOT_FOUND, "Referenced Customer does not exist.", {
        customerId: "Select a valid existing Customer."
      }),
      commandId
    );
  }
  if (customer.status !== "ACTIVE") {
    throw commandError(
      new ApiError(400, ERROR_CODES.CUSTOMER_INACTIVE, "Customer is inactive and cannot receive new Tickets.", {
        customerId: "Select an active Customer."
      }),
      commandId
    );
  }

  if (input.ticketKind === "OPERATIONAL") {
    const location = await db
      .prepare(`SELECT work_location_id, customer_id, status FROM work_locations WHERE work_location_id = ?`)
      .bind(input.workLocationId)
      .first();
    if (!location || !canAccessLocation(actor, input.workLocationId)) {
      throw commandError(
        new ApiError(404, ERROR_CODES.LOCATION_NOT_FOUND, "Referenced Work Location does not exist.", {
          workLocationId: "Select a valid Work Location."
        }),
        commandId
      );
    }
    if (location.customer_id !== input.customerId) {
      throw commandError(
        new ApiError(
          400,
          ERROR_CODES.CUSTOMER_LOCATION_MISMATCH,
          "Work Location does not belong to the selected Customer.",
          { workLocationId: "Work Location must belong to the selected Customer." }
        ),
        commandId
      );
    }
    if (location.status !== "ACTIVE") {
      throw commandError(
        new ApiError(400, ERROR_CODES.LOCATION_INACTIVE, "Work Location is inactive.", {
          workLocationId: "Select an active Work Location."
        }),
        commandId
      );
    }
  } else if (!canAccessCustomer(actor, input.customerId)) {
    throw commandError(
      new ApiError(404, ERROR_CODES.CUSTOMER_NOT_FOUND, "Referenced Customer does not exist.", {
        customerId: "Select a valid existing Customer."
      }),
      commandId
    );
  }

  if (!(await canUseVerifier(db, actor, input.verifierUserId))) {
    throw commandError(
      new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Selected Supervisor verifier is not eligible.", {
        verifierUserId: "Select an eligible active Supervisor."
      }),
      commandId
    );
  }
  if (input.verifierUserId === actor.userId) {
    throw commandError(
      new ApiError(400, ERROR_CODES.VERIFIER_FORBIDDEN, "A Ticket creator cannot be the selected verifier.", {
        verifierUserId: "Select a different Supervisor. No self-verification is allowed."
      }),
      commandId
    );
  }

  const year = getWitaYear(now);
  const seqKey = `TICKET:${year}`;
  const seqRow = await db
    .prepare(
      `INSERT INTO reference_sequences (seq_key, last_value, updated_at)
       VALUES (?, 1, ?)
       ON CONFLICT(seq_key) DO UPDATE SET last_value = last_value + 1, updated_at = excluded.updated_at
       RETURNING last_value`
    )
    .bind(seqKey, now)
    .first();
  const nextSeq = Number(seqRow?.last_value);
  if (!Number.isInteger(nextSeq) || nextSeq < 1) {
    throw new Error("Reference sequence allocation failed.");
  }
  const ticketRef = `TPB-TKT-${year}-${String(nextSeq).padStart(6, "0")}`;

  const ticketId = generateId("tkt");
  const eventId = generateId("evt");
  const auditId = generateId("aud");
  const nextVersion = 1;
  const report = input.report;

  const responseBody = buildCommandAccepted({
    commandId,
    ticketId,
    version: nextVersion,
    status: "QUEUED",
    extra: {
      ticketRef,
      ticketNumber: ticketRef,
      ticketKind: input.ticketKind,
      ticketType: input.ticketType
    }
  });

  const statements = [
    db
      .prepare(
        `INSERT INTO tickets (
           ticket_id, ticket_ref, ticket_kind, ticket_type, customer_id, work_location_id, vehicle_id,
           priority, summary, status, created_by, verifier_user_id,
           report_title, report_category, period_start, period_end,
           request_source, requestor_name, requestor_contact,
           version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUEUED', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .bind(
        ticketId,
        ticketRef,
        input.ticketKind,
        input.ticketType,
        input.customerId,
        input.workLocationId ?? null,
        input.vehicleId ?? null,
        input.priority,
        input.summary,
        actor.userId,
        input.verifierUserId,
        report?.reportTitle ?? null,
        report?.reportCategory ?? null,
        report?.periodStart ?? null,
        report?.periodEnd ?? null,
        report?.requestSource ?? null,
        report?.requestorName ?? null,
        report?.requestorContact ?? null,
        now,
        now
      ),
    db
      .prepare(
        `INSERT INTO ticket_events (
           ticket_event_id, ticket_id, event_type, actor_user_id, actor_role,
           occurred_at, prior_status, new_status, ticket_version, command_id, reason_code, metadata_json
         ) VALUES (?, ?, 'TICKET_CREATED', ?, ?, ?, NULL, 'QUEUED', 1, ?, NULL, ?)`
      )
      .bind(
        eventId,
        ticketId,
        actor.userId,
        actor.role,
        now,
        commandId,
        JSON.stringify({
          ticketRef,
          ticketKind: input.ticketKind,
          ticketType: input.ticketType,
          verifierUserId: input.verifierUserId,
          customerId: input.customerId,
          workLocationId: input.workLocationId ?? null,
          vehicleId: input.vehicleId ?? null
        })
      ),
    db
      .prepare(
        `INSERT INTO audit_events (
           audit_event_id, actor_user_id, actor_role, action_code,
           entity_type, entity_id, prior_version, new_version,
           reason_text, correlation_id, source, metadata_json, occurred_at
         ) VALUES (?, ?, ?, 'TICKET_CREATED', 'TICKET', ?, NULL, 1, NULL, ?, ?, ?, ?)`
      )
      .bind(
        auditId,
        actor.userId,
        actor.role,
        ticketId,
        correlationId,
        actor.authSource,
        JSON.stringify({ ticketRef, ticketKind: input.ticketKind, ticketType: input.ticketType }),
        now
      ),
    unconditionalReceiptStatement(db, {
      commandId,
      actor,
      commandType: "CREATE_TICKET",
      ticketId,
      payloadHash,
      resultStatus: 201,
      resultBody: responseBody,
      now
    })
  ];

  try {
    await db.batch(statements);
  } catch (err) {
    const msg = String(err?.message ?? "");
    if (msg.includes("UNIQUE constraint failed") && msg.includes("command_receipts.command_id")) {
      const receipt = await db.prepare(`SELECT * FROM command_receipts WHERE command_id = ?`).bind(commandId).first();
      if (receipt) {
        return handleReceiptReplay(receipt, { actor, payloadHash, commandId });
      }
    }
    const mapped = mapDatabaseError(err);
    if (mapped) throw commandError(mapped, commandId);
    throw err;
  }

  return { status: 201, body: responseBody };
}

export async function claimTicket(db, ticketId, { expectedVersion, commandId, payloadHash }, actor, correlationId) {
  const ticket = requireTicketExists(await getTicketRowById(db, ticketId), commandId);
  assertTicketInScope(actor, ticket, commandId);
  assertExpectedVersion(ticket, expectedVersion, commandId);

  if (!isFieldExecutionRole(actor)) {
    throw commandError(
      new ApiError(403, ERROR_CODES.FORBIDDEN, "This role cannot claim or execute Tickets."),
      commandId
    );
  }
  if (!ACTIONABLE_TICKET_STATUSES.includes(ticket.status)) {
    throw commandError(
      new ApiError(
        409,
        ERROR_CODES.TICKET_NOT_ACTIONABLE,
        "Only QUEUED, PENDING, or REVISION Tickets can be claimed."
      ),
      commandId,
      { canonical: { entityId: ticket.ticket_id, version: ticket.version, status: ticket.status } }
    );
  }
  if (actor.userId === ticket.verifier_user_id) {
    throw commandError(
      new ApiError(403, ERROR_CODES.VERIFIER_FORBIDDEN, "The selected verifier cannot claim or execute this Ticket."),
      commandId
    );
  }
  const activeClaim = await getActiveClaimRow(db, ticketId);
  if (activeClaim) {
    throw commandError(
      new ApiError(409, ERROR_CODES.ALREADY_CLAIMED, "This Ticket already has an active claim."),
      commandId,
      { canonical: { entityId: ticket.ticket_id, version: ticket.version, status: ticket.status } }
    );
  }

  const now = nowUtcMs();
  const nextVersion = ticket.version + 1;
  const claimId = generateId("claim");
  const eventId = generateId("evt");
  const auditId = generateId("aud");
  const responseBody = buildCommandAccepted({ commandId, ticketId, version: nextVersion, status: ticket.status });

  const results = await runTicketBatch(
    db,
    [
      db
        .prepare(
          `UPDATE tickets
           SET version = version + 1, updated_at = ?
           WHERE ticket_id = ? AND version = ?
             AND status IN ('REVISION', 'QUEUED', 'PENDING')
             AND NOT EXISTS (SELECT 1 FROM ticket_claims WHERE ticket_id = ? AND state = 'ACTIVE')`
        )
        .bind(now, ticketId, expectedVersion, ticketId),
      db
        .prepare(
          `INSERT INTO ticket_claims (
             claim_id, ticket_id, claim_mode, requested_by, assigned_to, assigned_by,
             state, created_at, ended_at, end_reason_code, version
           )
           SELECT ?, ?, 'SELF_CLAIM', ?, ?, NULL, 'ACTIVE', ?, NULL, NULL, 1
           WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
        )
        .bind(claimId, ticketId, actor.userId, actor.userId, now, ticketId, nextVersion),
      eventInsertStatement(db, {
        eventId,
        ticketId,
        eventType: "TICKET_CLAIMED",
        actorUserId: actor.userId,
        actorRole: actor.role,
        now,
        priorStatus: ticket.status,
        newStatus: ticket.status,
        nextVersion,
        commandId,
        metadata: { claimId, assignedTo: actor.userId }
      }),
      auditInsertStatement(db, {
        auditId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: "TICKET_CLAIMED",
        ticketId,
        priorVersion: ticket.version,
        newVersion: nextVersion,
        correlationId,
        source: actor.authSource,
        metadata: { ticketRef: ticket.ticket_ref, claimId, assignedTo: actor.userId },
        now
      }),
      gatedReceiptStatement(db, {
        commandId,
        actor,
        commandType: "CLAIM_TICKET",
        ticketId,
        payloadHash,
        resultStatus: 200,
        resultBody: responseBody,
        now,
        nextVersion
      })
    ],
    commandId
  );

  if (updateMetaChanges(results) !== 1) {
    const current = await getTicketRowById(db, ticketId);
    if (!current) throw notFound(commandId);
    if (current.version !== expectedVersion) throw staleVersionError(current, commandId);
    const claimNow = await getActiveClaimRow(db, ticketId);
    if (claimNow) throw commandError(new ApiError(409, ERROR_CODES.ALREADY_CLAIMED, "This Ticket already has an active claim."), commandId);
    throw staleVersionError(current, commandId);
  }

  return { status: 200, body: responseBody };
}

export async function releaseClaim(db, ticketId, { expectedVersion, commandId, payloadHash }, payload, actor, correlationId) {
  const ticket = requireTicketExists(await getTicketRowById(db, ticketId), commandId);
  assertTicketInScope(actor, ticket, commandId);
  assertExpectedVersion(ticket, expectedVersion, commandId);

  if (!isFieldExecutionRole(actor)) {
    throw commandError(new ApiError(403, ERROR_CODES.FORBIDDEN, "This role cannot release Ticket claims."), commandId);
  }
  if (TERMINAL_TICKET_STATUSES.includes(ticket.status)) {
    throw commandError(
      new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Claims on closed or cancelled Tickets cannot be released."),
      commandId
    );
  }
  const activeClaim = await getActiveClaimRow(db, ticketId);
  if (!activeClaim) {
    throw commandError(new ApiError(409, ERROR_CODES.CLAIM_MISSING, "This Ticket has no active claim to release."), commandId);
  }

  const isOwner = activeClaim.assigned_to === actor.userId;
  const isPrivileged = actor.role === ROLES.SUPERVISOR || actor.role === ROLES.SUPERUSER;
  if (!isOwner && !isPrivileged) {
    throw commandError(
      new ApiError(403, ERROR_CODES.CLAIM_NOT_OWNED, "Only the claim owner, a Supervisor, or a Superuser can release this claim."),
      commandId
    );
  }
  if (!isOwner && !payload.reasonCode) {
    throw commandError(
      new ApiError(400, ERROR_CODES.REASON_REQUIRED, "A reason is required to release another user's claim.", {
        reasonCode: "Enter a reason."
      }),
      commandId
    );
  }
  const activeExecution = await getActiveExecutionRow(db, ticketId);
  if (activeExecution) {
    throw commandError(
      new ApiError(
        409,
        ERROR_CODES.EXECUTION_ACTIVE,
        "Active execution cannot be released in Task 02. Use authorized cancellation or document recovery."
      ),
      commandId
    );
  }

  const now = nowUtcMs();
  const nextVersion = ticket.version + 1;
  const endReason = payload.reasonCode ?? (isOwner ? "OWNER_RELEASED" : "RELEASED");
  const eventId = generateId("evt");
  const auditId = generateId("aud");
  const responseBody = buildCommandAccepted({ commandId, ticketId, version: nextVersion, status: ticket.status });

  const results = await runTicketBatch(
    db,
    [
      db
        .prepare(
          `UPDATE tickets SET version = version + 1, updated_at = ?
           WHERE ticket_id = ? AND version = ?
             AND NOT EXISTS (SELECT 1 FROM ticket_executions WHERE ticket_id = ? AND ended_at IS NULL)`
        )
        .bind(now, ticketId, expectedVersion, ticketId),
      db
        .prepare(
          `UPDATE ticket_claims
           SET state = 'RELEASED', ended_at = ?, end_reason_code = ?, version = version + 1
           WHERE claim_id = ? AND state = 'ACTIVE'
             AND EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
        )
        .bind(now, endReason, activeClaim.claim_id, ticketId, nextVersion),
      eventInsertStatement(db, {
        eventId,
        ticketId,
        eventType: "CLAIM_RELEASED",
        actorUserId: actor.userId,
        actorRole: actor.role,
        now,
        priorStatus: ticket.status,
        newStatus: ticket.status,
        nextVersion,
        commandId,
        reasonCode: endReason,
        metadata: { claimId: activeClaim.claim_id, releasedUserId: activeClaim.assigned_to, reasonCode: endReason }
      }),
      auditInsertStatement(db, {
        auditId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: "TICKET_CLAIM_RELEASED",
        ticketId,
        priorVersion: ticket.version,
        newVersion: nextVersion,
        reasonText: endReason,
        correlationId,
        source: actor.authSource,
        metadata: { ticketRef: ticket.ticket_ref, claimId: activeClaim.claim_id, releasedUserId: activeClaim.assigned_to },
        now
      }),
      gatedReceiptStatement(db, {
        commandId,
        actor,
        commandType: "RELEASE_CLAIM",
        ticketId,
        payloadHash,
        resultStatus: 200,
        resultBody: responseBody,
        now,
        nextVersion
      })
    ],
    commandId
  );

  if (updateMetaChanges(results) !== 1) {
    const current = await getTicketRowById(db, ticketId);
    if (!current) throw notFound(commandId);
    if (current.version !== expectedVersion) throw staleVersionError(current, commandId);
    if (await getActiveExecutionRow(db, ticketId)) {
      throw commandError(new ApiError(409, ERROR_CODES.EXECUTION_ACTIVE, "Active execution cannot be released."), commandId);
    }
    throw staleVersionError(current, commandId);
  }

  return { status: 200, body: responseBody };
}

export async function startTicket(db, ticketId, { expectedVersion, commandId, payloadHash }, actor, correlationId) {
  const ticket = requireTicketExists(await getTicketRowById(db, ticketId), commandId);
  assertTicketInScope(actor, ticket, commandId);
  assertExpectedVersion(ticket, expectedVersion, commandId);

  if (!isFieldExecutionRole(actor)) {
    throw commandError(new ApiError(403, ERROR_CODES.FORBIDDEN, "This role cannot start Ticket work."), commandId);
  }
  if (!ACTIONABLE_TICKET_STATUSES.includes(ticket.status)) {
    throw commandError(
      new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Only QUEUED, PENDING, or REVISION Tickets can be started."),
      commandId,
      { canonical: { entityId: ticket.ticket_id, version: ticket.version, status: ticket.status } }
    );
  }
  const activeClaim = await getActiveClaimRow(db, ticketId);
  if (!activeClaim) {
    throw commandError(new ApiError(409, ERROR_CODES.CLAIM_MISSING, "Claim this Ticket before starting work."), commandId);
  }
  if (activeClaim.assigned_to !== actor.userId) {
    throw commandError(
      new ApiError(403, ERROR_CODES.CLAIM_NOT_OWNED, "Only the active claim owner can start this Ticket."),
      commandId
    );
  }
  const activeExecution = await getActiveExecutionRow(db, ticketId);
  if (activeExecution) {
    throw commandError(new ApiError(409, ERROR_CODES.EXECUTION_ACTIVE, "This Ticket already has an active execution."), commandId);
  }

  const now = nowUtcMs();
  const nextVersion = ticket.version + 1;
  const executionId = generateId("exec");
  const eventId = generateId("evt");
  const auditId = generateId("aud");
  const responseBody = buildCommandAccepted({ commandId, ticketId, version: nextVersion, status: "IN_PROGRESS" });

  const results = await runTicketBatch(
    db,
    [
      db
        .prepare(
          `UPDATE tickets
           SET status = 'IN_PROGRESS', pending_reason_code = NULL, revision_reason_code = NULL,
               version = version + 1, updated_at = ?
           WHERE ticket_id = ? AND version = ? AND status IN ('REVISION', 'QUEUED', 'PENDING')`
        )
        .bind(now, ticketId, expectedVersion),
      db
        .prepare(
          `INSERT INTO ticket_executions (
             execution_id, ticket_id, technician_id, started_by, started_at, ended_at, end_reason_code, version
           )
           SELECT ?, ?, ?, ?, ?, NULL, NULL, 1
           WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
        )
        .bind(executionId, ticketId, actor.userId, actor.userId, now, ticketId, nextVersion),
      eventInsertStatement(db, {
        eventId,
        ticketId,
        eventType: "WORK_STARTED",
        actorUserId: actor.userId,
        actorRole: actor.role,
        now,
        priorStatus: ticket.status,
        newStatus: "IN_PROGRESS",
        nextVersion,
        commandId,
        metadata: { executionId, claimId: activeClaim.claim_id, technicianId: actor.userId }
      }),
      auditInsertStatement(db, {
        auditId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: "TICKET_WORK_STARTED",
        ticketId,
        priorVersion: ticket.version,
        newVersion: nextVersion,
        correlationId,
        source: actor.authSource,
        metadata: { ticketRef: ticket.ticket_ref, executionId, claimId: activeClaim.claim_id },
        now
      }),
      gatedReceiptStatement(db, {
        commandId,
        actor,
        commandType: "START_TICKET",
        ticketId,
        payloadHash,
        resultStatus: 200,
        resultBody: responseBody,
        now,
        nextVersion
      })
    ],
    commandId
  );

  if (updateMetaChanges(results) !== 1) {
    const current = await getTicketRowById(db, ticketId);
    if (!current) throw notFound(commandId);
    if (current.version !== expectedVersion) throw staleVersionError(current, commandId);
    throw commandError(new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Ticket state changed before start."), commandId);
  }

  return { status: 200, body: responseBody };
}

export async function submitPending(db, ticketId, { expectedVersion, commandId, payloadHash }, payload, actor, correlationId) {
  const ticket = requireTicketExists(await getTicketRowById(db, ticketId), commandId);
  assertTicketInScope(actor, ticket, commandId);
  assertExpectedVersion(ticket, expectedVersion, commandId);

  if (!isFieldExecutionRole(actor)) {
    throw commandError(new ApiError(403, ERROR_CODES.FORBIDDEN, "This role cannot submit Ticket Pending."), commandId);
  }
  if (ticket.status !== "IN_PROGRESS") {
    throw commandError(
      new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Only an IN_PROGRESS Ticket can be submitted as Pending."),
      commandId,
      { canonical: { entityId: ticket.ticket_id, version: ticket.version, status: ticket.status } }
    );
  }
  const activeExecution = await getActiveExecutionRow(db, ticketId);
  if (!activeExecution) {
    throw commandError(new ApiError(409, ERROR_CODES.EXECUTION_MISSING, "No active execution exists for this Ticket."), commandId);
  }
  if (activeExecution.technician_id !== actor.userId) {
    throw commandError(
      new ApiError(403, ERROR_CODES.CLAIM_NOT_OWNED, "Only the active execution owner can submit this Ticket as Pending."),
      commandId
    );
  }
  const activeClaim = await getActiveClaimRow(db, ticketId);
  if (!activeClaim) {
    throw commandError(new ApiError(409, ERROR_CODES.CLAIM_MISSING, "Active claim is missing."), commandId);
  }
  if (activeClaim.assigned_to !== actor.userId) {
    throw commandError(new ApiError(403, ERROR_CODES.CLAIM_NOT_OWNED, "Execution owner does not match the active claim owner."), commandId);
  }

  const now = nowUtcMs();
  const nextVersion = ticket.version + 1;
  const eventId = generateId("evt");
  const auditId = generateId("aud");
  const responseBody = buildCommandAccepted({ commandId, ticketId, version: nextVersion, status: "PENDING" });

  const results = await runTicketBatch(
    db,
    [
      db
        .prepare(
          `UPDATE tickets
           SET status = 'PENDING', pending_reason_code = ?, version = version + 1, updated_at = ?
           WHERE ticket_id = ? AND version = ? AND status = 'IN_PROGRESS'`
        )
        .bind(payload.reasonCode, now, ticketId, expectedVersion),
      db
        .prepare(
          `UPDATE ticket_executions
           SET ended_at = ?, end_reason_code = 'SUBMITTED_PENDING', version = version + 1
           WHERE ticket_id = ? AND ended_at IS NULL
             AND EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
        )
        .bind(now, ticketId, ticketId, nextVersion),
      db
        .prepare(
          `UPDATE ticket_claims
           SET state = 'RELEASED', ended_at = ?, end_reason_code = 'SUBMITTED_PENDING', version = version + 1
           WHERE ticket_id = ? AND state = 'ACTIVE'
             AND EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
        )
        .bind(now, ticketId, ticketId, nextVersion),
      eventInsertStatement(db, {
        eventId,
        ticketId,
        eventType: "SUBMITTED_PENDING",
        actorUserId: actor.userId,
        actorRole: actor.role,
        now,
        priorStatus: "IN_PROGRESS",
        newStatus: "PENDING",
        nextVersion,
        commandId,
        reasonCode: payload.reasonCode,
        metadata: {
          reasonLabel: PENDING_REASONS[payload.reasonCode],
          executionId: activeExecution.execution_id,
          claimId: activeClaim.claim_id
        }
      }),
      auditInsertStatement(db, {
        auditId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: "TICKET_SUBMITTED_PENDING",
        ticketId,
        priorVersion: ticket.version,
        newVersion: nextVersion,
        reasonText: PENDING_REASONS[payload.reasonCode],
        correlationId,
        source: actor.authSource,
        metadata: { ticketRef: ticket.ticket_ref, reasonCode: payload.reasonCode },
        now
      }),
      gatedReceiptStatement(db, {
        commandId,
        actor,
        commandType: "SUBMIT_PENDING",
        ticketId,
        payloadHash,
        resultStatus: 200,
        resultBody: responseBody,
        now,
        nextVersion
      })
    ],
    commandId
  );

  if (updateMetaChanges(results) !== 1) {
    const current = await getTicketRowById(db, ticketId);
    if (!current) throw notFound(commandId);
    if (current.version !== expectedVersion) throw staleVersionError(current, commandId);
    throw commandError(new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Ticket state changed before pending submission."), commandId);
  }

  return { status: 200, body: responseBody };
}

export async function submitCompletion(db, ticketId, { expectedVersion, commandId, payloadHash }, payload, actor, correlationId) {
  const ticket = requireTicketExists(await getTicketRowById(db, ticketId), commandId);
  assertTicketInScope(actor, ticket, commandId);
  assertExpectedVersion(ticket, expectedVersion, commandId);

  if (!isFieldExecutionRole(actor)) {
    throw commandError(new ApiError(403, ERROR_CODES.FORBIDDEN, "This role cannot submit Ticket completion."), commandId);
  }
  if (ticket.status !== "IN_PROGRESS") {
    throw commandError(
      new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Only an IN_PROGRESS Ticket can be submitted for verification."),
      commandId,
      { canonical: { entityId: ticket.ticket_id, version: ticket.version, status: ticket.status } }
    );
  }
  const activeExecution = await getActiveExecutionRow(db, ticketId);
  if (!activeExecution) {
    throw commandError(new ApiError(409, ERROR_CODES.EXECUTION_MISSING, "No active execution exists for this Ticket."), commandId);
  }
  if (activeExecution.technician_id !== actor.userId) {
    throw commandError(
      new ApiError(403, ERROR_CODES.CLAIM_NOT_OWNED, "Only the active execution owner can submit this Ticket completion."),
      commandId
    );
  }
  const activeClaim = await getActiveClaimRow(db, ticketId);
  if (!activeClaim) {
    throw commandError(new ApiError(409, ERROR_CODES.CLAIM_MISSING, "Active claim is missing."), commandId);
  }
  if (activeClaim.assigned_to !== actor.userId) {
    throw commandError(new ApiError(403, ERROR_CODES.CLAIM_NOT_OWNED, "Execution owner does not match the active claim owner."), commandId);
  }

  // Canonical completion validation: all six ordered work stages and their verified evidence
  // must exist for the active execution before the Ticket may wait for verification.
  const stageState = await getCompletionStageState(db, ticketId, activeExecution.execution_id);
  if (stageState.missingStages.length > 0) {
    throw commandError(
      new ApiError(400, ERROR_CODES.EVIDENCE_INCOMPLETE, "All six required work stages and their verified evidence must be completed before submission.", {
        stages: `Missing or unverified stage(s): ${stageState.missingStages.join(", ")}.`
      }),
      commandId
    );
  }

  let finalOutputRef = payload.finalOutputRef ?? null;
  if (payload.finalOutputAttachmentId) {
    const finalAttachment = await db
      .prepare(`SELECT * FROM attachments WHERE attachment_id = ?`)
      .bind(payload.finalOutputAttachmentId)
      .first();
    if (
      !finalAttachment ||
      finalAttachment.ticket_id !== ticketId ||
      finalAttachment.execution_id !== activeExecution.execution_id ||
      finalAttachment.workflow_stage !== "HANDOVER" ||
      finalAttachment.category !== "FINAL_DOCUMENT" ||
      finalAttachment.media_type !== "application/pdf" ||
      finalAttachment.upload_state !== "VERIFIED"
    ) {
      throw commandError(
        new ApiError(400, ERROR_CODES.EVIDENCE_INCOMPLETE, "Final output must be a verified final PDF attachment from stage HANDOVER.", {
          finalOutputAttachmentId: "Select the verified FINAL_DOCUMENT PDF attachment."
        }),
        commandId
      );
    }
    if (!finalOutputRef) {
      finalOutputRef = finalAttachment.file_name || `${finalAttachment.attachment_id}.pdf`;
      if (!/\.pdf$/i.test(finalOutputRef)) finalOutputRef = `${finalOutputRef}.pdf`;
    }
  }
  if (ticket.ticket_kind === "REPORT") {
    if (!stageState.hasFinalPdf) {
      throw commandError(
        new ApiError(400, ERROR_CODES.EVIDENCE_INCOMPLETE, "A Report Ticket completion requires a verified final PDF from stage HANDOVER.", {
          stages: "Complete HANDOVER with a FINAL_DOCUMENT PDF."
        }),
        commandId
      );
    }
    const output = finalOutputRef;
    if (!output || !/\.pdf$/i.test(output)) {
      throw commandError(
        new ApiError(
          400,
          ERROR_CODES.EVIDENCE_INCOMPLETE,
          "A Report Ticket completion requires a final PDF output reference.",
          { finalOutputRef: "Attach or reference the final PDF output (must end with .pdf)." }
        ),
        commandId
      );
    }
  }

  let evidenceRefs = Array.isArray(payload.evidenceRefs) ? [...payload.evidenceRefs] : [];
  if (Array.isArray(payload.attachmentIds) && payload.attachmentIds.length > 0) {
    const rows = await Promise.all(
      payload.attachmentIds.map((id) => db.prepare(`SELECT * FROM attachments WHERE attachment_id = ?`).bind(id).first())
    );
    for (let i = 0; i < rows.length; i++) {
      const att = rows[i];
      if (
        !att ||
        att.ticket_id !== ticketId ||
        att.execution_id !== activeExecution.execution_id ||
        att.upload_state !== "VERIFIED"
      ) {
        throw commandError(
          new ApiError(400, ERROR_CODES.EVIDENCE_INCOMPLETE, "Every submission attachment must be verified and belong to this Ticket.", {
            attachmentIds: "Use verified attachments from this Ticket."
          }),
          commandId
        );
      }
      if (!evidenceRefs.includes(att.attachment_id)) evidenceRefs.push(att.attachment_id);
    }
  }
  if (evidenceRefs.length === 0) {
    evidenceRefs = stageState.stages.flatMap((stage) =>
      stage.evidenceAttachmentIds.map((id) => `attachment:${id}`)
    );
  }
  if (evidenceRefs.length === 0) {
    throw commandError(
      new ApiError(400, ERROR_CODES.EVIDENCE_INCOMPLETE, "At least one verified evidence attachment is required.", {
        evidenceRefs: "Complete all required work stages with verified evidence."
      }),
      commandId
    );
  }

  const now = nowUtcMs();
  const nextVersion = ticket.version + 1;
  const submissionId = generateId("sub");
  const eventId = generateId("evt");
  const auditId = generateId("aud");
  const responseBody = buildCommandAccepted({ commandId, ticketId, version: nextVersion, status: "AWAITING_VERIFICATION" });

  const results = await runTicketBatch(
    db,
    [
      db
        .prepare(
          `UPDATE tickets
           SET status = 'AWAITING_VERIFICATION', submitted_at = ?, submitted_by = ?,
               pending_reason_code = NULL, revision_reason_code = NULL,
               version = version + 1, updated_at = ?
           WHERE ticket_id = ? AND version = ? AND status = 'IN_PROGRESS'`
        )
        .bind(now, actor.userId, now, ticketId, expectedVersion),
      db
        .prepare(
          `INSERT INTO ticket_submissions (
             submission_id, ticket_id, submission_kind, submitted_by, submitted_at,
             note, evidence_refs_json, final_output_ref
           )
           SELECT ?, ?, 'COMPLETION', ?, ?, ?, ?, ?
           WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
        )
        .bind(
          submissionId,
          ticketId,
          actor.userId,
          now,
          payload.note ?? null,
          JSON.stringify(evidenceRefs),
          finalOutputRef,
          ticketId,
          nextVersion
        ),
      db
        .prepare(
          `UPDATE ticket_executions
           SET ended_at = ?, end_reason_code = 'SUBMITTED_FOR_VERIFICATION', version = version + 1
           WHERE ticket_id = ? AND ended_at IS NULL
             AND EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
        )
        .bind(now, ticketId, ticketId, nextVersion),
      db
        .prepare(
          `UPDATE ticket_claims
           SET state = 'RELEASED', ended_at = ?, end_reason_code = 'SUBMITTED_FOR_VERIFICATION', version = version + 1
           WHERE ticket_id = ? AND state = 'ACTIVE'
             AND EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
        )
        .bind(now, ticketId, ticketId, nextVersion),
      eventInsertStatement(db, {
        eventId,
        ticketId,
        eventType: "SUBMITTED_FOR_VERIFICATION",
        actorUserId: actor.userId,
        actorRole: actor.role,
        now,
        priorStatus: "IN_PROGRESS",
        newStatus: "AWAITING_VERIFICATION",
        nextVersion,
        commandId,
        metadata: {
          submissionId,
          evidenceCount: evidenceRefs.length,
          finalOutputRef: finalOutputRef ?? null
        }
      }),
      auditInsertStatement(db, {
        auditId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: "TICKET_SUBMITTED_FOR_VERIFICATION",
        ticketId,
        priorVersion: ticket.version,
        newVersion: nextVersion,
        reasonText: null,
        correlationId,
        source: actor.authSource,
        metadata: { ticketRef: ticket.ticket_ref, submissionId },
        now
      }),
      gatedReceiptStatement(db, {
        commandId,
        actor,
        commandType: "SUBMIT_COMPLETION",
        ticketId,
        payloadHash,
        resultStatus: 200,
        resultBody: responseBody,
        now,
        nextVersion
      })
    ],
    commandId
  );

  if (updateMetaChanges(results) !== 1) {
    const current = await getTicketRowById(db, ticketId);
    if (!current) throw notFound(commandId);
    if (current.version !== expectedVersion) throw staleVersionError(current, commandId);
    throw commandError(new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Ticket state changed before completion submission."), commandId);
  }

  return { status: 200, body: responseBody };
}

/**
 * Automatic verification validation. A Ticket that fails any check cannot be verified.
 * Exported for direct unit testing in addition to the verify endpoint tests.
 */
export function validateVerificationAutomatic({
  ticket,
  latestSubmission,
  activeClaim,
  activeExecution,
  latestExecution,
  actor
}) {
  const failures = [];
  if (!ticket || ticket.status !== "AWAITING_VERIFICATION") {
    failures.push("Ticket status must be AWAITING_VERIFICATION.");
  }
  if (!ticket?.submitted_at || !ticket?.submitted_by) {
    failures.push("Ticket has no recorded completion submission.");
  }
  if (!latestSubmission) {
    failures.push("Completion submission evidence is missing.");
  } else {
    let refs = [];
    try {
      refs = JSON.parse(latestSubmission.evidence_refs_json);
    } catch {
      refs = [];
    }
    if (!Array.isArray(refs) || refs.length === 0) {
      failures.push("Completion submission has no evidence references.");
    }
    if (ticket?.ticket_kind === "REPORT") {
      if (!latestSubmission.final_output_ref || !/\.pdf$/i.test(latestSubmission.final_output_ref)) {
        failures.push("Report Ticket completion is missing the final PDF output reference.");
      }
    }
  }
  if (activeClaim) failures.push("Ticket still has an active claim.");
  if (activeExecution) failures.push("Ticket still has an active execution.");
  if (actor && ticket) {
    if (actor.userId === ticket.created_by) failures.push("Verifier cannot be the Ticket creator.");
    if (ticket.submitted_by && actor.userId === ticket.submitted_by) failures.push("Verifier cannot be the completion submitter.");
    if (latestExecution && actor.userId === latestExecution.technician_id) {
      failures.push("Verifier cannot be the execution owner.");
    }
  }
  return failures;
}

export async function verifyTicket(db, ticketId, { expectedVersion, commandId, payloadHash }, payload, actor, correlationId) {
  const ticket = requireTicketExists(await getTicketRowById(db, ticketId), commandId);
  assertTicketInScope(actor, ticket, commandId);
  assertExpectedVersion(ticket, expectedVersion, commandId);

  if (actor.role !== ROLES.SUPERVISOR || actor.userId !== ticket.verifier_user_id) {
    throw commandError(
      new ApiError(403, ERROR_CODES.VERIFIER_FORBIDDEN, "Only the selected Supervisor verifier can verify this Ticket."),
      commandId
    );
  }
  if (ticket.status !== "AWAITING_VERIFICATION") {
    throw commandError(
      new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Only an AWAITING_VERIFICATION Ticket can be verified."),
      commandId,
      { canonical: { entityId: ticket.ticket_id, version: ticket.version, status: ticket.status } }
    );
  }

  const [latestSubmission, activeClaim, activeExecution, latestExecution] = await Promise.all([
    getLatestSubmissionRow(db, ticketId),
    getActiveClaimRow(db, ticketId),
    getActiveExecutionRow(db, ticketId),
    getLatestExecutionRow(db, ticketId)
  ]);

  if (actor.userId === ticket.created_by || actor.userId === ticket.submitted_by) {
    throw commandError(
      new ApiError(403, ERROR_CODES.VERIFIER_FORBIDDEN, "The verifier must be independent of the Ticket creator and execution owner."),
      commandId
    );
  }

  const validationFailures = validateVerificationAutomatic({
    ticket,
    latestSubmission,
    activeClaim,
    activeExecution,
    latestExecution,
    actor
  });
  if (validationFailures.length > 0) {
    throw commandError(
      new ApiError(
        409,
        ERROR_CODES.AUTOMATIC_VALIDATION_FAILED,
        `Automatic verification validation failed: ${validationFailures.join(" ")}`
      ),
      commandId,
      { canonical: { entityId: ticket.ticket_id, version: ticket.version, status: ticket.status } }
    );
  }

  const now = nowUtcMs();
  const nextVersion = ticket.version + 1;
  const eventId = generateId("evt");
  const auditId = generateId("aud");
  const approve = payload.decision === "APPROVE";
  const nextStatus = approve ? "CLOSED" : "REVISION";
  const responseBody = buildCommandAccepted({ commandId, ticketId, version: nextVersion, status: nextStatus });

  const updateStmt = approve
    ? db
        .prepare(
          `UPDATE tickets
           SET status = 'CLOSED', verified_at = ?, verified_by = ?, closed_at = ?, closed_by = ?,
               pending_reason_code = NULL, revision_reason_code = NULL,
               version = version + 1, updated_at = ?
           WHERE ticket_id = ? AND version = ? AND status = 'AWAITING_VERIFICATION'`
        )
        .bind(now, actor.userId, now, actor.userId, now, ticketId, expectedVersion)
    : db
        .prepare(
          `UPDATE tickets
           SET status = 'REVISION', revision_reason_code = ?, verified_at = ?, verified_by = ?,
               closed_at = NULL, closed_by = NULL,
               version = version + 1, updated_at = ?
           WHERE ticket_id = ? AND version = ? AND status = 'AWAITING_VERIFICATION'`
        )
        .bind(payload.reasonCode, now, actor.userId, now, ticketId, expectedVersion);

  const results = await runTicketBatch(
    db,
    [
      updateStmt,
      eventInsertStatement(db, {
        eventId,
        ticketId,
        eventType: approve ? "VERIFIED_CLOSED" : "RETURNED_FOR_REVISION",
        actorUserId: actor.userId,
        actorRole: actor.role,
        now,
        priorStatus: "AWAITING_VERIFICATION",
        newStatus: nextStatus,
        nextVersion,
        commandId,
        reasonCode: approve ? null : payload.reasonCode,
        metadata: {
          decision: payload.decision,
          revisionReasonLabel: approve ? null : REVISION_REASONS[payload.reasonCode],
          submissionId: latestSubmission.submission_id,
          verifierUserId: actor.userId
        }
      }),
      auditInsertStatement(db, {
        auditId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: approve ? "TICKET_CLOSED" : "TICKET_RETURNED_FOR_REVISION",
        ticketId,
        priorVersion: ticket.version,
        newVersion: nextVersion,
        reasonText: approve ? null : REVISION_REASONS[payload.reasonCode],
        correlationId,
        source: actor.authSource,
        metadata: {
          ticketRef: ticket.ticket_ref,
          decision: payload.decision,
          reasonCode: payload.reasonCode ?? null,
          submissionId: latestSubmission.submission_id
        },
        now
      }),
      gatedReceiptStatement(db, {
        commandId,
        actor,
        commandType: "VERIFY_TICKET",
        ticketId,
        payloadHash,
        resultStatus: 200,
        resultBody: responseBody,
        now,
        nextVersion
      })
    ],
    commandId
  );

  if (updateMetaChanges(results) !== 1) {
    const current = await getTicketRowById(db, ticketId);
    if (!current) throw notFound(commandId);
    if (current.version !== expectedVersion) throw staleVersionError(current, commandId);
    throw commandError(new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Ticket state changed before verification."), commandId);
  }

  return { status: 200, body: responseBody };
}

export async function cancelTicket(db, ticketId, { expectedVersion, commandId, payloadHash }, payload, actor, correlationId) {
  const ticket = requireTicketExists(await getTicketRowById(db, ticketId), commandId);
  assertTicketInScope(actor, ticket, commandId);
  assertExpectedVersion(ticket, expectedVersion, commandId);

  if (actor.role !== ROLES.SUPERUSER) {
    throw commandError(
      new ApiError(403, ERROR_CODES.FORBIDDEN, "Only a Superuser can execute final Ticket cancellation."),
      commandId
    );
  }
  if (TERMINAL_TICKET_STATUSES.includes(ticket.status)) {
    throw commandError(
      new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Closed or cancelled Tickets cannot be cancelled again."),
      commandId,
      { canonical: { entityId: ticket.ticket_id, version: ticket.version, status: ticket.status } }
    );
  }

  const now = nowUtcMs();
  const nextVersion = ticket.version + 1;
  const eventId = generateId("evt");
  const auditId = generateId("aud");
  const responseBody = buildCommandAccepted({ commandId, ticketId, version: nextVersion, status: "CANCELLED" });

  const results = await runTicketBatch(
    db,
    [
      db
        .prepare(
          `UPDATE tickets
           SET status = 'CANCELLED', cancelled_at = ?, cancelled_by = ?, cancellation_reason = ?,
               pending_reason_code = NULL, revision_reason_code = NULL,
               version = version + 1, updated_at = ?
           WHERE ticket_id = ? AND version = ? AND status NOT IN ('CLOSED', 'CANCELLED')`
        )
        .bind(now, actor.userId, payload.reason, now, ticketId, expectedVersion),
      db
        .prepare(
          `UPDATE ticket_executions
           SET ended_at = ?, end_reason_code = 'TICKET_CANCELLED', version = version + 1
           WHERE ticket_id = ? AND ended_at IS NULL
             AND EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
        )
        .bind(now, ticketId, ticketId, nextVersion),
      db
        .prepare(
          `UPDATE ticket_claims
           SET state = 'RELEASED', ended_at = ?, end_reason_code = 'TICKET_CANCELLED', version = version + 1
           WHERE ticket_id = ? AND state = 'ACTIVE'
             AND EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
        )
        .bind(now, ticketId, ticketId, nextVersion),
      eventInsertStatement(db, {
        eventId,
        ticketId,
        eventType: "TICKET_CANCELLED",
        actorUserId: actor.userId,
        actorRole: actor.role,
        now,
        priorStatus: ticket.status,
        newStatus: "CANCELLED",
        nextVersion,
        commandId,
        reasonCode: null,
        metadata: { reason: payload.reason }
      }),
      auditInsertStatement(db, {
        auditId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: "TICKET_CANCELLED",
        ticketId,
        priorVersion: ticket.version,
        newVersion: nextVersion,
        reasonText: payload.reason,
        correlationId,
        source: actor.authSource,
        metadata: { ticketRef: ticket.ticket_ref, priorStatus: ticket.status },
        now
      }),
      gatedReceiptStatement(db, {
        commandId,
        actor,
        commandType: "CANCEL_TICKET",
        ticketId,
        payloadHash,
        resultStatus: 200,
        resultBody: responseBody,
        now,
        nextVersion
      })
    ],
    commandId
  );

  if (updateMetaChanges(results) !== 1) {
    const current = await getTicketRowById(db, ticketId);
    if (!current) throw notFound(commandId);
    if (current.version !== expectedVersion) throw staleVersionError(current, commandId);
    throw commandError(new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Ticket state changed before cancellation."), commandId);
  }

  return { status: 200, body: responseBody };
}

export async function requestCancellation(db, ticketId, { expectedVersion, commandId, payloadHash }, payload, actor, correlationId) {
  const ticket = requireTicketExists(await getTicketRowById(db, ticketId), commandId);
  assertTicketInScope(actor, ticket, commandId);
  assertExpectedVersion(ticket, expectedVersion, commandId);

  if (TERMINAL_TICKET_STATUSES.includes(ticket.status)) {
    throw commandError(
      new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Closed or cancelled Tickets cannot receive a cancellation request."),
      commandId
    );
  }

  const now = nowUtcMs();
  const nextVersion = ticket.version + 1;
  const eventId = generateId("evt");
  const auditId = generateId("aud");
  const responseBody = buildCommandAccepted({ commandId, ticketId, version: nextVersion, status: ticket.status });

  const results = await runTicketBatch(
    db,
    [
      db
        .prepare(`UPDATE tickets SET version = version + 1, updated_at = ? WHERE ticket_id = ? AND version = ?`)
        .bind(now, ticketId, expectedVersion),
      eventInsertStatement(db, {
        eventId,
        ticketId,
        eventType: "CANCELLATION_REQUESTED",
        actorUserId: actor.userId,
        actorRole: actor.role,
        now,
        priorStatus: ticket.status,
        newStatus: ticket.status,
        nextVersion,
        commandId,
        metadata: { reason: payload.reason, requestedBy: actor.userId }
      }),
      auditInsertStatement(db, {
        auditId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: "TICKET_CANCELLATION_REQUESTED",
        ticketId,
        priorVersion: ticket.version,
        newVersion: nextVersion,
        reasonText: payload.reason,
        correlationId,
        source: actor.authSource,
        metadata: { ticketRef: ticket.ticket_ref },
        now
      }),
      gatedReceiptStatement(db, {
        commandId,
        actor,
        commandType: "REQUEST_TICKET_CANCELLATION",
        ticketId,
        payloadHash,
        resultStatus: 200,
        resultBody: responseBody,
        now,
        nextVersion
      })
    ],
    commandId
  );

  if (updateMetaChanges(results) !== 1) {
    const current = await getTicketRowById(db, ticketId);
    if (!current) throw notFound(commandId);
    throw staleVersionError(current, commandId);
  }

  return { status: 200, body: responseBody };
}

export function computeAllowedActions(actor, detail) {
  if (!actor || actor.status !== "ACTIVE") return [];
  const { status, activeClaim, activeExecution, allowedVerifier, verificationBlocked, latestExecution } = detail;
  const terminal = TERMINAL_TICKET_STATUSES.includes(status);
  const canField = isFieldExecutionRole(actor);
  const isClaimOwner = Boolean(activeClaim && activeClaim.assignedTo === actor.userId);
  const isExecOwner = Boolean(activeExecution && activeExecution.technicianId === actor.userId);
  const actions = [];

  if (
    !terminal &&
    ACTIONABLE_TICKET_STATUSES.includes(status) &&
    !activeClaim &&
    canField &&
    actor.userId !== detail.verifierUserId
  ) {
    actions.push("CLAIM");
  }
  if (
    !terminal &&
    activeClaim &&
    !activeExecution &&
    canField &&
    (isClaimOwner || actor.role === ROLES.SUPERVISOR || actor.role === ROLES.SUPERUSER)
  ) {
    actions.push("RELEASE");
  }
  if (!terminal && ACTIONABLE_TICKET_STATUSES.includes(status) && isClaimOwner && !activeExecution && canField) {
    actions.push("START");
  }
  if (status === "IN_PROGRESS" && isExecOwner && canField) {
    actions.push("SUBMIT_PENDING");
    actions.push("SUBMIT_COMPLETION");
  }
  if (
    status === "AWAITING_VERIFICATION" &&
    actor.role === ROLES.SUPERVISOR &&
    actor.userId === detail.verifierUserId &&
    !verificationBlocked
  ) {
    actions.push("VERIFY_APPROVE");
    actions.push("VERIFY_RETURN");
  }
  if (!terminal && actor.role === ROLES.SUPERUSER) {
    actions.push("CANCEL");
  }
  if (!terminal && actor.role !== ROLES.SUPERUSER) {
    actions.push("REQUEST_CANCELLATION");
  }
  return actions;
}

export async function dispatchTicket(db, ticketId, { expectedVersion, commandId, payloadHash }, payload, actor, correlationId) {
  const ticket = requireTicketExists(await getTicketRowById(db, ticketId), commandId);
  assertTicketInScope(actor, ticket, commandId);
  assertExpectedVersion(ticket, expectedVersion, commandId);
  if (actor.role !== ROLES.SUPERVISOR && actor.role !== ROLES.SUPERUSER) {
    throw commandError(new ApiError(403, ERROR_CODES.FORBIDDEN, "Only a Supervisor or Superuser can dispatch a Ticket."), commandId);
  }
  if (!ACTIONABLE_TICKET_STATUSES.includes(ticket.status)) {
    throw commandError(
      new ApiError(409, ERROR_CODES.TICKET_NOT_ACTIONABLE, "Only QUEUED, PENDING, or REVISION Tickets can be dispatched."),
      commandId,
      { canonical: { entityId: ticket.ticket_id, version: ticket.version, status: ticket.status } }
    );
  }
  if (ticket.ticket_kind !== "OPERATIONAL" || !ticket.work_location_id) {
    throw commandError(new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Only Operational Tickets with a Work Location can be dispatched."), commandId);
  }
  const activeClaim = await getActiveClaimRow(db, ticketId);
  if (activeClaim) {
    throw commandError(new ApiError(409, ERROR_CODES.ALREADY_CLAIMED, "This Ticket already has an active claim."), commandId);
  }
  const technicianUserId = payload.technicianUserId;
  if (actor.authSource !== "DEV_ADAPTER_NON_PRODUCTION") {
    const technician = await db
      .prepare(`SELECT user_id, role, status FROM users WHERE user_id = ?`)
      .bind(technicianUserId)
      .first();
    if (!technician || technician.role !== ROLES.TECHNICIAN || technician.status !== "ACTIVE") {
      throw commandError(new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Dispatch target must be an active Technician."), commandId);
    }
    const now = nowUtcMs();
    const scope = await db
      .prepare(
        `SELECT scope_id FROM user_location_scopes
         WHERE user_id = ? AND work_location_id = ? AND status = 'ACTIVE'
           AND valid_from <= ? AND (valid_until IS NULL OR valid_until > ?) LIMIT 1`
      )
      .bind(technicianUserId, ticket.work_location_id, now, now)
      .first();
    if (!scope) {
      throw commandError(new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "Dispatch target must have an active scope for this Work Location."), commandId);
    }
  }

  const now = nowUtcMs();
  const nextVersion = ticket.version + 1;
  const claimId = generateId("claim");
  const eventId = generateId("evt");
  const auditId = generateId("aud");
  const responseBody = buildCommandAccepted({ commandId, ticketId, version: nextVersion, status: ticket.status });
  const results = await runTicketBatch(
    db,
    [
      db
        .prepare(
          `UPDATE tickets
           SET version = version + 1, updated_at = ?
           WHERE ticket_id = ? AND version = ? AND status IN ('REVISION', 'QUEUED', 'PENDING')
             AND NOT EXISTS (SELECT 1 FROM ticket_claims WHERE ticket_id = ? AND state = 'ACTIVE')`
        )
        .bind(now, ticketId, expectedVersion, ticketId),
      db
        .prepare(
          `INSERT INTO ticket_claims (
             claim_id, ticket_id, claim_mode, requested_by, assigned_to, assigned_by,
             state, created_at, ended_at, end_reason_code, version
           )
           SELECT ?, ?, 'SUPERVISOR_DISPATCH', ?, ?, ?, 'ACTIVE', ?, NULL, NULL, 1
           WHERE EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
        )
        .bind(claimId, ticketId, actor.userId, technicianUserId, actor.userId, now, ticketId, nextVersion),
      eventInsertStatement(db, {
        eventId, ticketId, eventType: "TICKET_DISPATCHED", actorUserId: actor.userId, actorRole: actor.role,
        now, priorStatus: ticket.status, newStatus: ticket.status, nextVersion, commandId,
        metadata: { claimId, assignedTo: technicianUserId, dispatchMode: "SUPERVISOR_DISPATCH" }
      }),
      auditInsertStatement(db, {
        auditId, actorUserId: actor.userId, actorRole: actor.role, actionCode: "TICKET_DISPATCHED",
        ticketId, priorVersion: ticket.version, newVersion: nextVersion, correlationId, source: actor.authSource,
        metadata: { ticketRef: ticket.ticket_ref, claimId, assignedTo: technicianUserId }, now
      }),
      gatedReceiptStatement(db, {
        commandId, actor, commandType: "DISPATCH_TICKET", ticketId, payloadHash,
        resultStatus: 200, resultBody: responseBody, now, nextVersion
      })
    ],
    commandId
  );
  if (updateMetaChanges(results) !== 1) {
    const current = await getTicketRowById(db, ticketId);
    if (!current) throw notFound(commandId);
    if (current.version !== expectedVersion) throw staleVersionError(current, commandId);
    throw commandError(new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Ticket state changed before dispatch."), commandId);
  }
  return { status: 200, body: responseBody };
}

export async function forceReleaseClaim(db, ticketId, { expectedVersion, commandId, payloadHash }, payload, actor, correlationId) {
  const ticket = requireTicketExists(await getTicketRowById(db, ticketId), commandId);
  assertTicketInScope(actor, ticket, commandId);
  assertExpectedVersion(ticket, expectedVersion, commandId);
  if (actor.role !== ROLES.SUPERUSER) {
    throw commandError(new ApiError(403, ERROR_CODES.FORBIDDEN, "Only a Superuser can force release a claim."), commandId);
  }
  const activeClaim = await getActiveClaimRow(db, ticketId);
  if (!activeClaim) {
    throw commandError(new ApiError(409, ERROR_CODES.CLAIM_MISSING, "No active claim exists for this Ticket."), commandId);
  }
  const activeExecution = await getActiveExecutionRow(db, ticketId);
  if (activeExecution || ticket.status === "IN_PROGRESS") {
    throw commandError(
      new ApiError(409, ERROR_CODES.FORCE_RELEASE_PROTECTED, "Active execution evidence is protected. Require the owner to synchronize and submit Pending or Completion before release."),
      commandId,
      { canonical: { entityId: ticket.ticket_id, version: ticket.version, status: ticket.status } }
    );
  }
  const now = nowUtcMs();
  const nextVersion = ticket.version + 1;
  const eventId = generateId("evt");
  const auditId = generateId("aud");
  const responseBody = buildCommandAccepted({ commandId, ticketId, version: nextVersion, status: ticket.status });
  const results = await runTicketBatch(
    db,
    [
      db
        .prepare(`UPDATE tickets SET version = version + 1, updated_at = ? WHERE ticket_id = ? AND version = ?`)
        .bind(now, ticketId, expectedVersion),
      db
        .prepare(
          `UPDATE ticket_claims SET state = 'RELEASED', ended_at = ?, end_reason_code = 'FORCE_RELEASED', version = version + 1
           WHERE claim_id = ? AND state = 'ACTIVE' AND EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ? AND version = ?)`
        )
        .bind(now, activeClaim.claim_id, ticketId, nextVersion),
      eventInsertStatement(db, {
        eventId, ticketId, eventType: "CLAIM_FORCE_RELEASED", actorUserId: actor.userId, actorRole: actor.role,
        now, priorStatus: ticket.status, newStatus: ticket.status, nextVersion, commandId,
        reasonCode: null, metadata: { claimId: activeClaim.claim_id, reason: payload.reason, priorAssignee: activeClaim.assigned_to }
      }),
      auditInsertStatement(db, {
        auditId, actorUserId: actor.userId, actorRole: actor.role, actionCode: "TICKET_CLAIM_FORCE_RELEASED",
        ticketId, priorVersion: ticket.version, newVersion: nextVersion, reasonText: payload.reason,
        correlationId, source: actor.authSource, metadata: { ticketRef: ticket.ticket_ref, claimId: activeClaim.claim_id }, now
      }),
      gatedReceiptStatement(db, {
        commandId, actor, commandType: "FORCE_RELEASE_CLAIM", ticketId, payloadHash,
        resultStatus: 200, resultBody: responseBody, now, nextVersion
      })
    ],
    commandId
  );
  if (updateMetaChanges(results) !== 1) {
    const current = await getTicketRowById(db, ticketId);
    if (!current) throw notFound(commandId);
    if (current.version !== expectedVersion) throw staleVersionError(current, commandId);
    throw commandError(new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Ticket state changed before force release."), commandId);
  }
  return { status: 200, body: responseBody };
}

export async function reassignVerifier(db, ticketId, { expectedVersion, commandId, payloadHash }, payload, actor, correlationId) {
  const ticket = requireTicketExists(await getTicketRowById(db, ticketId), commandId);
  assertTicketInScope(actor, ticket, commandId);
  assertExpectedVersion(ticket, expectedVersion, commandId);
  if (actor.role !== ROLES.SUPERUSER) {
    throw commandError(new ApiError(403, ERROR_CODES.FORBIDDEN, "Only a Superuser can reassign the Ticket verifier."), commandId);
  }
  if (TERMINAL_TICKET_STATUSES.includes(ticket.status)) {
    throw commandError(new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Closed or cancelled Tickets cannot change verifier."), commandId);
  }
  const targetId = payload.verifierUserId;
  if (targetId === ticket.verifier_user_id) {
    throw commandError(new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "The new verifier must differ from the current verifier."), commandId);
  }
  const target = await db.prepare(`SELECT user_id, role, status FROM users WHERE user_id = ?`).bind(targetId).first();
  if (!target || target.role !== ROLES.SUPERVISOR || target.status !== "ACTIVE") {
    throw commandError(new ApiError(400, ERROR_CODES.VERIFIER_FORBIDDEN, "The new verifier must be an active Supervisor."), commandId);
  }
  const [latestSubmission, latestExecution] = await Promise.all([
    getLatestSubmissionRow(db, ticketId),
    getLatestExecutionRow(db, ticketId)
  ]);
  if (
    targetId === ticket.created_by ||
    targetId === ticket.submitted_by ||
    (latestSubmission && targetId === latestSubmission.submitted_by) ||
    (latestExecution && targetId === latestExecution.technician_id)
  ) {
    throw commandError(new ApiError(400, ERROR_CODES.VERIFIER_FORBIDDEN, "The new verifier must be independent of the creator, submitter, and execution owner."), commandId);
  }
  const now = nowUtcMs();
  const nextVersion = ticket.version + 1;
  const eventId = generateId("evt");
  const auditId = generateId("aud");
  const responseBody = buildCommandAccepted({ commandId, ticketId, version: nextVersion, status: ticket.status });
  const results = await runTicketBatch(
    db,
    [
      db.prepare(`UPDATE tickets SET verifier_user_id = ?, version = version + 1, updated_at = ? WHERE ticket_id = ? AND version = ?`)
        .bind(targetId, now, ticketId, expectedVersion),
      eventInsertStatement(db, {
        eventId, ticketId, eventType: "VERIFIER_REASSIGNED", actorUserId: actor.userId, actorRole: actor.role,
        now, priorStatus: ticket.status, newStatus: ticket.status, nextVersion, commandId,
        metadata: { previousVerifierUserId: ticket.verifier_user_id, verifierUserId: targetId, reason: payload.reason }
      }),
      auditInsertStatement(db, {
        auditId, actorUserId: actor.userId, actorRole: actor.role, actionCode: "TICKET_VERIFIER_REASSIGNED",
        ticketId, priorVersion: ticket.version, newVersion: nextVersion, reasonText: payload.reason,
        correlationId, source: actor.authSource,
        metadata: { ticketRef: ticket.ticket_ref, previousVerifierUserId: ticket.verifier_user_id, verifierUserId: targetId }, now
      }),
      gatedReceiptStatement(db, {
        commandId, actor, commandType: "REASSIGN_VERIFIER", ticketId, payloadHash,
        resultStatus: 200, resultBody: responseBody, now, nextVersion
      })
    ],
    commandId
  );
  if (updateMetaChanges(results) !== 1) {
    const current = await getTicketRowById(db, ticketId);
    if (!current) throw notFound(commandId);
    if (current.version !== expectedVersion) throw staleVersionError(current, commandId);
    throw commandError(new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Ticket state changed before verifier reassignment."), commandId);
  }
  return { status: 200, body: responseBody };
}

export async function getTicketDetail(db, ticketId, actor) {
  const row = await getTicketRowById(db, ticketId);
  if (!row) return null;
  if (actor && !isTicketRowInScope(actor, row)) return null;

  const [claimsRes, executionsRes, submissionsRes, eventsRes, stagesRes, attachmentsRes] = await db.batch([
    db.prepare(`SELECT * FROM ticket_claims WHERE ticket_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 30`).bind(ticketId),
    db.prepare(`SELECT * FROM ticket_executions WHERE ticket_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 30`).bind(ticketId),
    db.prepare(`SELECT * FROM ticket_submissions WHERE ticket_id = ? ORDER BY submitted_at DESC, rowid DESC LIMIT 30`).bind(ticketId),
    db.prepare(`SELECT * FROM ticket_events WHERE ticket_id = ? ORDER BY occurred_at ASC, rowid ASC LIMIT 200`).bind(ticketId),
    db.prepare(`SELECT * FROM ticket_work_stages WHERE ticket_id = ? ORDER BY completed_at ASC, stage_sequence ASC, rowid ASC LIMIT 100`).bind(ticketId),
    db.prepare(`SELECT * FROM attachments WHERE ticket_id = ? ORDER BY created_at ASC, rowid ASC LIMIT 100`).bind(ticketId)
  ]);

  const claims = (claimsRes.results ?? []).map(mapClaimRow);
  const executions = (executionsRes.results ?? []).map(mapExecutionRow);
  const submissions = (submissionsRes.results ?? []).map(mapSubmissionRow);
  const events = (eventsRes.results ?? []).map(mapEventRow);
  const activeClaim = claims.find((c) => c.state === "ACTIVE") ?? null;
  const activeExecution = executions.find((e) => e.endedAt === null) ?? null;
  const workStages = (stagesRes.results ?? []).map(mapStageRow);
  const allAttachments = (attachmentsRes.results ?? []).map(mapAttachmentRow);
  const attachments = allAttachments.filter((att) => {
    if (!actor) return att.uploadState === "VERIFIED";
    return att.uploadedBy === actor.userId || att.uploadState === "VERIFIED";
  });
  const currentExecutionStages = activeExecution
    ? workStages
        .filter((stage) => stage.executionId === activeExecution.executionId)
        .sort((a, b) => a.sequence - b.sequence)
    : [];
  const nextStageDef = activeExecution
    ? WORK_STAGE_DEFINITIONS.find((def) => !currentExecutionStages.some((s) => s.stageCode === def.code)) ?? null
    : null;
  const latestExecutionRow = (executionsRes.results ?? [])[0] ?? null;
  const latestSubmissionRow = (submissionsRes.results ?? [])[0] ?? null;

  const verificationFailures = validateVerificationAutomatic({
    ticket: row,
    latestSubmission: latestSubmissionRow,
    activeClaim: (claimsRes.results ?? []).find((c) => c.state === "ACTIVE") ?? null,
    activeExecution: (executionsRes.results ?? []).find((e) => e.ended_at === null) ?? null,
    latestExecution: latestExecutionRow,
    actor: actor ? { userId: row.verifier_user_id } : null
  });

  const detail = {
    ...mapTicketSummary(row),
    summary: row.summary,
    createdBy: row.created_by,
    verifierUserId: row.verifier_user_id,
    verifierDisplayName: supervisorDisplayName(row.verifier_user_id),
    reportTitle: row.report_title ?? null,
    reportCategory: row.report_category ?? null,
    periodStart: row.period_start ?? null,
    periodEnd: row.period_end ?? null,
    requestSource: row.request_source ?? null,
    requestorName: row.requestor_name ?? null,
    requestorContact: row.requestor_contact ?? null,
    pendingReasonCode: row.pending_reason_code ?? null,
    pendingReasonLabel: row.pending_reason_code
      ? PENDING_REASONS[row.pending_reason_code] ?? row.pending_reason_code
      : null,
    revisionReasonCode: row.revision_reason_code ?? null,
    revisionReasonLabel: row.revision_reason_code
      ? REVISION_REASONS[row.revision_reason_code] ?? row.revision_reason_code
      : null,
    submittedAt: row.submitted_at ?? null,
    submittedBy: row.submitted_by ?? null,
    verifiedAt: row.verified_at ?? null,
    verifiedBy: row.verified_by ?? null,
    closedAt: row.closed_at ?? null,
    closedBy: row.closed_by ?? null,
    cancelledAt: row.cancelled_at ?? null,
    cancelledBy: row.cancelled_by ?? null,
    cancellationReason: row.cancellation_reason ?? null,
    activeClaim,
    activeExecution,
    latestExecution: executions[0] ?? null,
    latestSubmission: submissions[0] ?? null,
    claims,
    executions,
    submissions,
    events,
    workStages,
    currentExecutionStages,
    nextStageCode: nextStageDef?.code ?? null,
    stageRequirements: getStageRequirements(row.ticket_type, row.ticket_kind),
    attachments,
    viewerIsExecutionOwner: Boolean(activeExecution && actor && activeExecution.technicianId === actor.userId),
    canManageStages: Boolean(
      activeExecution &&
        actor &&
        activeExecution.technicianId === actor.userId &&
        row.status === "IN_PROGRESS" &&
        isFieldExecutionRole(actor)
    ),
    allowedVerifier: await canUseVerifier(db, actor, row.verifier_user_id),
    verificationBlocked: verificationFailures.length > 0
  };

  detail.allowedActions = computeAllowedActions(actor, detail);
  return detail;
}

function encodeCursor(obj) {
  const json = JSON.stringify(obj);
  return btoa(json).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeCursor(cursor) {
  try {
    const padded = cursor.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (cursor.length % 4)) % 4);
    const parsed = JSON.parse(atob(padded));
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.r !== "number" ||
      typeof parsed.c !== "number" ||
      typeof parsed.i !== "string" ||
      !parsed.i
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function listTicketQueue(db, { customerId = null, cursor = null, actor = null } = {}) {
  const conditions = ["t.status IN ('REVISION', 'QUEUED', 'PENDING')"];
  const params = [];

  if (customerId) {
    conditions.push("t.customer_id = ?");
    params.push(customerId);
  }

  if (cursor) {
    const decoded = decodeCursor(cursor);
    if (!decoded) {
      throw commandError(new ApiError(400, ERROR_CODES.CURSOR_INVALID, "Queue cursor is invalid."), null);
    }
    // Queue order: REVISION rank DESC, created_at ASC, ticket_id ASC.
    conditions.push(
      `(
        (CASE WHEN t.status = 'REVISION' THEN 1 ELSE 0 END) < ?
        OR (
          (CASE WHEN t.status = 'REVISION' THEN 1 ELSE 0 END) = ?
          AND (
            t.created_at > ?
            OR (t.created_at = ? AND t.ticket_id > ?)
          )
        )
      )`
    );
    params.push(decoded.r, decoded.r, decoded.c, decoded.c, decoded.i);
  }

  if (actor) {
    const scopeSql = buildTicketScopeSql(scopeFilter(actor), "t");
    conditions.push(scopeSql.sql);
    params.push(...scopeSql.params);
  }

  const sql = `
    SELECT
      t.*,
      c.customer_code,
      c.customer_name,
      wl.location_code AS work_location_code,
      wl.location_name AS work_location_name,
      (
        SELECT tc.assigned_to FROM ticket_claims tc
        WHERE tc.ticket_id = t.ticket_id AND tc.state = 'ACTIVE'
        ORDER BY tc.created_at DESC LIMIT 1
      ) AS active_claim_user_id,
      (
        SELECT te.technician_id FROM ticket_executions te
        WHERE te.ticket_id = t.ticket_id AND te.ended_at IS NULL
        ORDER BY te.started_at DESC LIMIT 1
      ) AS active_execution_user_id
    FROM tickets t
    INNER JOIN customers c ON c.customer_id = t.customer_id
    LEFT JOIN work_locations wl ON wl.work_location_id = t.work_location_id
    WHERE ${conditions.join(" AND ")}
    ORDER BY
      CASE WHEN t.status = 'REVISION' THEN 1 ELSE 0 END DESC,
      t.created_at ASC,
      t.ticket_id ASC
    LIMIT ?
  `;

  const res = await db.prepare(sql).bind(...params, QUEUE_PAGE_SIZE + 1).all();
  const rows = res.results ?? [];
  const pageRows = rows.slice(0, QUEUE_PAGE_SIZE);
  let nextCursor = null;
  if (rows.length > QUEUE_PAGE_SIZE) {
    const last = pageRows[pageRows.length - 1];
    nextCursor = encodeCursor({
      r: last.status === "REVISION" ? 1 : 0,
      c: Number(last.created_at),
      i: last.ticket_id
    });
  }

  return {
    items: pageRows.map(mapTicketSummary),
    pageSize: QUEUE_PAGE_SIZE,
    nextCursor
  };
}

export async function listTicketHistory(db, { status = "ALL", ticketType = null, customerId = null, workLocationId = null, search = "", limit = 20, offset = 0, actor = null } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const conditions = ["t.status IN ('CLOSED', 'CANCELLED')"];
  const params = [];

  if (status === "CLOSED" || status === "CANCELLED") {
    conditions.push("t.status = ?");
    params.push(status);
  }
  if (ticketType) {
    conditions.push("t.ticket_type = ?");
    params.push(ticketType);
  }
  if (customerId) {
    conditions.push("t.customer_id = ?");
    params.push(customerId);
  }
  if (workLocationId) {
    conditions.push("t.work_location_id = ?");
    params.push(workLocationId);
  }
  const term = String(search ?? "").trim();
  if (term.length > 0) {
    const escaped = `%${term.replace(/[\\%_]/g, "\\$&")}%`;
    conditions.push(
      `(t.ticket_ref LIKE ? ESCAPE '\\' OR COALESCE(t.vehicle_id, '') LIKE ? ESCAPE '\\' OR t.summary LIKE ? ESCAPE '\\' OR c.customer_name LIKE ? ESCAPE '\\' OR COALESCE(t.report_title, '') LIKE ? ESCAPE '\\')`
    );
    params.push(escaped, escaped, escaped, escaped, escaped);
  }
  if (actor) {
    const scopeSql = buildTicketScopeSql(scopeFilter(actor), "t");
    conditions.push(scopeSql.sql);
    params.push(...scopeSql.params);
  }

  const whereSql = conditions.join(" AND ");
  const sql = `
    SELECT
      t.*,
      c.customer_code,
      c.customer_name,
      wl.location_code AS work_location_code,
      wl.location_name AS work_location_name,
      NULL AS active_claim_user_id,
      NULL AS active_execution_user_id
    FROM tickets t
    INNER JOIN customers c ON c.customer_id = t.customer_id
    LEFT JOIN work_locations wl ON wl.work_location_id = t.work_location_id
    WHERE ${whereSql}
    ORDER BY COALESCE(t.cancelled_at, t.closed_at, t.updated_at) DESC, t.ticket_id ASC
    LIMIT ? OFFSET ?
  `;
  const countSql = `
    SELECT COUNT(*) AS total
    FROM tickets t
    INNER JOIN customers c ON c.customer_id = t.customer_id
    WHERE ${whereSql}
  `;

  const [rowsRes, countRes] = await db.batch([
    db.prepare(sql).bind(...params, safeLimit, safeOffset),
    db.prepare(countSql).bind(...params)
  ]);

  const items = (rowsRes.results ?? []).map(mapTicketSummary);
  const total = Number(countRes.results?.[0]?.total ?? 0);
  return {
    items,
    total,
    limit: safeLimit,
    offset: safeOffset,
    pageSize: safeLimit,
    nextOffset: safeOffset + items.length < total ? safeOffset + items.length : null
  };
}

export async function listMyTickets(db, actor) {
  const scopeSql = buildTicketScopeSql(scopeFilter(actor), "t");
  const res = await db
    .prepare(
      `${TICKET_SELECT}
       WHERE (
         EXISTS (
           SELECT 1 FROM ticket_claims tc
           WHERE tc.ticket_id = t.ticket_id AND tc.state = 'ACTIVE' AND tc.assigned_to = ?
         )
         OR EXISTS (
           SELECT 1 FROM ticket_executions te
           WHERE te.ticket_id = t.ticket_id AND te.ended_at IS NULL AND te.technician_id = ?
         )
         OR (t.status = 'AWAITING_VERIFICATION' AND t.verifier_user_id = ?)
       )
       AND ${scopeSql.sql}
       ORDER BY t.updated_at DESC, t.ticket_id ASC
       LIMIT 50`
    )
    .bind(actor.userId, actor.userId, actor.userId, ...scopeSql.params)
    .all();
  return { items: (res.results ?? []).map(mapTicketSummary) };
}

export async function listTicketEvents(db, ticketId, { limit = 100, offset = 0, actor = null } = {}) {
  const ticket = await db
    .prepare(`SELECT ticket_id, ticket_kind, work_location_id, customer_id FROM tickets WHERE ticket_id = ?`)
    .bind(ticketId)
    .first();
  if (!ticket) return null;
  if (actor && !isTicketRowInScope(actor, ticket)) return null;
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 200);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const res = await db
    .prepare(
      `SELECT * FROM ticket_events WHERE ticket_id = ?
       ORDER BY occurred_at ASC, rowid ASC LIMIT ? OFFSET ?`
    )
    .bind(ticketId, safeLimit, safeOffset)
    .all();
  return { items: (res.results ?? []).map(mapEventRow), nextCursor: null };
}
