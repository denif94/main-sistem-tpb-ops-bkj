import { ApiError, ERROR_CODES, mapDatabaseError } from "../lib/errors.js";
import { generateId, nowUtcMs } from "../lib/ids.js";

function mapLocationRow(row) {
  return {
    workLocationId: row.work_location_id,
    customerId: row.customer_id,
    customerCode: row.customer_code ?? undefined,
    customerName: row.customer_name ?? undefined,
    locationCode: row.location_code,
    locationName: row.location_name,
    status: row.status,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export async function listLocationsByCustomer(db, customerId, scope = null) {
  const scoped = scope && !scope.all;
  const locationIds = scoped ? scope.locationIds ?? [] : [];
  if (scoped && locationIds.length === 0) return [];
  const locationWhere = scoped
    ? `AND wl.work_location_id IN (${locationIds.map(() => "?").join(",")})`
    : "";
  const binds = scoped ? [customerId, ...locationIds] : [customerId];
  const res = await db
    .prepare(
      `
      SELECT
        wl.work_location_id,
        wl.customer_id,
        c.customer_code,
        c.customer_name,
        wl.location_code,
        wl.location_name,
        wl.status,
        wl.version,
        wl.created_at,
        wl.updated_at
      FROM work_locations wl
      INNER JOIN customers c ON c.customer_id = wl.customer_id
      WHERE wl.customer_id = ? ${locationWhere}
      ORDER BY wl.location_name COLLATE NOCASE ASC, wl.work_location_id ASC
      LIMIT 200
      `
    )
    .bind(...binds)
    .all();

  return (res.results ?? []).map(mapLocationRow);
}

export async function getLocationRowById(db, locationId) {
  return db
    .prepare(
      `
      SELECT
        wl.work_location_id,
        wl.customer_id,
        c.customer_code,
        c.customer_name,
        wl.location_code,
        wl.location_name,
        wl.status,
        wl.version,
        wl.created_at,
        wl.updated_at
      FROM work_locations wl
      INNER JOIN customers c ON c.customer_id = wl.customer_id
      WHERE wl.work_location_id = ?
      `
    )
    .bind(locationId)
    .first();
}

export async function getLocationById(db, locationId) {
  const row = await getLocationRowById(db, locationId);
  return row ? mapLocationRow(row) : null;
}

export async function createLocation(db, customerId, input, actor, correlationId) {
  const workLocationId = generateId("loc");
  const auditId = generateId("aud");
  const now = nowUtcMs();

  const metadata = JSON.stringify({
    customerId,
    locationCode: input.locationCode,
    locationName: input.locationName
  });

  try {
    await db.batch([
      db
        .prepare(
          `
          INSERT INTO work_locations (
            work_location_id, customer_id, location_code, location_name,
            status, version, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'ACTIVE', 1, ?, ?)
          `
        )
        .bind(workLocationId, customerId, input.locationCode, input.locationName, now, now),
      db
        .prepare(
          `
          INSERT INTO audit_events (
            audit_event_id, actor_user_id, actor_role, action_code,
            entity_type, entity_id, prior_version, new_version,
            reason_text, correlation_id, source, metadata_json, occurred_at
          ) VALUES (?, ?, ?, 'WORK_LOCATION_CREATED', 'WORK_LOCATION', ?, NULL, 1, ?, ?, ?, ?, ?)
          `
        )
        .bind(
          auditId,
          actor.userId,
          actor.role,
          workLocationId,
          input.reason ?? "Work Location created",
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

  return getLocationById(db, workLocationId);
}

export async function updateLocation(db, locationId, existingRow, input, actor, correlationId) {
  const nextVersion = existingRow.version + 1;
  const now = nowUtcMs();
  const auditId = generateId("aud");

  let actionCode = "WORK_LOCATION_UPDATED";
  if (input.status !== existingRow.status) {
    actionCode = input.status === "INACTIVE" ? "WORK_LOCATION_DEACTIVATED" : "WORK_LOCATION_REACTIVATED";
  }

  const metadata = JSON.stringify({
    customerId: existingRow.customer_id,
    previousCode: existingRow.location_code,
    newCode: input.locationCode,
    previousName: existingRow.location_name,
    newName: input.locationName,
    previousStatus: existingRow.status,
    newStatus: input.status
  });

  let results;
  try {
    results = await db.batch([
      db
        .prepare(
          `
          UPDATE work_locations
          SET
            location_name = ?,
            location_code = ?,
            status = ?,
            version = version + 1,
            updated_at = ?
          WHERE work_location_id = ? AND version = ?
          `
        )
        .bind(
          input.locationName,
          input.locationCode,
          input.status,
          now,
          locationId,
          input.expectedVersion
        ),
      db
        .prepare(
          `
          INSERT INTO audit_events (
            audit_event_id, actor_user_id, actor_role, action_code,
            entity_type, entity_id, prior_version, new_version,
            reason_text, correlation_id, source, metadata_json, occurred_at
          )
          SELECT ?, ?, ?, ?, 'WORK_LOCATION', ?, ?, ?, ?, ?, ?, ?, ?
          WHERE changes() = 1
          `
        )
        .bind(
          auditId,
          actor.userId,
          actor.role,
          actionCode,
          locationId,
          existingRow.version,
          nextVersion,
          input.reason,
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

  const updateMeta = results[0]?.meta;
  if (!updateMeta || updateMeta.changes !== 1) {
    throw new ApiError(
      409,
      ERROR_CODES.STALE_VERSION,
      "This Work Location record was modified by another request. Reload the latest version and try again."
    );
  }

  return getLocationById(db, locationId);
}
