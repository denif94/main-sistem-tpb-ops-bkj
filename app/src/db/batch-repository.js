import {
  ROLES,
  buildBatchScopeSql,
  canAccessLocation,
  isFieldExecutionRole,
  scopeFilter
} from "../auth/authorization.js";
import { BATCH_ELIGIBLE_TICKET_STATUSES, TERMINAL_BATCH_STATUSES } from "../lib/batch-constants.js";
import {
  buildCommandAccepted,
  commandError,
  gatedBatchReceiptStatement,
  handleReceiptReplay,
  unconditionalBatchReceiptStatement
} from "../lib/commands.js";
import { ApiError, ERROR_CODES, mapDatabaseError } from "../lib/errors.js";
import { generateId, nowUtcMs } from "../lib/ids.js";
import {
  PENDING_REASONS,
  REVISION_REASONS,
  TICKET_TYPE_LABELS
} from "../lib/ticket-constants.js";
import { getWitaYear } from "../lib/wita.js";

const BATCH_SELECT = `
  SELECT
    b.*,
    c.customer_code,
    c.customer_name,
    wl.location_code AS work_location_code,
    wl.location_name AS work_location_name,
    (
      SELECT COUNT(*) FROM mobilization_ticket_memberships m
      WHERE m.batch_id = b.batch_id
    ) AS membership_count,
    (
      SELECT COUNT(*) FROM mobilization_ticket_memberships m
      WHERE m.batch_id = b.batch_id AND m.ended_at IS NULL
    ) AS active_member_count,
    (
      SELECT COUNT(*) FROM mobilization_ticket_memberships m
      INNER JOIN tickets t ON t.ticket_id = m.ticket_id
      WHERE m.batch_id = b.batch_id AND t.status = 'CLOSED'
    ) AS closed_ticket_count,
    (
      SELECT COUNT(*) FROM mobilization_ticket_memberships m
      INNER JOIN tickets t ON t.ticket_id = m.ticket_id
      WHERE m.batch_id = b.batch_id AND t.status = 'CANCELLED'
    ) AS cancelled_ticket_count
  FROM mobilization_batches b
  INNER JOIN customers c ON c.customer_id = b.customer_id
  LEFT JOIN work_locations wl ON wl.work_location_id = b.work_location_id
`;

const MEMBERSHIP_SELECT = `
  SELECT
    m.*,
    t.ticket_ref,
    t.ticket_kind,
    t.ticket_type,
    t.customer_id AS ticket_customer_id,
    t.work_location_id AS ticket_work_location_id,
    t.vehicle_id,
    t.priority,
    t.status AS ticket_status,
    t.summary AS ticket_summary,
    t.verifier_user_id,
    t.created_at AS ticket_created_at,
    t.updated_at AS ticket_updated_at,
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
  FROM mobilization_ticket_memberships m
  INNER JOIN tickets t ON t.ticket_id = m.ticket_id
`;

function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function optionalText(value) {
  return value ?? null;
}

function mapBatchRow(row) {
  return {
    batchId: row.batch_id,
    batchRef: row.batch_ref,
    batchNumber: row.batch_ref,
    customerId: row.customer_id,
    customerCode: row.customer_code ?? null,
    customerName: row.customer_name ?? null,
    workLocationId: row.work_location_id,
    workLocationCode: row.work_location_code ?? null,
    workLocationName: row.work_location_name ?? null,
    picUserId: row.pic_user_id,
    status: row.status,
    createdBy: row.created_by,
    departurePhotoRef: row.departure_photo_ref ?? null,
    returnPhotoRef: row.return_photo_ref ?? null,
    startedAt: row.started_at ?? null,
    returningAt: row.returning_at ?? null,
    closedAt: row.closed_at ?? null,
    cancelledAt: row.cancelled_at ?? null,
    cancellationReason: row.cancellation_reason ?? null,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    membershipCount: Number(row.membership_count ?? 0),
    activeMemberCount: Number(row.active_member_count ?? 0),
    closedTicketCount: Number(row.closed_ticket_count ?? 0),
    cancelledTicketCount: Number(row.cancelled_ticket_count ?? 0)
  };
}

function mapMembershipRow(row) {
  return {
    membershipId: row.membership_id,
    batchId: row.batch_id,
    ticketId: row.ticket_id,
    ticketRef: row.ticket_ref,
    ticketKind: row.ticket_kind,
    ticketType: row.ticket_type,
    ticketTypeLabel: TICKET_TYPE_LABELS[row.ticket_type] ?? row.ticket_type,
    vehicleId: row.vehicle_id ?? null,
    ticketStatus: row.ticket_status,
    ticketSummary: row.ticket_summary,
    priority: row.priority,
    verifierUserId: row.verifier_user_id,
    activeClaimUserId: row.active_claim_user_id ?? null,
    activeExecutionUserId: row.active_execution_user_id ?? null,
    attachedBy: row.attached_by,
    attachedAt: row.attached_at,
    endedBy: row.ended_by ?? null,
    endedAt: row.ended_at ?? null,
    endType: row.end_type ?? null,
    endReasonCode: row.end_reason_code ?? null,
    version: row.version
  };
}

function mapBatchEventRow(row) {
  return {
    mobilizationEventId: row.mobilization_event_id,
    batchId: row.batch_id,
    eventType: row.event_type,
    actorUserId: row.actor_user_id,
    actorRole: row.actor_role,
    occurredAt: row.occurred_at,
    batchVersion: row.batch_version,
    reasonCode: row.reason_code ?? null,
    metadata: row.metadata_json ? safeJsonParse(row.metadata_json) : null
  };
}

function mapCandidateRow(row) {
  return {
    ticketId: row.ticket_id,
    ticketRef: row.ticket_ref,
    ticketKind: row.ticket_kind,
    ticketType: row.ticket_type,
    ticketTypeLabel: TICKET_TYPE_LABELS[row.ticket_type] ?? row.ticket_type,
    customerId: row.customer_id,
    customerName: row.customer_name ?? null,
    workLocationId: row.work_location_id ?? null,
    workLocationCode: row.work_location_code ?? null,
    workLocationName: row.work_location_name ?? null,
    vehicleId: row.vehicle_id ?? null,
    priority: row.priority,
    status: row.status,
    summary: row.summary,
    verifierUserId: row.verifier_user_id,
    activeClaimUserId: row.active_claim_user_id ?? null,
    activeExecutionUserId: row.active_execution_user_id ?? null,
    pendingReasonCode: row.pending_reason_code ?? null,
    pendingReasonLabel: row.pending_reason_code
      ? PENDING_REASONS[row.pending_reason_code] ?? row.pending_reason_code
      : null,
    revisionReasonCode: row.revision_reason_code ?? null,
    revisionReasonLabel: row.revision_reason_code
      ? REVISION_REASONS[row.revision_reason_code] ?? row.revision_reason_code
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

async function getBatchRowById(db, batchId) {
  return db.prepare(`${BATCH_SELECT} WHERE b.batch_id = ?`).bind(batchId).first();
}

async function getTicketForBatchRow(db, ticketId) {
  return db
    .prepare(
      `SELECT t.*, c.customer_code, c.customer_name,
              wl.location_code AS work_location_code, wl.location_name AS work_location_name
       FROM tickets t
       INNER JOIN customers c ON c.customer_id = t.customer_id
       LEFT JOIN work_locations wl ON wl.work_location_id = t.work_location_id
       WHERE t.ticket_id = ?`
    )
    .bind(ticketId)
    .first();
}

async function getActiveMembershipRow(db, ticketId) {
  return db
    .prepare(
      `SELECT * FROM mobilization_ticket_memberships
       WHERE ticket_id = ? AND ended_at IS NULL
       ORDER BY attached_at DESC, rowid DESC LIMIT 1`
    )
    .bind(ticketId)
    .first();
}

async function getBatchMembershipRow(db, batchId, ticketId) {
  return db
    .prepare(
      `SELECT * FROM mobilization_ticket_memberships
       WHERE batch_id = ? AND ticket_id = ? AND ended_at IS NULL
       ORDER BY attached_at DESC, rowid DESC LIMIT 1`
    )
    .bind(batchId, ticketId)
    .first();
}

async function getActiveExecutionForTicket(db, ticketId) {
  return db
    .prepare(`SELECT * FROM ticket_executions WHERE ticket_id = ? AND ended_at IS NULL LIMIT 1`)
    .bind(ticketId)
    .first();
}

function batchNotFound(commandId, batchId = null) {
  return commandError(
    new ApiError(404, ERROR_CODES.BATCH_NOT_FOUND, "Mobilization Batch was not found."),
    commandId
  );
}

function ticketNotFound(commandId) {
  return commandError(new ApiError(404, ERROR_CODES.TICKET_NOT_FOUND, "Ticket was not found."), commandId);
}

function requireBatchExists(row, commandId) {
  if (!row) throw batchNotFound(commandId);
  return row;
}

function assertBatchInScope(actor, batch, commandId = null) {
  if (!canAccessLocation(actor, batch.work_location_id)) {
    throw batchNotFound(commandId);
  }
}

function staleBatchVersionError(batch, commandId) {
  return commandError(
    new ApiError(
      409,
      ERROR_CODES.STALE_VERSION,
      "This Mobilization Batch was modified by another request. Reload the latest version and try again."
    ),
    commandId,
    {
      preserveLocalPayload: true,
      canonical: { entityId: batch.batch_id, entityType: "MOBILIZATION_BATCH", version: batch.version, status: batch.status }
    }
  );
}

function assertBatchExpectedVersion(batch, expectedVersion, commandId) {
  if (batch.version !== expectedVersion) {
    throw staleBatchVersionError(batch, commandId);
  }
}

function updateMetaChanges(results, index = 0) {
  const meta = results?.[index]?.meta;
  return meta && typeof meta.changes === "number" ? meta.changes : 0;
}

async function runBatchTransaction(db, statements, commandId) {
  try {
    return await db.batch(statements);
  } catch (err) {
    const mapped = mapDatabaseError(err);
    if (mapped) throw commandError(mapped, commandId);
    throw err;
  }
}

function batchEventInsertStatement(
  db,
  { eventId, batchId, eventType, actorUserId, actorRole, now, nextVersion, reasonCode = null, metadata = null }
) {
  return db
    .prepare(
      `INSERT INTO mobilization_events (
         mobilization_event_id, batch_id, event_type, actor_user_id, actor_role,
         occurred_at, batch_version, reason_code, metadata_json
       )
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM mobilization_batches WHERE batch_id = ? AND version = ?)`
    )
    .bind(
      eventId,
      batchId,
      eventType,
      actorUserId,
      actorRole,
      now,
      nextVersion,
      reasonCode,
      metadata ? JSON.stringify(metadata) : null,
      batchId,
      nextVersion
    );
}

function batchAuditInsertStatement(
  db,
  { auditId, actorUserId, actorRole, actionCode, batchId, priorVersion, newVersion, reasonText, correlationId, source, metadata, now }
) {
  return db
    .prepare(
      `INSERT INTO audit_events (
         audit_event_id, actor_user_id, actor_role, action_code,
         entity_type, entity_id, prior_version, new_version,
         reason_text, correlation_id, source, metadata_json, occurred_at
       )
       SELECT ?, ?, ?, ?, 'MOBILIZATION_BATCH', ?, ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM mobilization_batches WHERE batch_id = ? AND version = ?)`
    )
    .bind(
      auditId,
      actorUserId,
      actorRole,
      actionCode,
      batchId,
      priorVersion ?? null,
      newVersion,
      reasonText ?? null,
      correlationId,
      source,
      metadata ? JSON.stringify(metadata) : null,
      now,
      batchId,
      newVersion
    );
}

function canModifyBatch(actor, batch) {
  if (!actor || actor.status !== "ACTIVE" || !isFieldExecutionRole(actor)) return false;
  return (
    actor.userId === batch.pic_user_id ||
    actor.role === ROLES.SUPERVISOR ||
    actor.role === ROLES.SUPERUSER
  );
}

function isTicketEligibleForBatch(ticket, customerId, workLocationId) {
  return Boolean(
    ticket &&
      ticket.ticket_kind === "OPERATIONAL" &&
      BATCH_ELIGIBLE_TICKET_STATUSES.includes(ticket.status) &&
      ticket.customer_id === customerId &&
      ticket.work_location_id === workLocationId
  );
}

export function computeBatchAllowedActions(actor, batch) {
  if (!actor || actor.status !== "ACTIVE") return [];
  const terminal = TERMINAL_BATCH_STATUSES.includes(batch.status);
  const modify = canModifyBatch(actor, batch);
  const actions = [];
  if (!terminal && modify && (batch.status === "OPEN" || batch.status === "IN_PROGRESS")) {
    actions.push("ADD_TICKET");
  }
  if (batch.status === "OPEN" && modify) actions.push("START");
  if (batch.status === "IN_PROGRESS" && modify) actions.push("RETURN");
  if (batch.status === "RETURNING" && modify) actions.push("CLOSE");
  if (!terminal && actor.role === ROLES.SUPERUSER) actions.push("CANCEL");
  if (!terminal && (actor.role === ROLES.SUPERVISOR || actor.role === ROLES.SUPERUSER)) {
    actions.push("REASSIGN_PIC");
  }
  return actions;
}

async function assertEligibleActivePic(db, actor, picUserId, workLocationId, commandId) {
  // Legacy non-production dev identities are synthetic and not backed by the user directory.
  if (actor?.authSource === "DEV_ADAPTER_NON_PRODUCTION") return;
  const user = await db
    .prepare(`SELECT user_id, role, status FROM users WHERE user_id = ?`)
    .bind(picUserId)
    .first();
  if (!user || user.status !== "ACTIVE" || ![ROLES.TECHNICIAN, ROLES.SUPERVISOR, ROLES.SUPERUSER].includes(user.role)) {
    throw commandError(
      new ApiError(400, ERROR_CODES.PIC_INVALID, "PIC must be an active Technician, Supervisor, or Superuser account.", {
        picUserId: "Select an active eligible PIC."
      }),
      commandId
    );
  }
  // Approved Superuser global-scope policy: Superuser accounts are not location-scope limited.
  if (user.role === ROLES.SUPERUSER) return;
  const now = nowUtcMs();
  const scope = await db
    .prepare(
      `SELECT scope_id FROM user_location_scopes
       WHERE user_id = ? AND work_location_id = ? AND status = 'ACTIVE'
         AND valid_from <= ? AND (valid_until IS NULL OR valid_until > ?)
       LIMIT 1`
    )
    .bind(picUserId, workLocationId, now, now)
    .first();
  if (!scope) {
    throw commandError(
      new ApiError(400, ERROR_CODES.PIC_INVALID, "PIC must have an active Work Location scope for this Batch.", {
        picUserId: "Select a PIC assigned to this Work Location."
      }),
      commandId
    );
  }
}

export async function createBatch(db, input, actor, correlationId, { commandId, payloadHash }) {
  if (!isFieldExecutionRole(actor)) {
    throw commandError(
      new ApiError(403, ERROR_CODES.FORBIDDEN, "This role cannot create Mobilization Batches."),
      commandId
    );
  }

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
      new ApiError(400, ERROR_CODES.CUSTOMER_INACTIVE, "Customer is inactive and cannot receive new Batches.", {
        customerId: "Select an active Customer."
      }),
      commandId
    );
  }

  const location = await db
    .prepare(`SELECT work_location_id, customer_id, status FROM work_locations WHERE work_location_id = ?`)
    .bind(input.workLocationId)
    .first();
  if (!location) {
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
  if (!canAccessLocation(actor, input.workLocationId)) {
    throw commandError(
      new ApiError(404, ERROR_CODES.LOCATION_NOT_FOUND, "Referenced Work Location does not exist.", {
        workLocationId: "Select a valid Work Location."
      }),
      commandId
    );
  }

  const picUserId = input.picUserId ?? actor.userId;
  if (picUserId !== actor.userId && actor.role !== ROLES.SUPERVISOR && actor.role !== ROLES.SUPERUSER) {
    throw commandError(
      new ApiError(403, ERROR_CODES.PIC_FORBIDDEN, "Only a Supervisor or Superuser can assign a different PIC at Batch creation."),
      commandId
    );
  }
  await assertEligibleActivePic(db, actor, picUserId, input.workLocationId, commandId);

  const initialTickets = [];
  for (const ticketId of input.ticketIds) {
    const ticket = await getTicketForBatchRow(db, ticketId);
    if (!ticket) throw ticketNotFound(commandId);
    if (!isTicketEligibleForBatch(ticket, input.customerId, input.workLocationId)) {
      throw commandError(
        new ApiError(
          409,
          ERROR_CODES.TICKET_NOT_ELIGIBLE_FOR_BATCH,
          `Ticket ${ticket.ticket_ref} is not eligible for this Batch. It must be an actionable Operational Ticket for the same Customer and exact Work Location.`
        ),
        commandId
      );
    }
    const activeMembership = await getActiveMembershipRow(db, ticketId);
    if (activeMembership) {
      throw commandError(
        new ApiError(
          409,
          ERROR_CODES.TICKET_ALREADY_IN_ACTIVE_BATCH,
          `Ticket ${ticket.ticket_ref} already has an active membership in another Mobilization Batch.`
        ),
        commandId
      );
    }
    initialTickets.push({ ticketId, ticket });
  }

  const now = nowUtcMs();
  const year = getWitaYear(now);
  const seqKey = `BATCH:${year}`;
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
    throw new Error("Batch reference sequence allocation failed.");
  }
  const batchRef = `TPB-BAT-${year}-${String(nextSeq).padStart(6, "0")}`;
  const batchId = generateId("bat");
  const nextVersion = 1;
  const eventId = generateId("bevt");
  const batchAuditId = generateId("baud");

  const membershipPlans = initialTickets.map(({ ticketId }) => ({
    ticketId,
    membershipId: generateId("mem"),
    auditId: generateId("baud")
  }));

  const responseBody = buildCommandAccepted({
    commandId,
    ticketId: batchId,
    version: nextVersion,
    status: "OPEN",
    extra: {
      batchId,
      batchRef,
      batchNumber: batchRef,
      customerId: input.customerId,
      workLocationId: input.workLocationId,
      picUserId,
      ticketIds: membershipPlans.map((p) => p.ticketId)
    }
  });

  const statements = [
    db
      .prepare(
        `INSERT INTO mobilization_batches (
           batch_id, batch_ref, customer_id, work_location_id, pic_user_id,
           status, created_by, version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, 'OPEN', ?, 1, ?, ?)`
      )
      .bind(batchId, batchRef, input.customerId, input.workLocationId, picUserId, actor.userId, now, now),
    batchEventInsertStatement(db, {
      eventId,
      batchId,
      eventType: "BATCH_CREATED",
      actorUserId: actor.userId,
      actorRole: actor.role,
      now,
      nextVersion,
      metadata: {
        batchRef,
        customerId: input.customerId,
        workLocationId: input.workLocationId,
        picUserId,
        initialTicketIds: membershipPlans.map((p) => p.ticketId)
      }
    }),
    batchAuditInsertStatement(db, {
      auditId: batchAuditId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      actionCode: "BATCH_CREATED",
      batchId,
      priorVersion: null,
      newVersion: nextVersion,
      correlationId,
      source: actor.authSource,
      metadata: { batchRef, customerId: input.customerId, workLocationId: input.workLocationId, picUserId },
      now
    })
  ];

  for (const plan of membershipPlans) {
    statements.push(
      db
        .prepare(
          `INSERT INTO mobilization_ticket_memberships (
             membership_id, batch_id, ticket_id, attached_by, attached_at,
             ended_by, ended_at, end_type, end_reason_code, version
           ) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, 1)`
        )
        .bind(plan.membershipId, batchId, plan.ticketId, actor.userId, now),
      batchAuditInsertStatement(db, {
        auditId: plan.auditId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: "BATCH_TICKET_ATTACHED",
        batchId,
        priorVersion: nextVersion,
        newVersion: nextVersion,
        correlationId,
        source: actor.authSource,
        metadata: { batchRef, ticketId: plan.ticketId, membershipId: plan.membershipId },
        now
      })
    );
  }

  statements.push(
    unconditionalBatchReceiptStatement(db, {
      commandId,
      actor,
      commandType: "CREATE_BATCH",
      batchId,
      payloadHash,
      resultStatus: 201,
      resultBody: responseBody,
      now
    })
  );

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

export async function attachTicketToBatch(
  db,
  batchId,
  { expectedVersion, commandId, payloadHash },
  payload,
  actor,
  correlationId
) {
  const batch = requireBatchExists(await getBatchRowById(db, batchId), commandId);
  assertBatchInScope(actor, batch, commandId);
  if (!canModifyBatch(actor, batch)) {
    throw commandError(
      new ApiError(403, ERROR_CODES.BATCH_MODIFY_FORBIDDEN, "Only the Batch PIC, a Supervisor, or a Superuser can add Tickets to this Batch."),
      commandId
    );
  }
  assertBatchExpectedVersion(batch, expectedVersion, commandId);
  if (batch.status !== "OPEN" && batch.status !== "IN_PROGRESS") {
    throw commandError(
      new ApiError(
        409,
        ERROR_CODES.BATCH_NOT_ADDABLE,
        "Tickets can be added only while the Batch is OPEN or IN_PROGRESS."
      ),
      commandId,
      { canonical: { entityId: batch.batch_id, version: batch.version, status: batch.status } }
    );
  }

  const ticket = await getTicketForBatchRow(db, payload.ticketId);
  if (!ticket) throw ticketNotFound(commandId);
  if (!isTicketEligibleForBatch(ticket, batch.customer_id, batch.work_location_id)) {
    throw commandError(
      new ApiError(
        409,
        ERROR_CODES.TICKET_NOT_ELIGIBLE_FOR_BATCH,
        `Ticket ${ticket.ticket_ref} is not eligible for this Batch. It must be an actionable Operational Ticket for the same Customer and exact Work Location.`
      ),
      commandId
    );
  }
  const activeMembership = await getActiveMembershipRow(db, ticket.ticket_id);
  if (activeMembership) {
    if (activeMembership.batch_id === batch.batch_id) {
      throw commandError(
        new ApiError(409, ERROR_CODES.DUPLICATE_BATCH_MEMBERSHIP, "This Ticket is already an active member of this Batch."),
        commandId
      );
    }
    throw commandError(
      new ApiError(
        409,
        ERROR_CODES.TICKET_ALREADY_IN_ACTIVE_BATCH,
        `Ticket ${ticket.ticket_ref} already has an active membership in another Batch.`
      ),
      commandId
    );
  }

  const now = nowUtcMs();
  const nextVersion = batch.version + 1;
  const membershipId = generateId("mem");
  const auditId = generateId("baud");
  const responseBody = buildCommandAccepted({
    commandId,
    ticketId: batchId,
    version: nextVersion,
    status: batch.status,
    extra: { batchRef: batch.batch_ref, ticketId: ticket.ticket_id, membershipId }
  });

  const results = await runBatchTransaction(
    db,
    [
      db
        .prepare(
          `UPDATE mobilization_batches
           SET version = version + 1, updated_at = ?
           WHERE batch_id = ? AND version = ? AND status IN ('OPEN', 'IN_PROGRESS')`
        )
        .bind(now, batchId, expectedVersion),
      db
        .prepare(
          `INSERT INTO mobilization_ticket_memberships (
             membership_id, batch_id, ticket_id, attached_by, attached_at,
             ended_by, ended_at, end_type, end_reason_code, version
           )
           SELECT ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, 1
           WHERE EXISTS (SELECT 1 FROM mobilization_batches WHERE batch_id = ? AND version = ?)`
        )
        .bind(membershipId, batchId, ticket.ticket_id, actor.userId, now, batchId, nextVersion),
      batchAuditInsertStatement(db, {
        auditId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: "BATCH_TICKET_ATTACHED",
        batchId,
        priorVersion: batch.version,
        newVersion: nextVersion,
        correlationId,
        source: actor.authSource,
        metadata: { batchRef: batch.batch_ref, ticketId: ticket.ticket_id, membershipId },
        now
      }),
      gatedBatchReceiptStatement(db, {
        commandId,
        actor,
        commandType: "ATTACH_BATCH_TICKET",
        batchId,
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
    const current = await getBatchRowById(db, batchId);
    if (!current) throw batchNotFound(commandId);
    if (current.version !== expectedVersion) throw staleBatchVersionError(current, commandId);
    throw commandError(
      new ApiError(409, ERROR_CODES.BATCH_NOT_ADDABLE, "Batch is no longer accepting Tickets."),
      commandId,
      { canonical: { entityId: current.batch_id, version: current.version, status: current.status } }
    );
  }

  return { status: 200, body: responseBody };
}

export async function detachTicketFromBatch(
  db,
  batchId,
  ticketId,
  { expectedVersion, commandId, payloadHash },
  payload,
  actor,
  correlationId
) {
  const batch = requireBatchExists(await getBatchRowById(db, batchId), commandId);
  assertBatchInScope(actor, batch, commandId);
  if (!canModifyBatch(actor, batch)) {
    throw commandError(
      new ApiError(403, ERROR_CODES.BATCH_MODIFY_FORBIDDEN, "Only the Batch PIC, a Supervisor, or a Superuser can remove Tickets from this Batch."),
      commandId
    );
  }
  assertBatchExpectedVersion(batch, expectedVersion, commandId);
  if (!["OPEN", "IN_PROGRESS", "RETURNING"].includes(batch.status)) {
    throw commandError(
      new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Tickets cannot be detached from a CLOSED or CANCELLED Batch."),
      commandId,
      { canonical: { entityId: batch.batch_id, version: batch.version, status: batch.status } }
    );
  }
  const membership = await getBatchMembershipRow(db, batchId, ticketId);
  if (!membership) {
    throw commandError(
      new ApiError(404, ERROR_CODES.BATCH_MEMBERSHIP_NOT_FOUND, "This Ticket is not an active member of this Batch."),
      commandId
    );
  }
  const activeExecution = await getActiveExecutionForTicket(db, ticketId);
  if (activeExecution) {
    throw commandError(
      new ApiError(
        409,
        ERROR_CODES.EXECUTION_ACTIVE,
        "A Ticket with an active execution cannot be detached from the Batch."
      ),
      commandId
    );
  }

  const now = nowUtcMs();
  const nextVersion = batch.version + 1;
  const endReason = payload.reasonCode ?? "DETACHED";
  const auditId = generateId("baud");
  const responseBody = buildCommandAccepted({
    commandId,
    ticketId: batchId,
    version: nextVersion,
    status: batch.status,
    extra: {
      batchRef: batch.batch_ref,
      ticketId,
      membershipId: membership.membership_id,
      endType: "DETACHED"
    }
  });

  const results = await runBatchTransaction(
    db,
    [
      db
        .prepare(
          `UPDATE mobilization_batches
           SET version = version + 1, updated_at = ?
           WHERE batch_id = ? AND version = ? AND status IN ('OPEN', 'IN_PROGRESS', 'RETURNING')
             AND EXISTS (
               SELECT 1 FROM mobilization_ticket_memberships
               WHERE batch_id = ? AND ticket_id = ? AND ended_at IS NULL
             )
             AND NOT EXISTS (
               SELECT 1 FROM ticket_executions
               WHERE ticket_id = ? AND ended_at IS NULL
             )`
        )
        .bind(now, batchId, expectedVersion, batchId, ticketId, ticketId),
      db
        .prepare(
          `UPDATE mobilization_ticket_memberships
           SET ended_by = ?, ended_at = ?, end_type = 'DETACHED', end_reason_code = ?, version = version + 1
           WHERE membership_id = ? AND batch_id = ? AND ticket_id = ? AND ended_at IS NULL
             AND EXISTS (SELECT 1 FROM mobilization_batches WHERE batch_id = ? AND version = ?)`
        )
        .bind(actor.userId, now, endReason, membership.membership_id, batchId, ticketId, batchId, nextVersion),
      batchAuditInsertStatement(db, {
        auditId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: "BATCH_TICKET_DETACHED",
        batchId,
        priorVersion: batch.version,
        newVersion: nextVersion,
        reasonText: endReason,
        correlationId,
        source: actor.authSource,
        metadata: { batchRef: batch.batch_ref, ticketId, membershipId: membership.membership_id, endType: "DETACHED" },
        now
      }),
      gatedBatchReceiptStatement(db, {
        commandId,
        actor,
        commandType: "DETACH_BATCH_TICKET",
        batchId,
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
    const current = await getBatchRowById(db, batchId);
    if (!current) throw batchNotFound(commandId);
    if (current.version !== expectedVersion) throw staleBatchVersionError(current, commandId);
    const activeExecutionNow = await getActiveExecutionForTicket(db, ticketId);
    if (activeExecutionNow) {
      throw commandError(
        new ApiError(409, ERROR_CODES.EXECUTION_ACTIVE, "A Ticket with an active execution cannot be detached from the Batch."),
        commandId
      );
    }
    const membershipNow = await getBatchMembershipRow(db, batchId, ticketId);
    if (!membershipNow) {
      throw commandError(
        new ApiError(404, ERROR_CODES.BATCH_MEMBERSHIP_NOT_FOUND, "This Ticket is not an active member of this Batch."),
        commandId
      );
    }
    throw commandError(new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Batch state changed before detachment."), commandId);
  }

  return { status: 200, body: responseBody };
}

async function advanceBatchTrip(db, batchId, { expectedVersion, commandId, payloadHash }, payload, actor, correlationId, mode) {
  const batch = requireBatchExists(await getBatchRowById(db, batchId), commandId);
  assertBatchInScope(actor, batch, commandId);
  if (!canModifyBatch(actor, batch)) {
    throw commandError(
      new ApiError(403, ERROR_CODES.BATCH_OPERATION_FORBIDDEN, "Only the Batch PIC, a Supervisor, or a Superuser can perform this Batch operation."),
      commandId
    );
  }
  assertBatchExpectedVersion(batch, expectedVersion, commandId);

  const isStart = mode === "start";
  const requiredStatus = isStart ? "OPEN" : "IN_PROGRESS";
  const nextStatus = isStart ? "IN_PROGRESS" : "RETURNING";
  if (batch.status !== requiredStatus) {
    throw commandError(
      new ApiError(
        409,
        ERROR_CODES.INVALID_STATE_TRANSITION,
        isStart ? "Only an OPEN Batch can start outbound mobilization." : "Only an IN_PROGRESS Batch can start return mobilization."
      ),
      commandId,
      { canonical: { entityId: batch.batch_id, version: batch.version, status: batch.status } }
    );
  }

  const now = nowUtcMs();
  const nextVersion = batch.version + 1;
  const eventId = generateId("bevt");
  const auditId = generateId("baud");
  const timeColumn = isStart ? "started_at" : "returning_at";
  const photoColumn = isStart ? "departure_photo_ref" : "return_photo_ref";
  const photoKey = isStart ? "departurePhotoRef" : "returnPhotoRef";
  const eventType = isStart ? "STARTED" : "RETURN_STARTED";
  const commandType = isStart ? "START_BATCH" : "START_BATCH_RETURN";
  const auditAction = isStart ? "BATCH_STARTED" : "BATCH_RETURN_STARTED";
  const metadata = { batchRef: batch.batch_ref, [photoKey]: payload.photoRef };

  const responseBody = buildCommandAccepted({
    commandId,
    ticketId: batchId,
    version: nextVersion,
    status: nextStatus,
    extra: { batchRef: batch.batch_ref, [photoKey]: payload.photoRef, [isStart ? "startedAt" : "returningAt"]: now }
  });

  const results = await runBatchTransaction(
    db,
    [
      db
        .prepare(
          `UPDATE mobilization_batches
           SET status = ?, ${timeColumn} = ?, ${photoColumn} = ?, version = version + 1, updated_at = ?
           WHERE batch_id = ? AND version = ? AND status = ?`
        )
        .bind(nextStatus, now, payload.photoRef, now, batchId, expectedVersion, requiredStatus),
      batchEventInsertStatement(db, {
        eventId,
        batchId,
        eventType,
        actorUserId: actor.userId,
        actorRole: actor.role,
        now,
        nextVersion,
        metadata
      }),
      batchAuditInsertStatement(db, {
        auditId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: auditAction,
        batchId,
        priorVersion: batch.version,
        newVersion: nextVersion,
        correlationId,
        source: actor.authSource,
        metadata,
        now
      }),
      gatedBatchReceiptStatement(db, {
        commandId,
        actor,
        commandType,
        batchId,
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
    const current = await getBatchRowById(db, batchId);
    if (!current) throw batchNotFound(commandId);
    if (current.version !== expectedVersion) throw staleBatchVersionError(current, commandId);
    throw commandError(
      new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Batch state changed before this operation."),
      commandId,
      { canonical: { entityId: current.batch_id, version: current.version, status: current.status } }
    );
  }

  return { status: 200, body: responseBody };
}

export async function startBatch(db, batchId, ctx, payload, actor, correlationId) {
  return advanceBatchTrip(db, batchId, ctx, payload, actor, correlationId, "start");
}

export async function startBatchReturn(db, batchId, ctx, payload, actor, correlationId) {
  return advanceBatchTrip(db, batchId, ctx, payload, actor, correlationId, "return");
}

async function getActiveMemberBlockingRows(db, batchId) {
  const res = await db
    .prepare(
      `SELECT
         m.ticket_id,
         m.membership_id,
         t.ticket_ref,
         t.status AS ticket_status,
         EXISTS (
           SELECT 1 FROM ticket_executions te
           WHERE te.ticket_id = t.ticket_id AND te.ended_at IS NULL
         ) AS has_active_execution,
         EXISTS (
           SELECT 1 FROM ticket_claims tc
           WHERE tc.ticket_id = t.ticket_id AND tc.state = 'ACTIVE'
         ) AS has_active_claim
       FROM mobilization_ticket_memberships m
       INNER JOIN tickets t ON t.ticket_id = m.ticket_id
       WHERE m.batch_id = ? AND m.ended_at IS NULL
       ORDER BY m.attached_at ASC, m.membership_id ASC`
    )
    .bind(batchId)
    .all();
  return res.results ?? [];
}

export async function closeBatch(db, batchId, { expectedVersion, commandId, payloadHash }, payload, actor, correlationId) {
  const batch = requireBatchExists(await getBatchRowById(db, batchId), commandId);
  assertBatchInScope(actor, batch, commandId);
  if (!canModifyBatch(actor, batch)) {
    throw commandError(
      new ApiError(403, ERROR_CODES.BATCH_OPERATION_FORBIDDEN, "Only the Batch PIC, a Supervisor, or a Superuser can close this Batch."),
      commandId
    );
  }
  assertBatchExpectedVersion(batch, expectedVersion, commandId);
  if (actor.role === ROLES.SUPERUSER && actor.userId !== batch.pic_user_id && !payload.reason) {
    throw commandError(
      new ApiError(400, ERROR_CODES.REASON_REQUIRED, "A Superuser override reason is required to close a Batch without being its PIC.", {
        reason: "Enter the override reason."
      }),
      commandId
    );
  }
  if (batch.status !== "RETURNING") {
    throw commandError(
      new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Only a RETURNING Batch can be closed."),
      commandId,
      { canonical: { entityId: batch.batch_id, version: batch.version, status: batch.status } }
    );
  }

  const blockingRows = await getActiveMemberBlockingRows(db, batchId);
  const activeExecutionRows = blockingRows.filter((r) => Number(r.has_active_execution) === 1);
  const claimedUnstartedRows = blockingRows.filter(
    (r) => Number(r.has_active_execution) === 0 && Number(r.has_active_claim) === 1
  );
  if (activeExecutionRows.length > 0 || claimedUnstartedRows.length > 0) {
    const parts = [];
    if (activeExecutionRows.length > 0) {
      parts.push(`active Ticket execution: ${activeExecutionRows.map((r) => r.ticket_ref).join(", ")}`);
    }
    if (claimedUnstartedRows.length > 0) {
      parts.push(`claimed but unstarted Ticket: ${claimedUnstartedRows.map((r) => r.ticket_ref).join(", ")}`);
    }
    throw commandError(
      new ApiError(
        409,
        ERROR_CODES.BATCH_CLOSE_BLOCKED,
        `Batch cannot be closed. Resolve member Tickets first (${parts.join("; ")}).`
      ),
      commandId,
      { canonical: { entityId: batch.batch_id, version: batch.version, status: batch.status } }
    );
  }

  const now = nowUtcMs();
  const nextVersion = batch.version + 1;
  const eventId = generateId("bevt");
  const auditId = generateId("baud");
  const endedMembershipCount = blockingRows.length;
  const metadata = {
    batchRef: batch.batch_ref,
    endedMembershipCount,
    overrideReason: payload.reason ?? null
  };
  const responseBody = buildCommandAccepted({
    commandId,
    ticketId: batchId,
    version: nextVersion,
    status: "CLOSED",
    extra: { batchRef: batch.batch_ref, closedAt: now, endedMembershipCount }
  });

  const results = await runBatchTransaction(
    db,
    [
      db
        .prepare(
          `UPDATE mobilization_batches
           SET status = 'CLOSED', closed_at = ?, version = version + 1, updated_at = ?
           WHERE batch_id = ? AND version = ? AND status = 'RETURNING'
             AND NOT EXISTS (
               SELECT 1 FROM mobilization_ticket_memberships m
               INNER JOIN ticket_executions te ON te.ticket_id = m.ticket_id AND te.ended_at IS NULL
               WHERE m.batch_id = ? AND m.ended_at IS NULL
             )
             AND NOT EXISTS (
               SELECT 1 FROM mobilization_ticket_memberships m
               INNER JOIN ticket_claims tc ON tc.ticket_id = m.ticket_id AND tc.state = 'ACTIVE'
               WHERE m.batch_id = ? AND m.ended_at IS NULL
             )`
        )
        .bind(now, now, batchId, expectedVersion, batchId, batchId),
      db
        .prepare(
          `UPDATE mobilization_ticket_memberships
           SET ended_by = ?, ended_at = ?, end_type = 'BATCH_CLOSED', end_reason_code = 'BATCH_CLOSED', version = version + 1
           WHERE batch_id = ? AND ended_at IS NULL
             AND EXISTS (SELECT 1 FROM mobilization_batches WHERE batch_id = ? AND version = ?)`
        )
        .bind(actor.userId, now, batchId, batchId, nextVersion),
      batchEventInsertStatement(db, {
        eventId,
        batchId,
        eventType: "CLOSED",
        actorUserId: actor.userId,
        actorRole: actor.role,
        now,
        nextVersion,
        metadata
      }),
      batchAuditInsertStatement(db, {
        auditId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: "BATCH_CLOSED",
        batchId,
        priorVersion: batch.version,
        newVersion: nextVersion,
        reasonText: payload.reason ?? null,
        correlationId,
        source: actor.authSource,
        metadata,
        now
      }),
      gatedBatchReceiptStatement(db, {
        commandId,
        actor,
        commandType: "CLOSE_BATCH",
        batchId,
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
    const current = await getBatchRowById(db, batchId);
    if (!current) throw batchNotFound(commandId);
    if (current.version !== expectedVersion) throw staleBatchVersionError(current, commandId);
    const rowsNow = await getActiveMemberBlockingRows(db, batchId);
    if (rowsNow.some((r) => Number(r.has_active_execution) === 1 || Number(r.has_active_claim) === 1)) {
      throw commandError(
        new ApiError(409, ERROR_CODES.BATCH_CLOSE_BLOCKED, "Batch cannot be closed while a member Ticket has active work or an unstarted claim."),
        commandId,
        { canonical: { entityId: current.batch_id, version: current.version, status: current.status } }
      );
    }
    throw commandError(
      new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Batch state changed before close."),
      commandId,
      { canonical: { entityId: current.batch_id, version: current.version, status: current.status } }
    );
  }

  return { status: 200, body: responseBody };
}

export async function cancelBatch(db, batchId, { expectedVersion, commandId, payloadHash }, payload, actor, correlationId) {
  const batch = requireBatchExists(await getBatchRowById(db, batchId), commandId);
  assertBatchInScope(actor, batch, commandId);
  if (actor.role !== ROLES.SUPERUSER) {
    throw commandError(
      new ApiError(403, ERROR_CODES.FORBIDDEN, "Only a Superuser can execute final Mobilization Batch cancellation."),
      commandId
    );
  }
  assertBatchExpectedVersion(batch, expectedVersion, commandId);
  if (TERMINAL_BATCH_STATUSES.includes(batch.status)) {
    throw commandError(
      new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Closed or cancelled Batches cannot be cancelled again."),
      commandId,
      { canonical: { entityId: batch.batch_id, version: batch.version, status: batch.status } }
    );
  }

  const activeRows = await getActiveMemberBlockingRows(db, batchId);
  const now = nowUtcMs();
  const nextVersion = batch.version + 1;
  const eventId = generateId("bevt");
  const auditId = generateId("baud");
  const metadata = {
    batchRef: batch.batch_ref,
    priorStatus: batch.status,
    endedMembershipCount: activeRows.length,
    reason: payload.reason
  };
  const responseBody = buildCommandAccepted({
    commandId,
    ticketId: batchId,
    version: nextVersion,
    status: "CANCELLED",
    extra: { batchRef: batch.batch_ref, cancelledAt: now, endedMembershipCount: activeRows.length }
  });

  const results = await runBatchTransaction(
    db,
    [
      db
        .prepare(
          `UPDATE mobilization_batches
           SET status = 'CANCELLED', cancelled_at = ?, cancellation_reason = ?,
               version = version + 1, updated_at = ?
           WHERE batch_id = ? AND version = ? AND status NOT IN ('CLOSED', 'CANCELLED')`
        )
        .bind(now, payload.reason, now, batchId, expectedVersion),
      db
        .prepare(
          `UPDATE mobilization_ticket_memberships
           SET ended_by = ?, ended_at = ?, end_type = 'BATCH_CANCELLED', end_reason_code = 'BATCH_CANCELLED', version = version + 1
           WHERE batch_id = ? AND ended_at IS NULL
             AND EXISTS (SELECT 1 FROM mobilization_batches WHERE batch_id = ? AND version = ?)`
        )
        .bind(actor.userId, now, batchId, batchId, nextVersion),
      batchEventInsertStatement(db, {
        eventId,
        batchId,
        eventType: "CANCELLED",
        actorUserId: actor.userId,
        actorRole: actor.role,
        now,
        nextVersion,
        reasonCode: null,
        metadata
      }),
      batchAuditInsertStatement(db, {
        auditId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: "BATCH_CANCELLED",
        batchId,
        priorVersion: batch.version,
        newVersion: nextVersion,
        reasonText: payload.reason,
        correlationId,
        source: actor.authSource,
        metadata,
        now
      }),
      gatedBatchReceiptStatement(db, {
        commandId,
        actor,
        commandType: "CANCEL_BATCH",
        batchId,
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
    const current = await getBatchRowById(db, batchId);
    if (!current) throw batchNotFound(commandId);
    if (current.version !== expectedVersion) throw staleBatchVersionError(current, commandId);
    throw commandError(
      new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Batch state changed before cancellation."),
      commandId,
      { canonical: { entityId: current.batch_id, version: current.version, status: current.status } }
    );
  }

  return { status: 200, body: responseBody };
}

export async function reassignBatchPic(db, batchId, { expectedVersion, commandId, payloadHash }, payload, actor, correlationId) {
  const batch = requireBatchExists(await getBatchRowById(db, batchId), commandId);
  assertBatchInScope(actor, batch, commandId);
  if (actor.role !== ROLES.SUPERVISOR && actor.role !== ROLES.SUPERUSER) {
    throw commandError(
      new ApiError(403, ERROR_CODES.PIC_FORBIDDEN, "Only a Supervisor or Superuser can reassign the Batch PIC."),
      commandId
    );
  }
  assertBatchExpectedVersion(batch, expectedVersion, commandId);
  if (TERMINAL_BATCH_STATUSES.includes(batch.status)) {
    throw commandError(
      new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "The PIC of a closed or cancelled Batch cannot be changed."),
      commandId,
      { canonical: { entityId: batch.batch_id, version: batch.version, status: batch.status } }
    );
  }
  if (payload.picUserId === batch.pic_user_id) {
    throw commandError(
      new ApiError(400, ERROR_CODES.VALIDATION_ERROR, "The new PIC must be different from the current PIC.", {
        picUserId: "Select a different PIC."
      }),
      commandId
    );
  }
  await assertEligibleActivePic(db, actor, payload.picUserId, batch.work_location_id, commandId);

  const now = nowUtcMs();
  const nextVersion = batch.version + 1;
  const eventId = generateId("bevt");
  const auditId = generateId("baud");
  const metadata = { batchRef: batch.batch_ref, oldPicUserId: batch.pic_user_id, newPicUserId: payload.picUserId };
  const responseBody = buildCommandAccepted({
    commandId,
    ticketId: batchId,
    version: nextVersion,
    status: batch.status,
    extra: { batchRef: batch.batch_ref, picUserId: payload.picUserId, oldPicUserId: batch.pic_user_id }
  });

  const results = await runBatchTransaction(
    db,
    [
      db
        .prepare(
          `UPDATE mobilization_batches
           SET pic_user_id = ?, version = version + 1, updated_at = ?
           WHERE batch_id = ? AND version = ? AND status NOT IN ('CLOSED', 'CANCELLED')`
        )
        .bind(payload.picUserId, now, batchId, expectedVersion),
      batchEventInsertStatement(db, {
        eventId,
        batchId,
        eventType: "PIC_CHANGED",
        actorUserId: actor.userId,
        actorRole: actor.role,
        now,
        nextVersion,
        reasonCode: payload.reason ?? null,
        metadata
      }),
      batchAuditInsertStatement(db, {
        auditId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        actionCode: "BATCH_PIC_CHANGED",
        batchId,
        priorVersion: batch.version,
        newVersion: nextVersion,
        reasonText: payload.reason ?? null,
        correlationId,
        source: actor.authSource,
        metadata,
        now
      }),
      gatedBatchReceiptStatement(db, {
        commandId,
        actor,
        commandType: "REASSIGN_BATCH_PIC",
        batchId,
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
    const current = await getBatchRowById(db, batchId);
    if (!current) throw batchNotFound(commandId);
    if (current.version !== expectedVersion) throw staleBatchVersionError(current, commandId);
    throw commandError(new ApiError(409, ERROR_CODES.INVALID_STATE_TRANSITION, "Batch state changed before PIC reassignment."), commandId);
  }

  return { status: 200, body: responseBody };
}

export async function listBatches(db, { status = "ALL", customerId = null, workLocationId = null, limit = 20, offset = 0, actor = null } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const conditions = ["1 = 1"];
  const params = [];

  if (actor) {
    const scopeSql = buildBatchScopeSql(scopeFilter(actor), "b");
    conditions.push(scopeSql.sql);
    params.push(...scopeSql.params);
  }

  if (status !== "ALL") {
    conditions.push("b.status = ?");
    params.push(status);
  }
  if (customerId) {
    conditions.push("b.customer_id = ?");
    params.push(customerId);
  }
  if (workLocationId) {
    conditions.push("b.work_location_id = ?");
    params.push(workLocationId);
  }
  const whereSql = conditions.join(" AND ");
  const listSql = `${BATCH_SELECT} WHERE ${whereSql} ORDER BY b.updated_at DESC, b.batch_id DESC LIMIT ? OFFSET ?`;
  const countSql = `SELECT COUNT(*) AS total FROM mobilization_batches b WHERE ${whereSql}`;

  const [rowsRes, countRes] = await db.batch([
    db.prepare(listSql).bind(...params, safeLimit, safeOffset),
    db.prepare(countSql).bind(...params)
  ]);
  const items = (rowsRes.results ?? []).map(mapBatchRow);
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

export async function getBatchDetail(db, batchId, actor) {
  const row = await getBatchRowById(db, batchId);
  if (!row) return null;
  if (actor && !canAccessLocation(actor, row.work_location_id)) return null;
  const [membersRes, eventsRes] = await db.batch([
    db
      .prepare(`${MEMBERSHIP_SELECT} WHERE m.batch_id = ? ORDER BY m.attached_at DESC, m.rowid DESC LIMIT 200`)
      .bind(batchId),
    db
      .prepare(`SELECT * FROM mobilization_events WHERE batch_id = ? ORDER BY occurred_at ASC, rowid ASC LIMIT 200`)
      .bind(batchId)
  ]);
  const memberships = (membersRes.results ?? []).map(mapMembershipRow);
  const activeMembers = memberships.filter((m) => m.endedAt === null);
  const allowedActions = computeBatchAllowedActions(actor, row);
  const terminal = TERMINAL_BATCH_STATUSES.includes(row.status);
  const modify = canModifyBatch(actor, row);
  const activeMembersWithPermissions = activeMembers.map((m) => ({
    ...m,
    canDetach:
      !terminal &&
      modify &&
      ["OPEN", "IN_PROGRESS", "RETURNING"].includes(row.status) &&
      !m.activeExecutionUserId
  }));
  const summary = mapBatchRow(row);

  return {
    ...summary,
    activeMembers: activeMembersWithPermissions,
    tickets: activeMembersWithPermissions,
    memberships,
    events: (eventsRes.results ?? []).map(mapBatchEventRow),
    progress: {
      totalMemberships: summary.membershipCount,
      activeMembers: summary.activeMemberCount,
      closedTickets: summary.closedTicketCount,
      cancelledTickets: summary.cancelledTicketCount
    },
    allowedActions
  };
}

export async function listBatchSuggestionsForTicket(db, ticketId, actor = null) {
  const source = await getTicketForBatchRow(db, ticketId);
  if (!source) {
    throw commandError(new ApiError(404, ERROR_CODES.TICKET_NOT_FOUND, "Ticket was not found."), null);
  }
  if (actor && !canAccessLocation(actor, source.work_location_id)) {
    throw commandError(new ApiError(404, ERROR_CODES.TICKET_NOT_FOUND, "Ticket was not found."), null);
  }
  if (!isTicketEligibleForBatch(source, source.customer_id, source.work_location_id)) {
    throw commandError(
      new ApiError(
        409,
        ERROR_CODES.TICKET_NOT_ELIGIBLE_FOR_BATCH,
        "Suggestions are available only for an actionable Operational Ticket with a Work Location."
      ),
      null
    );
  }
  const res = await db
    .prepare(
      `SELECT
         t.*,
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
       WHERE t.ticket_kind = 'OPERATIONAL'
         AND t.status IN ('REVISION', 'QUEUED', 'PENDING')
         AND t.customer_id = ?
         AND t.work_location_id = ?
         AND t.ticket_id <> ?
         AND NOT EXISTS (
           SELECT 1 FROM mobilization_ticket_memberships m
           WHERE m.ticket_id = t.ticket_id AND m.ended_at IS NULL
         )
       ORDER BY
         CASE WHEN t.status = 'REVISION' THEN 1 ELSE 0 END DESC,
         t.created_at ASC,
         t.ticket_id ASC
       LIMIT 50`
    )
    .bind(source.customer_id, source.work_location_id, source.ticket_id)
    .all();

  return {
    sourceTicket: mapCandidateRow(source),
    items: (res.results ?? []).map(mapCandidateRow),
    autoClaimed: false,
    autoAttached: false
  };
}

export async function listBatchSuggestionsForBatch(db, batchId, actor = null) {
  const batch = await getBatchRowById(db, batchId);
  if (!batch) {
    throw commandError(new ApiError(404, ERROR_CODES.BATCH_NOT_FOUND, "Mobilization Batch was not found."), null);
  }
  if (actor && !canAccessLocation(actor, batch.work_location_id)) {
    throw commandError(new ApiError(404, ERROR_CODES.BATCH_NOT_FOUND, "Mobilization Batch was not found."), null);
  }
  const res = await db
    .prepare(
      `SELECT
         t.*,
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
       WHERE t.ticket_kind = 'OPERATIONAL'
         AND t.status IN ('REVISION', 'QUEUED', 'PENDING')
         AND t.customer_id = ?
         AND t.work_location_id = ?
         AND NOT EXISTS (
           SELECT 1 FROM mobilization_ticket_memberships m
           WHERE m.ticket_id = t.ticket_id AND m.ended_at IS NULL
         )
       ORDER BY
         CASE WHEN t.status = 'REVISION' THEN 1 ELSE 0 END DESC,
         t.created_at ASC,
         t.ticket_id ASC
       LIMIT 50`
    )
    .bind(batch.customer_id, batch.work_location_id)
    .all();
  return {
    batchId,
    batchRef: batch.batch_ref,
    items: (res.results ?? []).map(mapCandidateRow),
    autoClaimed: false,
    autoAttached: false
  };
}
