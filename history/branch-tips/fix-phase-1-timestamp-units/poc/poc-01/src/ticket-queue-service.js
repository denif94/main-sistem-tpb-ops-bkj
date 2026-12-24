const PAGE_SIZE = 10;
const ACTIONABLE = ["QUEUED", "PENDING", "REVISION"];

function invalid(code) {
  const error = new Error(code);
  error.code = code;
  error.status = 400;
  throw error;
}

function encodeCursor(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function decodeCursor(value, customerId) {
  if (typeof value !== "string" || value.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    invalid("INVALID_QUEUE_CURSOR");
  }
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
    const bytes = Uint8Array.from(atob(padded), char => char.charCodeAt(0));
    const cursor = JSON.parse(new TextDecoder().decode(bytes));
    if (!cursor || !Number.isInteger(cursor.s) || ![0, 1].includes(cursor.s) ||
        !Number.isInteger(cursor.p) || cursor.p < 0 || cursor.p > 3 ||
        !Number.isInteger(cursor.o) || ![0, 1].includes(cursor.o) ||
        !Number.isSafeInteger(cursor.c) || typeof cursor.id !== "string" ||
        !cursor.id || cursor.customerId !== customerId) {
      invalid("INVALID_QUEUE_CURSOR");
    }
    return cursor;
  } catch (error) {
    if (error?.code === "INVALID_QUEUE_CURSOR") throw error;
    invalid("INVALID_QUEUE_CURSOR");
  }
}

export async function listActionableTickets(db, actor, {
  customerId = null,
  cursorToken = null,
  nowMs
} = {}) {
  if (!db || !actor?.user_id || !actor?.role || !Number.isSafeInteger(nowMs)) {
    invalid("INVALID_QUEUE_CONTEXT");
  }
  if (customerId !== null && (typeof customerId !== "string" || !customerId.trim() || customerId.length > 128)) {
    invalid("INVALID_CUSTOMER_FILTER");
  }
  const cursor = cursorToken ? decodeCursor(cursorToken, customerId) : null;
  const cursorSql = cursor ? `
    AND (
      status_rank > ? OR
      (status_rank = ? AND priority_rank > ?) OR
      (status_rank = ? AND priority_rank = ? AND overdue_rank > ?) OR
      (status_rank = ? AND priority_rank = ? AND overdue_rank = ? AND created_at > ?) OR
      (status_rank = ? AND priority_rank = ? AND overdue_rank = ? AND created_at = ? AND ticket_id > ?)
    )
  ` : "";

  const statement = db.prepare(`
    WITH scoped AS (
      SELECT
        t.ticket_id, t.ticket_ref, t.customer_id, c.customer_code, c.customer_name,
        t.work_location_id, wl.location_code, wl.location_name,
        t.vehicle_id, tt.type_code AS ticket_type_code, tt.type_name AS ticket_type_name,
        t.priority, t.status, t.summary, t.created_at, t.updated_at, t.due_at,
        t.version, t.pending_reason_code, t.revision_reason_code,
        CASE WHEN t.status = 'REVISION' THEN 0 ELSE 1 END AS status_rank,
        CASE t.priority WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'NORMAL' THEN 2 ELSE 3 END AS priority_rank,
        CASE WHEN t.due_at IS NOT NULL AND t.due_at < ? THEN 0 ELSE 1 END AS overdue_rank
      FROM tickets t
      JOIN customers c ON c.customer_id = t.customer_id
      JOIN ticket_types tt ON tt.ticket_type_id = t.ticket_type_id
      LEFT JOIN work_locations wl ON wl.work_location_id = t.work_location_id
      WHERE t.status IN ('REVISION','QUEUED','PENDING')
        AND (? IS NULL OR t.customer_id = ?)
        AND (
          ? = 'SUPERUSER'
          OR (
            t.work_location_id IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM user_location_scopes s
              WHERE s.user_id = ? AND s.work_location_id = t.work_location_id
                AND s.status = 'ACTIVE' AND s.valid_from <= ?
                AND (s.valid_until IS NULL OR s.valid_until > ?)
            )
          )
          OR (
            t.work_location_id IS NULL
            AND EXISTS (
              SELECT 1 FROM work_locations report_wl
              JOIN user_location_scopes s ON s.work_location_id = report_wl.work_location_id
              WHERE report_wl.customer_id = t.customer_id AND report_wl.status = 'ACTIVE'
                AND s.user_id = ? AND s.status = 'ACTIVE' AND s.valid_from <= ?
                AND (s.valid_until IS NULL OR s.valid_until > ?)
            )
          )
        )
    )
    SELECT * FROM scoped
    WHERE 1=1
    ${cursorSql}
    ORDER BY status_rank ASC, priority_rank ASC, overdue_rank ASC, created_at ASC, ticket_id ASC
    LIMIT ?
  `);

  const binds = [
    nowMs, customerId, customerId, actor.role,
    actor.user_id, nowMs, nowMs, actor.user_id, nowMs, nowMs
  ];
  if (cursor) {
    binds.push(
      cursor.s, cursor.s, cursor.p,
      cursor.s, cursor.p, cursor.o,
      cursor.s, cursor.p, cursor.o, cursor.c,
      cursor.s, cursor.p, cursor.o, cursor.c, cursor.id
    );
  }
  binds.push(PAGE_SIZE + 1);
  const result = await statement.bind(...binds).all();
  const rows = result.results || [];
  const hasMore = rows.length > PAGE_SIZE;
  const page = rows.slice(0, PAGE_SIZE);
  const last = page[page.length - 1];
  const nextCursor = hasMore && last ? encodeCursor({
    s: last.status_rank,
    p: last.priority_rank,
    o: last.overdue_rank,
    c: last.created_at,
    id: last.ticket_id,
    customerId
  }) : null;

  return {
    items: page.map(row => ({
      ticketId: row.ticket_id,
      ticketRef: row.ticket_ref,
      customerId: row.customer_id,
      customerCode: row.customer_code,
      customerName: row.customer_name,
      workLocationId: row.work_location_id,
      workLocationCode: row.location_code,
      workLocationName: row.location_name,
      vehicleId: row.vehicle_id,
      ticketTypeCode: row.ticket_type_code,
      ticketTypeName: row.ticket_type_name,
      priority: row.priority,
      status: row.status,
      summary: row.summary,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      dueAt: row.due_at,
      version: row.version,
      pendingReasonCode: row.pending_reason_code,
      revisionReasonCode: row.revision_reason_code
    })),
    pageSize: PAGE_SIZE,
    nextCursor
  };
}
