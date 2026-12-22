function conflict(message) {
  const error = new Error(message);
  error.code = "CONFLICT";
  return error;
}

function invalidInput(message) {
  const error = new Error(message);
  error.code = "INVALID_INPUT";
  return error;
}

export async function claimGroup(db, { groupId, claimId, actorId }) {
  let results;
  try {
    results = await db.batch([
      db.prepare(`
        INSERT INTO group_claims(claim_id, ticket_group_id, actor_id)
        SELECT ?, tg.ticket_group_id, ?
        FROM ticket_groups tg
        WHERE tg.ticket_group_id = ?
          AND tg.lifecycle_state = 'ACTIVE'
          AND EXISTS (
            SELECT 1 FROM tickets t
            WHERE t.ticket_group_id = tg.ticket_group_id
          )
          AND NOT EXISTS (
            SELECT 1 FROM tickets t
            WHERE t.ticket_group_id = tg.ticket_group_id
              AND t.status NOT IN ('QUEUED','PENDING')
          )
          AND NOT EXISTS (
            SELECT 1 FROM processor_locks pl
            JOIN tickets t ON t.ticket_id = pl.ticket_id
            WHERE t.ticket_group_id = tg.ticket_group_id
              AND pl.released_at IS NULL
          )
          AND NOT EXISTS (
            SELECT 1 FROM group_claims gc
            WHERE gc.ticket_group_id = tg.ticket_group_id
              AND gc.released_at IS NULL
          )
      `).bind(claimId, actorId, groupId),
      db.prepare(`
        INSERT INTO group_claim_tickets(claim_id, ticket_id)
        SELECT ?, t.ticket_id
        FROM tickets t
        WHERE t.ticket_group_id = ?
          AND t.status IN ('QUEUED','PENDING')
          AND EXISTS (
            SELECT 1 FROM group_claims gc
            WHERE gc.claim_id = ?
              AND gc.ticket_group_id = t.ticket_group_id
              AND gc.released_at IS NULL
          )
      `).bind(claimId, groupId, claimId),
      // Force a constraint failure inside the batch if even one Group Ticket
      // was not linked. D1 rolls the entire batch back on SQL constraint errors.
      db.prepare(`
        INSERT INTO group_claim_tickets(claim_id, ticket_id)
        SELECT ?, NULL
        WHERE (
          SELECT COUNT(*) FROM group_claim_tickets WHERE claim_id = ?
        ) <> (
          SELECT COUNT(*) FROM tickets WHERE ticket_group_id = ?
        )
      `).bind(claimId, claimId, groupId)
    ]);
  } catch (error) {
    const message = error.message || "";
    if (/UNIQUE constraint failed: group_claims\.ticket_group_id/i.test(message)) {
      throw conflict("GROUP_ALREADY_CLAIMED");
    }
    if (/NOT NULL constraint failed: group_claim_tickets\.ticket_id/i.test(message)) {
      throw conflict("GROUP_NOT_CLAIMABLE");
    }
    throw error;
  }
  const claimed = results[0]?.meta?.changes ?? 0;
    const linked = results[1]?.meta?.changes ?? 0;
  if (claimed !== 1 || linked < 1) throw conflict("GROUP_NOT_CLAIMABLE");
  return { claimId, groupId, actorId, ticketCount: linked };
}

export async function startWork(db, { ticketId, lockId, actorId }) {
  let results;
  try {
    results = await db.batch([
      db.prepare(`
        INSERT INTO processor_locks(lock_id, ticket_id, actor_id)
        SELECT ?, t.ticket_id, ?
        FROM tickets t
        WHERE t.ticket_id = ?
          AND t.status IN ('QUEUED','PENDING')
          AND EXISTS (
            SELECT 1 FROM group_claim_tickets gct
            WHERE gct.ticket_id = t.ticket_id
              AND gct.released_at IS NULL
              AND EXISTS (
                SELECT 1 FROM group_claims gc
                WHERE gc.claim_id = gct.claim_id
                  AND gc.released_at IS NULL
              )
          )
      `).bind(lockId, actorId, ticketId),
      db.prepare(`
        UPDATE tickets
        SET status = 'IN_PROGRESS'
        WHERE ticket_id = ?
          AND status IN ('QUEUED','PENDING')
          AND EXISTS (
            SELECT 1 FROM processor_locks pl
            WHERE pl.ticket_id = tickets.ticket_id
              AND pl.actor_id = ?
              AND pl.lock_id = ?
              AND pl.released_at IS NULL
          )
      `).bind(ticketId, actorId, lockId),
      // A zero-row status update must fail inside the batch, not after commit.
      db.prepare(`
        INSERT INTO processor_locks(lock_id, ticket_id, actor_id)
        SELECT ?, NULL, ?
        WHERE NOT EXISTS (
          SELECT 1
          FROM processor_locks pl
          JOIN tickets t ON t.ticket_id = pl.ticket_id
          WHERE pl.lock_id = ?
            AND pl.ticket_id = ?
            AND pl.actor_id = ?
            AND pl.released_at IS NULL
            AND t.status = 'IN_PROGRESS'
        )
      `).bind(lockId, actorId, lockId, ticketId, actorId)
    ]);
  } catch (error) {
    const message = error.message || "";
    if (/UNIQUE constraint failed: processor_locks\./i.test(message)) {
      throw conflict("TICKET_ALREADY_LOCKED");
    }
    if (/NOT NULL constraint failed: processor_locks\.ticket_id/i.test(message)) {
      throw conflict("TICKET_LOCK_NOT_ACQUIRED");
    }
    throw error;
  }
  if ((results[0]?.meta?.changes ?? 0) !== 1 ||
      (results[1]?.meta?.changes ?? 0) !== 1) {
    throw conflict("TICKET_LOCK_NOT_ACQUIRED");
  }
  return { ticketId, lockId, actorId, status: "IN_PROGRESS" };
}

export async function registerIdentity(db, {
  identityId, deviceId, category, identityType, value
}) {
  if (typeof identityId !== "string" || !identityId.trim()) throw invalidInput("IDENTITY_ID_REQUIRED");
  if (typeof deviceId !== "string" || !deviceId.trim()) throw invalidInput("DEVICE_ID_REQUIRED");
  if (!["GPS", "DASHCAM"].includes(category)) throw invalidInput("DEVICE_CATEGORY_INVALID");
  if (!["IMEI", "SN", "UNIT_ID", "GSM"].includes(identityType)) throw invalidInput("IDENTITY_TYPE_INVALID");
  if (typeof value !== "string") throw invalidInput("IDENTITY_VALUE_REQUIRED");
  const normalized = value.trim().toUpperCase();
  if (!normalized) throw invalidInput("IDENTITY_VALUE_REQUIRED");
  await db.batch([
    db.prepare(
      "INSERT INTO devices(device_id, device_category, status) VALUES (?, ?, 'ACTIVE')"
    ).bind(deviceId, category),
    db.prepare(`
      INSERT INTO device_identity_registry(
        identity_id, device_id, identity_type, normalized_identity_value
      )
      VALUES (?, ?, ?, ?)
    `).bind(identityId, deviceId, identityType, normalized)
  ]);
  return { identityId, deviceId, identityType, normalized };
}

export async function closeIdentityAndDeactivate(db, { deviceId }) {
  const results = await db.batch([
    db.prepare(`
      UPDATE devices
      SET status = 'NONACTIVE'
      WHERE device_id = ?
        AND status = 'ACTIVE'
        AND EXISTS (
          SELECT 1 FROM device_identity_registry
          WHERE device_id = ? AND valid_to IS NULL
        )
    `).bind(deviceId, deviceId),
    db.prepare(`
      UPDATE device_identity_registry
      SET valid_to = CURRENT_TIMESTAMP
      WHERE device_id = ? AND valid_to IS NULL
    `).bind(deviceId)
  ]);
  if ((results[0]?.meta?.changes ?? 0) !== 1 ||
      (results[1]?.meta?.changes ?? 0) < 1) {
    throw conflict("DEVICE_IDENTITY_CLOSURE_FAILED");
  }
}

export async function createGroupWithFirstTicket(db, { groupId, ticketId }) {
  const results = await db.batch([
    db.prepare(`
      INSERT INTO ticket_groups(ticket_group_id, ticket_group_number, lifecycle_state)
      SELECT ?, 'G-' || printf('%010d', next_value), 'ACTIVE'
      FROM reference_sequences
      WHERE sequence_name = 'GROUP'
        AND EXISTS (
          SELECT 1 FROM reference_sequences WHERE sequence_name = 'TICKET'
        )
      RETURNING ticket_group_id, ticket_group_number
    `).bind(groupId),
    db.prepare(`
      INSERT INTO tickets(ticket_id, ticket_group_id, ticket_number, status)
      SELECT ?, ?, 'T-' || printf('%010d', next_value), 'QUEUED'
      FROM reference_sequences
      WHERE sequence_name = 'TICKET'
        AND EXISTS (
          SELECT 1 FROM reference_sequences WHERE sequence_name = 'GROUP'
        )
        AND EXISTS (
          SELECT 1 FROM ticket_groups
          WHERE ticket_group_id = ?
        )
      RETURNING ticket_id, ticket_number
    `).bind(ticketId, groupId, groupId),
    // Prevent a committed orphan Group if the first Ticket INSERT affects zero rows.
    db.prepare(`
      INSERT INTO tickets(ticket_id, ticket_group_id, ticket_number, status)
      SELECT ?, NULL, NULL, 'QUEUED'
      WHERE NOT EXISTS (SELECT 1 FROM tickets WHERE ticket_id = ?)
    `).bind(ticketId, ticketId)
  ]);
  // Reuse INSERT ... RETURNING rows; avoid two extra SELECT round trips.
  const group = results[0]?.results?.[0] ?? null;
  const ticket = results[1]?.results?.[0] ?? null;
  if (!group || !ticket) {
    throw new Error("GROUP_AND_FIRST_TICKET_ALLOCATION_FAILED");
  }
  return { group, ticket };
}

export async function allocateTicket(db, { ticketId, groupId }) {
  const result = await db.prepare(`
    INSERT INTO tickets(ticket_id, ticket_group_id, ticket_number, status)
    SELECT ?, ?, 'T-' || printf('%010d', next_value), 'QUEUED'
    FROM reference_sequences
    WHERE sequence_name = 'TICKET'
    RETURNING ticket_id, ticket_number
  `).bind(ticketId, groupId).first();
  if (!result) throw new Error("TICKET_REFERENCE_ALLOCATION_FAILED");
  return result;
}

export async function cancelGroup(db, { groupId }) {
  return db.batch([
    db.prepare(`
      UPDATE ticket_groups
      SET lifecycle_state = 'CANCELLED'
      WHERE ticket_group_id = ? AND lifecycle_state = 'ACTIVE'
    `).bind(groupId),
    db.prepare(`
      UPDATE tickets
      SET status = 'CANCELLED'
      WHERE ticket_group_id = ?
        AND status NOT IN ('CLOSED','CANCELLED')
        AND EXISTS (
          SELECT 1 FROM ticket_groups
          WHERE ticket_group_id = ? AND lifecycle_state = 'CANCELLED'
        )
    `).bind(groupId, groupId),
    db.prepare(`
      UPDATE group_claims
      SET released_at = CURRENT_TIMESTAMP
      WHERE ticket_group_id = ? AND released_at IS NULL
    `).bind(groupId),
    db.prepare(`
      UPDATE group_claim_tickets
      SET released_at = CURRENT_TIMESTAMP
      WHERE ticket_id IN (
        SELECT ticket_id FROM tickets WHERE ticket_group_id = ?
      ) AND released_at IS NULL
    `).bind(groupId),
    db.prepare(`
      UPDATE processor_locks
      SET released_at = CURRENT_TIMESTAMP
      WHERE ticket_id IN (
        SELECT ticket_id FROM tickets WHERE ticket_group_id = ?
      ) AND released_at IS NULL
    `).bind(groupId)
  ]);
}

export async function completeTicket(db, { ticketId }) {
  return db.prepare(`
    UPDATE tickets
    SET status = 'CLOSED'
    WHERE ticket_id = ? AND status = 'IN_PROGRESS'
  `).bind(ticketId).run();
}

export async function injectAtomicFailure(db, groupId) {
  return db.batch([
    db.prepare("UPDATE ticket_groups SET lifecycle_state = 'CANCELLED' WHERE ticket_group_id = ?")
      .bind(groupId),
    db.prepare("UPDATE tickets SET status = 'CANCELLED' WHERE ticket_group_id = ?")
      .bind(groupId),
    db.prepare("INSERT INTO table_that_does_not_exist(id) VALUES ('force-failure')")
  ]);
}
