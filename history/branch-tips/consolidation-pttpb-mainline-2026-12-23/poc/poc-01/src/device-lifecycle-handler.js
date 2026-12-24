const encoder = new TextEncoder();

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

function isUuid(value) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function validHash(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function result(status, body) {
  return { status, body };
}

export async function computeDeviceCommandHash(command) {
  const canonical = JSON.stringify(stable({
    commandType: command.commandType,
    deviceId: command.deviceId ?? null,
    targetDeviceId: command.targetDeviceId ?? null,
    deviceLabel: command.deviceLabel ?? null,
    reasonCode: command.reasonCode ?? null
  }));
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(canonical));
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
}

async function readReceipt(db, actorUserId, deviceId, commandId) {
  return db.prepare(`
    SELECT command_type, payload_sha256, response_json
    FROM command_receipts
    WHERE actor_user_id = ? AND device_id = ? AND command_id = ?
  `).bind(actorUserId, deviceId, commandId).first();
}

function replayOrConflict(prior, commandType, payloadHash) {
  if (prior.command_type !== commandType || prior.payload_sha256 !== payloadHash) {
    return result(409, { ok: false, code: "IDEMPOTENCY_KEY_REUSED", replayed: false });
  }
  return result(200, { ...JSON.parse(prior.response_json), replayed: true });
}

async function registerDevice(db, claims, body, now = Math.floor(Date.now() / 1000)) {
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      !isUuid(body.commandId) || !isUuid(body.deviceId) ||
      !(body.deviceLabel === undefined || body.deviceLabel === null ||
        (typeof body.deviceLabel === "string" && body.deviceLabel.trim().length <= 64 &&
         !Array.from(body.deviceLabel).some(char => { const code = char.charCodeAt(0); return code < 32 || code === 127; }))) ||
      !validHash(body.payloadSha256)) {
    return result(400, { ok: false, code: "INVALID_DEVICE_REGISTRATION" });
  }
  const deviceLabel = body.deviceLabel?.trim() || null;
  const commandType = "REGISTER_DEVICE";
  const payloadHash = await computeDeviceCommandHash({
    commandType, deviceId: body.deviceId, deviceLabel
  });
  if (payloadHash !== body.payloadSha256) {
    return result(400, { ok: false, code: "PAYLOAD_HASH_MISMATCH" });
  }

  const user = await db.prepare(
    "SELECT user_id, status FROM users WHERE auth_subject = ?"
  ).bind(claims.sub).first();
  if (!user || user.status !== "ACTIVE") {
    return result(403, { ok: false, code: "USER_INACTIVE" });
  }

  const prior = await readReceipt(db, user.user_id, body.deviceId, body.commandId);
  if (prior) {
    const existing = await db.prepare(
      "SELECT status FROM devices WHERE device_id = ? AND user_id = ?"
    ).bind(body.deviceId, user.user_id).first();
    if (!existing || existing.status !== "ACTIVE") {
      return result(409, { ok: false, code: "DEVICE_REVOKED" });
    }
    return replayOrConflict(prior, commandType, payloadHash);
  }

  const existingDevice = await db.prepare(
    "SELECT user_id, status FROM devices WHERE device_id = ?"
  ).bind(body.deviceId).first();
  if (existingDevice) {
    return result(409, {
      ok: false,
      code: existingDevice.status === "REVOKED" ? "DEVICE_REVOKED" : "DEVICE_ID_ALREADY_USED"
    });
  }

  const activeDevice = await db.prepare(
    "SELECT device_id FROM devices WHERE user_id = ? AND status = 'ACTIVE'"
  ).bind(user.user_id).first();
  if (activeDevice) {
    return result(409, { ok: false, code: "ACTIVE_DEVICE_EXISTS" });
  }

  const eventId = "de-" + crypto.randomUUID();
  const receiptId = "rcpt-" + crypto.randomUUID();
  const responseBody = {
    ok: true, outcome: "REGISTERED", deviceId: body.deviceId,
    status: "ACTIVE", registeredAt: now
  };

  try {
    const batch = await db.batch([
      db.prepare(`
        INSERT INTO devices (device_id, user_id, device_label, status, registered_at)
        SELECT ?, u.user_id, ?, 'ACTIVE', ?
        FROM users u
        WHERE u.auth_subject = ? AND u.status = 'ACTIVE'
          AND NOT EXISTS (
            SELECT 1 FROM devices d
            WHERE d.user_id = u.user_id AND d.status = 'ACTIVE'
          )
      `).bind(body.deviceId, deviceLabel, now, claims.sub),

      db.prepare(`
        INSERT INTO device_events (
          device_event_id, device_id, user_id, event_type, actor_user_id,
          occurred_at, reason_code, command_id, metadata_json
        )
        SELECT ?, d.device_id, d.user_id, 'DEVICE_REGISTERED', d.user_id,
               ?, NULL, ?, ?
        FROM devices d
        WHERE d.device_id = ? AND d.user_id = ? AND d.status = 'ACTIVE'
          AND d.registered_at = ? AND changes() = 1
        UNION ALL
        SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL
        WHERE changes() <> 1 OR NOT EXISTS (
          SELECT 1 FROM devices d
          WHERE d.device_id = ? AND d.user_id = ? AND d.status = 'ACTIVE'
            AND d.registered_at = ?
        )
      `).bind(eventId, now, body.commandId,
        JSON.stringify({ deviceLabel }), body.deviceId, user.user_id, now,
        body.deviceId, user.user_id, now),

      db.prepare(`
        INSERT INTO command_receipts (
          receipt_id, actor_user_id, device_id, command_id, command_type,
          payload_sha256, outcome, entity_type, entity_id, response_json, created_at
        )
        SELECT ?, d.user_id, d.device_id, ?, ?, ?, 'ACCEPTED', 'DEVICE', d.device_id, ?, ?
        FROM devices d
        WHERE d.device_id = ? AND d.user_id = ? AND d.status = 'ACTIVE'
          AND d.registered_at = ? AND changes() = 1
        UNION ALL
        SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL
        WHERE changes() <> 1 OR NOT EXISTS (
          SELECT 1 FROM devices d
          WHERE d.device_id = ? AND d.user_id = ? AND d.status = 'ACTIVE'
            AND d.registered_at = ?
        )
      `).bind(receiptId, body.commandId, commandType, payloadHash,
        JSON.stringify(responseBody), now, body.deviceId, user.user_id, now,
        body.deviceId, user.user_id, now)
    ]);

    if (Number(batch[0]?.meta?.changes ?? 0) !== 1 ||
        Number(batch[1]?.meta?.changes ?? 0) !== 1 ||
        Number(batch[2]?.meta?.changes ?? 0) !== 1) {
      const currentUser = await db.prepare(
        "SELECT user_id, status FROM users WHERE user_id = ?"
      ).bind(user.user_id).first();
      if (!currentUser || currentUser.status !== "ACTIVE") {
        return result(403, { ok: false, code: "USER_INACTIVE" });
      }
      const currentActive = await db.prepare(
        "SELECT device_id FROM devices WHERE user_id = ? AND status = 'ACTIVE'"
      ).bind(user.user_id).first();
      return result(409, {
        ok: false,
        code: currentActive ? "ACTIVE_DEVICE_EXISTS" : "DEVICE_REGISTRATION_CONFLICT"
      });
    }
    return result(201, responseBody);
  } catch {
    const racedReceipt = await readReceipt(db, user.user_id, body.deviceId, body.commandId);
    if (racedReceipt) return replayOrConflict(racedReceipt, commandType, payloadHash);
    const currentUser = await db.prepare(
      "SELECT status FROM users WHERE user_id = ?"
    ).bind(user.user_id).first();
    if (!currentUser || currentUser.status !== "ACTIVE") {
      return result(403, { ok: false, code: "USER_INACTIVE" });
    }
    const racedDevice = await db.prepare(
      "SELECT user_id, status FROM devices WHERE device_id = ?"
    ).bind(body.deviceId).first();
    if (racedDevice) {
      return result(409, {
        ok: false,
        code: racedDevice.status === "REVOKED" ? "DEVICE_REVOKED" : "DEVICE_ID_ALREADY_USED"
      });
    }
    const racedActive = await db.prepare(
      "SELECT device_id FROM devices WHERE user_id = ? AND status = 'ACTIVE'"
    ).bind(user.user_id).first();
    return result(409, {
      ok: false,
      code: racedActive ? "ACTIVE_DEVICE_EXISTS" : "DEVICE_REGISTRATION_CONFLICT"
    });
  }
}

async function revokeDevice(db, actor, actorDeviceId, body, now = Math.floor(Date.now() / 1000)) {
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      !isUuid(body.commandId) || !isUuid(body.targetDeviceId) ||
      typeof body.reasonCode !== "string" ||
      !/^[A-Z][A-Z0-9_]{1,63}$/.test(body.reasonCode) ||
      !validHash(body.payloadSha256)) {
    return result(400, { ok: false, code: "INVALID_DEVICE_REVOCATION" });
  }
  if (actor.role !== "SUPERUSER") {
    return result(403, { ok: false, code: "ROLE_NOT_ALLOWED" });
  }
  if (body.targetDeviceId === actorDeviceId) {
    return result(403, { ok: false, code: "SELF_REVOCATION_NOT_ALLOWED" });
  }

  const commandType = "REVOKE_DEVICE";
  const payloadHash = await computeDeviceCommandHash({
    commandType, targetDeviceId: body.targetDeviceId, reasonCode: body.reasonCode
  });
  if (payloadHash !== body.payloadSha256) {
    return result(400, { ok: false, code: "PAYLOAD_HASH_MISMATCH" });
  }

  const prior = await readReceipt(db, actor.user_id, actorDeviceId, body.commandId);
  if (prior) return replayOrConflict(prior, commandType, payloadHash);

  const target = await db.prepare(
    "SELECT device_id, user_id, status FROM devices WHERE device_id = ?"
  ).bind(body.targetDeviceId).first();
  if (!target) return result(404, { ok: false, code: "DEVICE_NOT_FOUND" });
  if (target.status !== "ACTIVE") {
    return result(409, { ok: false, code: "DEVICE_ALREADY_REVOKED" });
  }

  const eventId = "de-" + crypto.randomUUID();
  const receiptId = "rcpt-" + crypto.randomUUID();
  const responseBody = {
    ok: true, outcome: "REVOKED", deviceId: body.targetDeviceId,
    revokedAt: now, reasonCode: body.reasonCode
  };

  try {
    const batch = await db.batch([
      db.prepare(`
        UPDATE devices
        SET status = 'REVOKED', revoked_at = ?, revoked_by = ?, revoke_reason_code = ?
        WHERE device_id = ? AND status = 'ACTIVE'
      `).bind(now, actor.user_id, body.reasonCode, body.targetDeviceId),

      db.prepare(`
        INSERT INTO device_events (
          device_event_id, device_id, user_id, event_type, actor_user_id,
          occurred_at, reason_code, command_id, metadata_json
        )
        SELECT ?, d.device_id, d.user_id, 'DEVICE_REVOKED', ?, ?, ?, ?, NULL
        FROM devices d
        WHERE d.device_id = ? AND d.status = 'REVOKED'
          AND d.revoked_by = ? AND d.revoked_at = ? AND changes() = 1
        UNION ALL
        SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL
        WHERE changes() <> 1 OR NOT EXISTS (
          SELECT 1 FROM devices d
          WHERE d.device_id = ? AND d.status = 'REVOKED'
            AND d.revoked_by = ? AND d.revoked_at = ?
        )
      `).bind(eventId, actor.user_id, now, body.reasonCode, body.commandId,
        body.targetDeviceId, actor.user_id, now,
        body.targetDeviceId, actor.user_id, now),

      db.prepare(`
        INSERT INTO command_receipts (
          receipt_id, actor_user_id, device_id, command_id, command_type,
          payload_sha256, outcome, entity_type, entity_id, response_json, created_at
        )
        SELECT ?, ?, d.device_id, ?, ?, ?, 'ACCEPTED', 'DEVICE', ?, ?, ?
        FROM devices d
        WHERE d.device_id = ? AND d.user_id = ? AND d.status = 'ACTIVE'
          AND changes() = 1
        UNION ALL
        SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL
        WHERE changes() <> 1 OR NOT EXISTS (
          SELECT 1 FROM devices active_actor
          WHERE active_actor.device_id = ? AND active_actor.user_id = ? AND active_actor.status = 'ACTIVE'
        )
      `).bind(receiptId, actor.user_id, body.commandId, commandType, payloadHash,
        body.targetDeviceId, JSON.stringify(responseBody), now, actorDeviceId, actor.user_id,
        actorDeviceId, actor.user_id)
    ]);

    if (Number(batch[0]?.meta?.changes ?? 0) !== 1 ||
        Number(batch[1]?.meta?.changes ?? 0) !== 1 ||
        Number(batch[2]?.meta?.changes ?? 0) !== 1) {
      return result(409, { ok: false, code: "DEVICE_ALREADY_REVOKED" });
    }
    return result(200, responseBody);
  } catch {
    const racedReceipt = await readReceipt(db, actor.user_id, actorDeviceId, body.commandId);
    if (racedReceipt) return replayOrConflict(racedReceipt, commandType, payloadHash);
    const currentActorDevice = await db.prepare(
      "SELECT status FROM devices WHERE device_id = ? AND user_id = ?"
    ).bind(actorDeviceId, actor.user_id).first();
    if (!currentActorDevice || currentActorDevice.status !== "ACTIVE") {
      return result(403, { ok: false, code: "DEVICE_OR_USER_INACTIVE" });
    }
    const currentTarget = await db.prepare(
      "SELECT status FROM devices WHERE device_id = ?"
    ).bind(body.targetDeviceId).first();
    if (currentTarget?.status === "REVOKED") {
      return result(409, { ok: false, code: "DEVICE_ALREADY_REVOKED" });
    }
    return result(409, { ok: false, code: "DEVICE_REVOCATION_CONFLICT" });
  }
}

export { registerDevice, revokeDevice };
