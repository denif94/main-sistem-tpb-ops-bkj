import { allocateOnlineReference } from "./reference-allocation.js";
import { getWitaDateKey } from "./wita-time.js";

const TICKET_TYPES = new Set([
  "INSTALLATION",
  "MAINTENANCE_PM",
  "MAINTENANCE_UNPLANNED",
  "DISMANTLE",
  "DOWNLOAD_LOG_DATA",
  "REPORT"
]);
const PRIORITIES = new Set(["LOW", "NORMAL", "HIGH", "URGENT"]);

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

async function sha256(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(stable(value)));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function invalid(code, status = 422) {
  const error = new Error(code);
  error.code = code;
  error.status = status;
  throw error;
}

async function hasCustomerScope(db, userId, customerId, now) {
  const row = await db.prepare(`
    SELECT 1 AS allowed
    FROM work_locations wl
    JOIN user_location_scopes s ON s.work_location_id=wl.work_location_id
    WHERE wl.customer_id=? AND wl.status='ACTIVE'
      AND s.user_id=? AND s.status='ACTIVE' AND s.valid_from<=?
      AND (s.valid_until IS NULL OR s.valid_until>?)
    LIMIT 1
  `).bind(customerId, userId, now, now).first();
  return Boolean(row);
}

async function readReceipt(db, actorId, deviceId, commandId) {
  return db.prepare(`
    SELECT command_type,payload_sha256,outcome,response_json
    FROM command_receipts
    WHERE actor_user_id=? AND device_id=? AND command_id=?
  `).bind(actorId, deviceId, commandId).first();
}

function replayResult(receipt, hash) {
  if (receipt.command_type !== "CREATE_TICKET" || receipt.payload_sha256 !== hash) {
    invalid("IDEMPOTENCY_KEY_REUSED", 409);
  }
  return { ...JSON.parse(receipt.response_json), replayed: true };
}

export async function createTicket(db, input, actor, deviceId, commandId, nowMs) {
  if (!db || !actor?.user_id || !deviceId || !commandId || !Number.isSafeInteger(nowMs)) {
    invalid("INVALID_CREATE_CONTEXT", 400);
  }
  if (!/^[0-9a-f-]{36}$/i.test(commandId)) invalid("IDEMPOTENCY_KEY_REQUIRED", 400);
  if (!["TECHNICIAN", "SUPERVISOR", "MANAGER", "SUPERUSER"].includes(actor.role)) {
    invalid("ROLE_NOT_ALLOWED", 403);
  }

  const ticketTypeCode = text(input?.ticketTypeCode).toUpperCase();
  const customerId = text(input?.customerId);
  const workLocationId = text(input?.workLocationId) || null;
  const vehicleId = text(input?.vehicleId) || null;
  const priority = text(input?.priority).toUpperCase();
  const summary = text(input?.summary);
  const verifierUserId = text(input?.verifierUserId);

  if (!TICKET_TYPES.has(ticketTypeCode)) invalid("INVALID_TICKET_TYPE");
  if (!customerId) invalid("CUSTOMER_REQUIRED");
  if (!PRIORITIES.has(priority)) invalid("INVALID_PRIORITY");
  if (!summary) invalid("SUMMARY_REQUIRED");
  if (!verifierUserId) invalid("VERIFIER_REQUIRED");

  const isReport = ticketTypeCode === "REPORT";
  if (isReport && (workLocationId !== null || vehicleId !== null)) {
    invalid("REPORT_REQUIRES_CUSTOMER_ONLY");
  }
  if (!isReport && (!workLocationId || !vehicleId)) {
    invalid("OPERATIONAL_TICKET_REQUIRES_CUSTOMER_LOCATION_VEHICLE");
  }

  const normalized = { ticketTypeCode, customerId, workLocationId, vehicleId, priority, summary, verifierUserId };
  const payloadHash = await sha256(normalized);
  const prior = await readReceipt(db, actor.user_id, deviceId, commandId);
  if (prior) return replayResult(prior, payloadHash);

  const customer = await db.prepare(
    "SELECT customer_id FROM customers WHERE customer_id=? AND status='ACTIVE'"
  ).bind(customerId).first();
  if (!customer) invalid("CUSTOMER_NOT_ACTIVE_OR_NOT_FOUND", 422);

  const type = await db.prepare(
    "SELECT ticket_type_id FROM ticket_types WHERE type_code=? AND status='ACTIVE'"
  ).bind(ticketTypeCode).first();
  if (!type) invalid("TICKET_TYPE_NOT_CONFIGURED", 422);

  if (!isReport) {
    const location = await db.prepare(
      "SELECT work_location_id FROM work_locations WHERE work_location_id=? AND customer_id=? AND status='ACTIVE'"
    ).bind(workLocationId, customerId).first();
    if (!location) invalid("WORK_LOCATION_NOT_ACTIVE_FOR_CUSTOMER", 422);
  }

  const verifier = await db.prepare(
    "SELECT user_id FROM users WHERE user_id=? AND role='SUPERVISOR' AND status='ACTIVE'"
  ).bind(verifierUserId).first();
  if (!verifier) invalid("VERIFIER_MUST_BE_ACTIVE_SUPERVISOR", 422);

  if (actor.role !== "SUPERUSER") {
    const creatorScoped = isReport
      ? await hasCustomerScope(db, actor.user_id, customerId, nowMs)
      : Boolean(await db.prepare(`
          SELECT 1 AS allowed FROM user_location_scopes
          WHERE user_id=? AND work_location_id=? AND status='ACTIVE'
            AND valid_from<=? AND (valid_until IS NULL OR valid_until>?)
          LIMIT 1
        `).bind(actor.user_id, workLocationId, nowMs, nowMs).first());
    if (!creatorScoped) invalid("WORK_LOCATION_SCOPE_REQUIRED", 403);
  }

  const verifierScoped = isReport
    ? await hasCustomerScope(db, verifierUserId, customerId, nowMs)
    : Boolean(await db.prepare(`
        SELECT 1 AS allowed FROM user_location_scopes
        WHERE user_id=? AND work_location_id=? AND status='ACTIVE'
          AND valid_from<=? AND (valid_until IS NULL OR valid_until>?)
        LIMIT 1
      `).bind(verifierUserId, workLocationId, nowMs, nowMs).first());
  if (!verifierScoped) invalid("VERIFIER_NOT_ASSIGNED_TO_CUSTOMER_LOCATION", 422);

  const ticketId = crypto.randomUUID();
  const assignmentId = crypto.randomUUID();
  const eventId = crypto.randomUUID();
  const receiptId = crypto.randomUUID();
  const ticketRef = await allocateOnlineReference(db, "TICKET", Number(getWitaDateKey(nowMs).slice(0, 4)));
  const responseJson = JSON.stringify({
    ok: true, outcome: "ACCEPTED", ticketId, ticketRef,
    status: "QUEUED", version: 1, verifierUserId, replayed: false
  });

  const statements = [
    db.prepare(`
      INSERT INTO tickets (
        ticket_id,ticket_ref,customer_id,work_location_id,vehicle_id,ticket_type_id,
        priority,status,summary,created_by,created_at,updated_at,due_at,version,
        pending_reason_code,revision_reason_code,closed_at,cancelled_at
      )
      SELECT ?,?,?,?,?,?,?,'QUEUED',?,?,?, ?,NULL,1,NULL,NULL,NULL,NULL
      WHERE EXISTS (SELECT 1 FROM customers WHERE customer_id=? AND status='ACTIVE')
        AND EXISTS (SELECT 1 FROM ticket_types WHERE ticket_type_id=? AND status='ACTIVE')
        AND (
          (? IS NULL AND ? IS NULL AND EXISTS (
            SELECT 1 FROM work_locations wl
            WHERE wl.customer_id=? AND wl.status='ACTIVE'
          ))
          OR
          (? IS NOT NULL AND ? IS NOT NULL AND EXISTS (
            SELECT 1 FROM work_locations wl
            WHERE wl.work_location_id=? AND wl.customer_id=? AND wl.status='ACTIVE'
          ))
        )
        AND (
          ?='SUPERUSER'
          OR (
            ? IS NOT NULL AND EXISTS (
              SELECT 1 FROM user_location_scopes s
              WHERE s.user_id=? AND s.work_location_id=? AND s.status='ACTIVE'
                AND s.valid_from<=? AND (s.valid_until IS NULL OR s.valid_until>?)
            )
          )
          OR (
            ? IS NULL AND EXISTS (
              SELECT 1 FROM work_locations wl
              JOIN user_location_scopes s ON s.work_location_id=wl.work_location_id
              WHERE wl.customer_id=? AND wl.status='ACTIVE' AND s.user_id=?
                AND s.status='ACTIVE' AND s.valid_from<=?
                AND (s.valid_until IS NULL OR s.valid_until>?)
            )
          )
        )
        AND EXISTS (
          SELECT 1 FROM users u
          WHERE u.user_id=? AND u.role='SUPERVISOR' AND u.status='ACTIVE'
        )
        AND (
          (? IS NOT NULL AND EXISTS (
            SELECT 1 FROM user_location_scopes s
            WHERE s.user_id=? AND s.work_location_id=? AND s.status='ACTIVE'
              AND s.valid_from<=? AND (s.valid_until IS NULL OR s.valid_until>?)
          ))
          OR
          (? IS NULL AND EXISTS (
            SELECT 1 FROM work_locations wl
            JOIN user_location_scopes s ON s.work_location_id=wl.work_location_id
            WHERE wl.customer_id=? AND wl.status='ACTIVE' AND s.user_id=?
              AND s.status='ACTIVE' AND s.valid_from<=?
              AND (s.valid_until IS NULL OR s.valid_until>?)
          ))
        )
    `).bind(
      ticketId,ticketRef,customerId,workLocationId,vehicleId,type.ticket_type_id,
      priority,summary,actor.user_id,nowMs,nowMs,
      customerId,type.ticket_type_id,
      workLocationId,vehicleId,customerId,
      workLocationId,vehicleId,workLocationId,customerId,
      actor.role,workLocationId,actor.user_id,workLocationId,nowMs,nowMs,
      workLocationId,customerId,actor.user_id,nowMs,nowMs,
      verifierUserId,
      workLocationId,verifierUserId,workLocationId,nowMs,nowMs,
      workLocationId,customerId,verifierUserId,nowMs,nowMs
    ),
    db.prepare(`
      INSERT INTO ticket_verifier_assignments
        (assignment_id,ticket_id,verifier_user_id,assigned_by,assigned_at)
      SELECT ?,?,?,?,? FROM tickets WHERE ticket_id=? AND changes()=1
    `).bind(assignmentId,ticketId,verifierUserId,actor.user_id,nowMs,ticketId),
    db.prepare(`
      INSERT INTO ticket_events
        (ticket_event_id,ticket_id,event_type,actor_user_id,occurred_at,prior_status,new_status,ticket_version,command_id,reason_code,metadata_json)
      SELECT ?,?,'TICKET_CREATED',?,?,NULL,'QUEUED',1,?,NULL,?
      FROM ticket_verifier_assignments WHERE ticket_id=? AND assignment_id=? AND changes()=1
    `).bind(eventId,ticketId,actor.user_id,nowMs,commandId,JSON.stringify({ticketTypeCode,verifierUserId}),ticketId,assignmentId),
    db.prepare(`
      INSERT INTO command_receipts
        (receipt_id,actor_user_id,device_id,command_id,command_type,payload_sha256,outcome,entity_type,entity_id,response_json,created_at)
      SELECT ?,?,?,?,?,?,
        CASE WHEN EXISTS (
          SELECT 1 FROM tickets t JOIN ticket_verifier_assignments va ON va.ticket_id=t.ticket_id AND va.ended_at IS NULL
          WHERE t.ticket_id=?
        ) THEN 'ACCEPTED' ELSE 'CONFLICT' END,
        'TICKET',?,
        CASE WHEN EXISTS (
          SELECT 1 FROM tickets t JOIN ticket_verifier_assignments va ON va.ticket_id=t.ticket_id AND va.ended_at IS NULL
          WHERE t.ticket_id=?
        ) THEN ? ELSE json_object('ok',0,'outcome','CONFLICT','code','CREATE_PRECONDITION_CHANGED','ticketId',?) END,
        ?
    `).bind(receiptId,actor.user_id,deviceId,commandId,"CREATE_TICKET",payloadHash,
      ticketId,ticketId,ticketId,responseJson,ticketId,nowMs)
  ];

  try {
    await db.batch(statements);
  } catch (error) {
    const raced = await readReceipt(db, actor.user_id, deviceId, commandId);
    if (raced) return replayResult(raced, payloadHash);
    throw error;
  }
  const receipt = await readReceipt(db, actor.user_id, deviceId, commandId);
  if (!receipt) throw new Error("TICKET_CREATE_RECEIPT_MISSING");
  const result = JSON.parse(receipt.response_json);
  if (receipt.outcome !== "ACCEPTED") return { ...result, replayed: false, statusCode: 409 };
  return { ...result, replayed: false, statusCode: 201 };
}
