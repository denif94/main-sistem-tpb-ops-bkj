import { ApiError, ERROR_CODES, mapDatabaseError } from "../lib/errors.js";
import { generateId, nowUtcMs } from "../lib/ids.js";
import { escapeLikePattern } from "../lib/validation.js";

function mapCustomerRow(row) {
  return {
    customerId: row.customer_id,
    customerCode: row.customer_code,
    customerName: row.customer_name,
    pic1Name: row.pic1_name,
    pic1Phone: row.pic1_phone,
    pic2Name: row.pic2_name ?? null,
    pic2Phone: row.pic2_phone ?? null,
    status: row.status,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    workLocationCount: Number(row.work_location_count ?? 0)
  };
}

function mapPicHistoryRow(row) {
  return {
    picHistoryId: row.pic_history_id,
    version: row.version,
    pic1Name: row.pic1_name,
    pic1Phone: row.pic1_phone,
    pic2Name: row.pic2_name ?? null,
    pic2Phone: row.pic2_phone ?? null,
    changedBy: row.changed_by,
    changeReason: row.change_reason ?? null,
    occurredAt: row.occurred_at
  };
}

function mapAuditRow(row) {
  return {
    auditEventId: row.audit_event_id,
    actorUserId: row.actor_user_id,
    actorRole: row.actor_role,
    actionCode: row.action_code,
    entityType: row.entity_type,
    entityId: row.entity_id,
    priorVersion: row.prior_version ?? null,
    newVersion: row.new_version ?? null,
    reasonText: row.reason_text ?? null,
    correlationId: row.correlation_id ?? null,
    source: row.source,
    metadata: row.metadata_json ? JSON.parse(row.metadata_json) : null,
    occurredAt: row.occurred_at
  };
}

export async function listCustomers(db, { search = "", status = "ALL", limit = 50, offset = 0, scope = null } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);

  const conditions = [];
  const params = [];

  if (scope && !scope.all) {
    if (!scope.customerIds || scope.customerIds.length === 0) {
      return { items: [], total: 0, limit: safeLimit, offset: safeOffset, hasMore: false };
    }
    conditions.push(`c.customer_id IN (${scope.customerIds.map(() => "?").join(",")})`);
    params.push(...scope.customerIds);
  }

  if (status === "ACTIVE" || status === "INACTIVE") {
    conditions.push("c.status = ?");
    params.push(status);
  }

  const trimmedSearch = String(search ?? "").trim();
  if (trimmedSearch.length > 0) {
    const escaped = `%${escapeLikePattern(trimmedSearch)}%`;
    conditions.push(
      "(c.customer_name LIKE ? ESCAPE '\\' OR c.customer_code LIKE ? ESCAPE '\\' OR c.pic1_name LIKE ? ESCAPE '\\')"
    );
    params.push(escaped, escaped, escaped);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const sql = `
    SELECT
      c.customer_id,
      c.customer_code,
      c.customer_name,
      c.pic1_name,
      c.pic1_phone,
      c.pic2_name,
      c.pic2_phone,
      c.status,
      c.version,
      c.created_at,
      c.updated_at,
      COUNT(wl.work_location_id) AS work_location_count
    FROM customers c
    LEFT JOIN work_locations wl
      ON wl.customer_id = c.customer_id
    ${whereClause}
    GROUP BY c.customer_id
    ORDER BY c.customer_name COLLATE NOCASE ASC, c.customer_id ASC
    LIMIT ? OFFSET ?
  `;

  const countSql = `SELECT COUNT(*) AS total FROM customers c ${whereClause}`;

  const [rowsRes, countRes] = await db.batch([
    db.prepare(sql).bind(...params, safeLimit, safeOffset),
    db.prepare(countSql).bind(...params)
  ]);

  const items = (rowsRes.results ?? []).map(mapCustomerRow);
  const total = Number(countRes.results?.[0]?.total ?? 0);

  return {
    items,
    total,
    limit: safeLimit,
    offset: safeOffset,
    hasMore: safeOffset + items.length < total
  };
}

export async function getCustomerRowById(db, customerId) {
  return db
    .prepare(
      `
      SELECT
        c.customer_id,
        c.customer_code,
        c.customer_name,
        c.pic1_name,
        c.pic1_phone,
        c.pic2_name,
        c.pic2_phone,
        c.status,
        c.version,
        c.created_at,
        c.updated_at,
        COUNT(wl.work_location_id) AS work_location_count
      FROM customers c
      LEFT JOIN work_locations wl
        ON wl.customer_id = c.customer_id
      WHERE c.customer_id = ?
      GROUP BY c.customer_id
      `
    )
    .bind(customerId)
    .first();
}

export async function getCustomerDetail(db, customerId, scope = null) {
  const customerRow = await getCustomerRowById(db, customerId);
  if (!customerRow) return null;

  const scopedLocations = scope && !scope.all;
  const locationIds = scopedLocations ? scope.locationIds ?? [] : [];
  const locationWhere = scopedLocations
    ? locationIds.length
      ? `AND work_location_id IN (${locationIds.map(() => "?").join(",")})`
      : "AND 1 = 0"
    : "";
  const locationBinds = scopedLocations ? [customerId, ...locationIds] : [customerId];

  const [locationsRes, picHistoryRes, auditRes] = await db.batch([
    db
      .prepare(
        `
        SELECT work_location_id, customer_id, location_code, location_name, status, version, created_at, updated_at
        FROM work_locations
        WHERE customer_id = ? ${locationWhere}
        ORDER BY location_name COLLATE NOCASE ASC, work_location_id ASC
        LIMIT 200
        `
      )
      .bind(...locationBinds),
    db
      .prepare(
        `
        SELECT pic_history_id, customer_id, version, pic1_name, pic1_phone, pic2_name, pic2_phone, changed_by, change_reason, occurred_at
        FROM customer_pic_history
        WHERE customer_id = ?
        ORDER BY version DESC
        LIMIT 25
        `
      )
      .bind(customerId),
    db
      .prepare(
        `
        SELECT audit_event_id, actor_user_id, actor_role, action_code, entity_type, entity_id,
               prior_version, new_version, reason_text, correlation_id, source, metadata_json, occurred_at
        FROM audit_events
        WHERE entity_type = 'CUSTOMER' AND entity_id = ?
        ORDER BY occurred_at DESC
        LIMIT 25
        `
      )
      .bind(customerId)
  ]);

  const workLocations = (locationsRes.results ?? []).map((row) => ({
    workLocationId: row.work_location_id,
    customerId: row.customer_id,
    locationCode: row.location_code,
    locationName: row.location_name,
    status: row.status,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }));

  return {
    ...mapCustomerRow(customerRow),
    workLocations,
    picHistory: (picHistoryRes.results ?? []).map(mapPicHistoryRow),
    auditEvents: (auditRes.results ?? []).map(mapAuditRow)
  };
}

export async function createCustomer(db, input, actor, correlationId) {
  const customerId = generateId("cust");
  const picHistoryId = generateId("pichist");
  const auditId = generateId("aud");
  const now = nowUtcMs();

  const metadata = JSON.stringify({
    customerCode: input.customerCode,
    customerName: input.customerName
  });

  try {
    await db.batch([
      db
        .prepare(
          `
          INSERT INTO customers (
            customer_id, customer_code, customer_name,
            pic1_name, pic1_phone, pic2_name, pic2_phone,
            status, version, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 1, ?, ?)
          `
        )
        .bind(
          customerId,
          input.customerCode,
          input.customerName,
          input.pic1Name,
          input.pic1Phone,
          input.pic2Name,
          input.pic2Phone,
          now,
          now
        ),
      db
        .prepare(
          `
          INSERT INTO customer_pic_history (
            pic_history_id, customer_id, version,
            pic1_name, pic1_phone, pic2_name, pic2_phone,
            changed_by, change_reason, occurred_at
          ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
          `
        )
        .bind(
          picHistoryId,
          customerId,
          input.pic1Name,
          input.pic1Phone,
          input.pic2Name,
          input.pic2Phone,
          actor.userId,
          input.reason ?? "Customer created",
          now
        ),
      db
        .prepare(
          `
          INSERT INTO audit_events (
            audit_event_id, actor_user_id, actor_role, action_code,
            entity_type, entity_id, prior_version, new_version,
            reason_text, correlation_id, source, metadata_json, occurred_at
          ) VALUES (?, ?, ?, 'CUSTOMER_CREATED', 'CUSTOMER', ?, NULL, 1, ?, ?, ?, ?, ?)
          `
        )
        .bind(
          auditId,
          actor.userId,
          actor.role,
          customerId,
          input.reason ?? "Customer created",
          correlationId,
          actor.authSource,
          metadata,
          now
        )
    ]);
  } catch (err) {
    const mapped = mapDatabaseError(err);
    if (mapped) throw mapped;
    throw err;
  }

  return getCustomerDetail(db, customerId);
}

export async function updateCustomer(db, customerId, existingRow, input, actor, correlationId) {
  const nextVersion = existingRow.version + 1;
  const now = nowUtcMs();
  const auditId = generateId("aud");

  let actionCode = "CUSTOMER_UPDATED";
  if (input.status !== existingRow.status) {
    actionCode = input.status === "INACTIVE" ? "CUSTOMER_ARCHIVED" : "CUSTOMER_REACTIVATED";
  }

  const metadata = JSON.stringify({
    previousStatus: existingRow.status,
    newStatus: input.status,
    picChanged: input.picChanged,
    nameChanged: input.customerName !== existingRow.customer_name
  });

  const statements = [
    db
      .prepare(
        `
        UPDATE customers
        SET
          customer_name = ?,
          pic1_name = ?,
          pic1_phone = ?,
          pic2_name = ?,
          pic2_phone = ?,
          status = ?,
          version = version + 1,
          updated_at = ?
        WHERE customer_id = ? AND version = ?
        `
      )
      .bind(
        input.customerName,
        input.pic1Name,
        input.pic1Phone,
        input.pic2Name,
        input.pic2Phone,
        input.status,
        now,
        customerId,
        input.expectedVersion
      )
  ];

  // Put audit_events immediately after UPDATE so changes() reflects the exact UPDATE row count.
  // If UPDATE affected 0 rows (stale version), audit_events inserts 0 rows (changes() stays 0),
  // and customer_pic_history also inserts 0 rows. Zero race window even within the same millisecond.
  statements.push(
    db
      .prepare(
        `
        INSERT INTO audit_events (
          audit_event_id, actor_user_id, actor_role, action_code,
          entity_type, entity_id, prior_version, new_version,
          reason_text, correlation_id, source, metadata_json, occurred_at
        )
        SELECT ?, ?, ?, ?, 'CUSTOMER', ?, ?, ?, ?, ?, ?, ?, ?
        WHERE changes() = 1
        `
      )
      .bind(
        auditId,
        actor.userId,
        actor.role,
        actionCode,
        customerId,
        existingRow.version,
        nextVersion,
        input.reason,
        correlationId,
        actor.authSource,
        metadata,
        now
      )
  );

  if (input.picChanged) {
    const picHistoryId = generateId("pichist");
    statements.push(
      db
        .prepare(
          `
          INSERT INTO customer_pic_history (
            pic_history_id, customer_id, version,
            pic1_name, pic1_phone, pic2_name, pic2_phone,
            changed_by, change_reason, occurred_at
          )
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE changes() = 1
          `
        )
        .bind(
          picHistoryId,
          customerId,
          nextVersion,
          input.pic1Name,
          input.pic1Phone,
          input.pic2Name,
          input.pic2Phone,
          actor.userId,
          input.reason ?? "Customer PIC updated",
          now
        )
    );
  }

  let results;
  try {
    results = await db.batch(statements);
  } catch (err) {
    const mapped = mapDatabaseError(err);
    if (mapped) throw mapped;
    throw err;
  }

  const updateMeta = results[0]?.meta;
  if (!updateMeta || updateMeta.changes !== 1) {
    throw new ApiError(
      409,
      ERROR_CODES.STALE_VERSION,
      "This Customer record was modified by another request. Reload the latest version and try again."
    );
  }

  return getCustomerDetail(db, customerId);
}
