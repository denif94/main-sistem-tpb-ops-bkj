import { verifyFirebaseIdToken } from "./firebase-id-token.js";
import { registerDevice, revokeDevice } from "./device-lifecycle-handler.js";
import { runDailyPendingTransitions } from "./daily-pending-scheduler.js";
import { isWitaMidnightCronInstant } from "./wita-time.js";
import { generateCurrentRecurringReportTickets } from "./report-scheduler.js";
import { createTicket } from "./ticket-create-service.js";
import { listActionableTickets } from "./ticket-queue-service.js";

const encoder = new TextEncoder();

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "cache-control": "no-store" }
  });
}

function base64UrlToBytes(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

export async function computeCommandHash(command) {
  const canonical = JSON.stringify(stable({
    commandType: command.commandType,
    ticketId: command.ticketId,
    expectedVersion: command.expectedVersion,
    payload: command.payload
  }));
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(canonical));
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
}

async function authenticateTestHs256(request, env) {
  const authorization = request.headers.get("authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const parts = token.split(".");
  if (parts.length !== 3 || !env.AUTH_SESSION_SECRET ||
      new TextEncoder().encode(env.AUTH_SESSION_SECRET).length < 32) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])));
    const claims = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1])));
    if (header.alg !== "HS256" || header.typ !== "JWT" ||
        claims.iss !== "pttpb-auth" || claims.aud !== "pttpb-api" ||
        typeof claims.sub !== "string" || typeof claims.device_id !== "string" ||
        !Number.isSafeInteger(claims.exp) || claims.exp <= Math.floor(Date.now() / 1000) ||
        !Number.isSafeInteger(claims.iat) || claims.iat > Math.floor(Date.now() / 1000) + 60) return null;
    const key = await crypto.subtle.importKey(
      "raw", encoder.encode(env.AUTH_SESSION_SECRET),
      { name: "HMAC", hash: "SHA-256" }, false, ["verify"]
    );
    const valid = await crypto.subtle.verify(
      "HMAC", key, base64UrlToBytes(parts[2]),
      encoder.encode(parts[0] + "." + parts[1])
    );
    return valid ? claims : null;
  } catch {
    return null;
  }
}

async function authenticate(request, env) {
  if (env.ENVIRONMENT === "test" && env.AUTH_MODE === "test-hs256") {
    return authenticateTestHs256(request, env);
  }
  const authorization = request.headers.get("authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  try {
    const testJwks = env.ENVIRONMENT === "test" && env.AUTH_TEST_JWKS
      ? JSON.parse(env.AUTH_TEST_JWKS) : undefined;
    return await verifyFirebaseIdToken(token, {
      projectId: env.FIREBASE_PROJECT_ID,
      ...(testJwks ? { jwks: testJwks } : {})
    });
  } catch {
    return null;
  }
}

async function resolveActor(db, claims, deviceId) {
  return db.prepare(`
    SELECT u.user_id, u.role
    FROM users u
    JOIN devices d ON d.user_id = u.user_id
    WHERE u.auth_subject = ?
      AND u.status = 'ACTIVE'
      AND d.device_id = ?
      AND d.status = 'ACTIVE'
  `).bind(claims.sub, deviceId).first();
}

function validateCommand(command) {
  if (!command || typeof command !== "object" ||
      typeof command.commandId !== "string" || !command.commandId.trim() ||
      command.commandId.length > 128 ||
      command.commandType !== "SUBMIT_PENDING" ||
      typeof command.ticketId !== "string" || !command.ticketId.trim() ||
      !Number.isSafeInteger(command.expectedVersion) || command.expectedVersion < 1 ||
      !/^[a-f0-9]{64}$/.test(command.payloadSha256 || "") ||
      !command.payload || typeof command.payload !== "object" || Array.isArray(command.payload) ||
      !/^[A-Z][A-Z0-9_]{1,63}$/.test(command.payload.reasonCode || "")) {
    return false;
  }
  return true;
}

async function readReceipt(db, actorId, deviceId, commandId) {
  return db.prepare(`
    SELECT command_type, payload_sha256, response_json
    FROM command_receipts
    WHERE actor_user_id = ? AND device_id = ? AND command_id = ?
  `).bind(actorId, deviceId, commandId).first();
}

async function processCommand(db, actor, deviceId, command, payloadHash, now, includeTestMetrics = false) {
  const prior = await readReceipt(db, actor.user_id, deviceId, command.commandId);
  if (prior) {
    if (prior.command_type !== command.commandType || prior.payload_sha256 !== payloadHash) {
      return {
        ok: false, commandId: command.commandId, ticketId: command.ticketId,
        outcome: "REJECTED", code: "IDEMPOTENCY_KEY_REUSED", replayed: false
      };
    }
    const replay = { ...JSON.parse(prior.response_json), replayed: true };
    if (includeTestMetrics) replay.diagnostics = { commandBatchRowsRead: 0, commandBatchRowsWritten: 0, replayed: true };
    return replay;
  }

  const ticketEventId = "evt-" + crypto.randomUUID();
  const receiptId = "rcpt-" + crypto.randomUUID();
  const reasonCode = command.payload.reasonCode;
  const expectedNextVersion = command.expectedVersion + 1;

  const statements = [
    db.prepare(`
      UPDATE tickets
      SET status = 'PENDING', pending_reason_code = ?, updated_at = ?, version = version + 1
      WHERE ticket_id = ? AND status = 'IN_PROGRESS' AND version = ?
        AND EXISTS (
          SELECT 1 FROM ticket_claims tc
          WHERE tc.ticket_id = tickets.ticket_id
            AND tc.assigned_to = ? AND tc.state = 'ACTIVE'
        )
        AND EXISTS (
          SELECT 1 FROM ticket_executions te
          WHERE te.ticket_id = tickets.ticket_id
            AND te.technician_id = ? AND te.ended_at IS NULL
        )
        AND EXISTS (
          SELECT 1 FROM user_location_scopes s
          WHERE s.user_id = ? AND s.work_location_id = tickets.work_location_id
            AND s.status = 'ACTIVE' AND s.valid_from <= ?
            AND (s.valid_until IS NULL OR s.valid_until > ?)
        )
    `).bind(reasonCode, now, command.ticketId, command.expectedVersion,
      actor.user_id, actor.user_id, actor.user_id, now, now),

    db.prepare(`
      UPDATE ticket_executions
      SET ended_at = ?, end_reason_code = 'SUBMIT_PENDING', version = version + 1
      WHERE ticket_id = ? AND technician_id = ? AND ended_at IS NULL
        AND changes() = 1
        AND EXISTS (
          SELECT 1 FROM tickets t
          WHERE t.ticket_id = ticket_executions.ticket_id
            AND t.status = 'PENDING' AND t.version = ?
        )
    `).bind(now, command.ticketId, actor.user_id, expectedNextVersion),

    db.prepare(`
      UPDATE ticket_claims
      SET state = 'RELEASED', ended_at = ?, end_reason_code = 'SUBMIT_PENDING',
          version = version + 1
      WHERE ticket_id = ? AND assigned_to = ? AND state = 'ACTIVE'
        AND changes() = 1
        AND EXISTS (
          SELECT 1 FROM tickets t
          WHERE t.ticket_id = ticket_claims.ticket_id
            AND t.status = 'PENDING' AND t.version = ?
        )
    `).bind(now, command.ticketId, actor.user_id, expectedNextVersion),

    db.prepare(`
      INSERT INTO ticket_events (
        ticket_event_id, ticket_id, event_type, actor_user_id, occurred_at,
        prior_status, new_status, ticket_version, command_id, reason_code, metadata_json
      )
      SELECT ?, t.ticket_id, 'SUBMIT_PENDING', ?, ?, 'IN_PROGRESS', 'PENDING',
             t.version, ?, ?, '{}'
      FROM tickets t
      WHERE changes() = 1
        AND t.ticket_id = ? AND t.status = 'PENDING' AND t.version = ?
        AND EXISTS (
          SELECT 1 FROM ticket_executions te
          WHERE te.ticket_id = t.ticket_id AND te.ended_at = ?
            AND te.end_reason_code = 'SUBMIT_PENDING' AND te.technician_id = ?
        )
        AND EXISTS (
          SELECT 1 FROM ticket_claims tc
          WHERE tc.ticket_id = t.ticket_id AND tc.state = 'RELEASED'
            AND tc.ended_at = ? AND tc.end_reason_code = 'SUBMIT_PENDING'
            AND tc.assigned_to = ?
        )
    `).bind(ticketEventId, actor.user_id, now, command.commandId, reasonCode,
      command.ticketId, expectedNextVersion, now, actor.user_id, now, actor.user_id),

    db.prepare(`
      INSERT INTO command_receipts (
        receipt_id, actor_user_id, device_id, command_id, command_type,
        payload_sha256, outcome, entity_type, entity_id, response_json, created_at
      )
      SELECT ?, ?, ?, ?, ?, ?,
        CASE WHEN EXISTS (
          SELECT 1 FROM ticket_events ev
          WHERE ev.command_id = ? AND ev.ticket_id = t.ticket_id
            AND ev.event_type = 'SUBMIT_PENDING' AND ev.ticket_version = t.version
        )
          AND t.status = 'PENDING' AND t.version = ?
          AND t.pending_reason_code = ?
          AND EXISTS (
            SELECT 1 FROM ticket_executions te
            WHERE te.ticket_id = t.ticket_id AND te.ended_at = ?
              AND te.end_reason_code = 'SUBMIT_PENDING'
              AND te.technician_id = ?
          )
          AND EXISTS (
            SELECT 1 FROM ticket_claims tc
            WHERE tc.ticket_id = t.ticket_id AND tc.state = 'RELEASED'
              AND tc.ended_at = ? AND tc.end_reason_code = 'SUBMIT_PENDING'
              AND tc.assigned_to = ?
          )
        THEN 'ACCEPTED' ELSE 'CONFLICT' END,
        'TICKET', ?,
        json_object(
          'ok', CASE WHEN EXISTS (
            SELECT 1 FROM ticket_events ev
            WHERE ev.command_id = ? AND ev.ticket_id = t.ticket_id
              AND ev.event_type = 'SUBMIT_PENDING' AND ev.ticket_version = t.version
          ) AND t.status = 'PENDING' AND t.version = ?
            AND t.pending_reason_code = ? THEN 1 ELSE 0 END,
          'commandId', ?, 'ticketId', ?,
          'outcome', CASE WHEN EXISTS (
            SELECT 1 FROM ticket_events ev
            WHERE ev.command_id = ? AND ev.ticket_id = t.ticket_id
              AND ev.event_type = 'SUBMIT_PENDING' AND ev.ticket_version = t.version
          ) AND t.status = 'PENDING' AND t.version = ?
            AND t.pending_reason_code = ? THEN 'ACCEPTED' ELSE 'CONFLICT' END,
          'version', t.version, 'status', t.status,
          'code', CASE WHEN EXISTS (
            SELECT 1 FROM ticket_events ev
            WHERE ev.command_id = ? AND ev.ticket_id = t.ticket_id
              AND ev.event_type = 'SUBMIT_PENDING' AND ev.ticket_version = t.version
          ) AND t.status = 'PENDING' AND t.version = ?
            AND t.pending_reason_code = ? THEN NULL ELSE 'STALE_VERSION_OR_STATE' END
        ),
        ?
      FROM (SELECT 1) seed
      LEFT JOIN tickets t ON t.ticket_id = ?
    `).bind(receiptId, actor.user_id, deviceId, command.commandId,
      command.commandType, payloadHash,
      command.commandId, expectedNextVersion, reasonCode,
      now, actor.user_id, now, actor.user_id, command.ticketId,
      command.commandId, expectedNextVersion, reasonCode,
      command.commandId, command.ticketId,
      command.commandId, expectedNextVersion, reasonCode,
      command.commandId, expectedNextVersion, reasonCode,
      now, command.ticketId)
  ];

  try {
    const batchResults = await db.batch(statements);
    var commandBatchMetrics = batchResults.reduce((total, result) => ({
      rowsRead: total.rowsRead + Number(result.meta?.rows_read ?? result.meta?.rowsRead ?? 0),
      rowsWritten: total.rowsWritten + Number(result.meta?.rows_written ?? result.meta?.rowsWritten ?? 0)
    }), { rowsRead: 0, rowsWritten: 0 });
  } catch (error) {
    if (includeTestMetrics) console.error("SYNC_TEST_BATCH_ERROR", String(error?.message || error));
    const racedReceipt = await readReceipt(db, actor.user_id, deviceId, command.commandId);
    if (racedReceipt) {
      if (racedReceipt.command_type !== command.commandType || racedReceipt.payload_sha256 !== payloadHash) {
        return {
          ok: false, commandId: command.commandId, ticketId: command.ticketId,
          outcome: "REJECTED", code: "IDEMPOTENCY_KEY_REUSED", replayed: false
        };
      }
      const replay = { ...JSON.parse(racedReceipt.response_json), replayed: true };
      if (includeTestMetrics) replay.diagnostics = { commandBatchRowsRead: 0, commandBatchRowsWritten: 0, replayed: true };
      return replay;
    }
    return {
      ok: false, commandId: command.commandId, ticketId: command.ticketId,
      outcome: "REJECTED", code: "COMMAND_PROCESSING_FAILED", retryable: true
    };
  }

  const receipt = await readReceipt(db, actor.user_id, deviceId, command.commandId);
  if (!receipt) throw new Error("COMMAND_RECEIPT_NOT_CREATED");
  const result = JSON.parse(receipt.response_json);
  if (includeTestMetrics) result.diagnostics = {
    commandBatchRowsRead: commandBatchMetrics?.rowsRead ?? 0,
    commandBatchRowsWritten: commandBatchMetrics?.rowsWritten ?? 0,
    replayed: false
  };
  return result;
}

export async function handleTicketQueueRequest(request, env) {
  if (env.TICKET_QUEUE_API_ENABLED !== "true") {
    return json({ ok: false, code: "NOT_FOUND" }, 404);
  }
  const claims = await authenticate(request, env);
  if (!claims) return json({ ok: false, code: "UNAUTHORIZED" }, 401);

  const deviceId = env.ENVIRONMENT === "test" && env.AUTH_MODE === "test-hs256"
    ? claims.device_id : request.headers.get("x-device-id");
  if (typeof deviceId !== "string" || !deviceId.trim() || deviceId.length > 128) {
    return json({ ok: false, code: "DEVICE_REQUIRED" }, 403);
  }
  const actor = await resolveActor(env.DDL_DB, claims, deviceId);
  if (!actor) return json({ ok: false, code: "DEVICE_OR_USER_INACTIVE" }, 403);

  const url = new URL(request.url);
  const allowed = new Set(["customerId", "cursor"]);
  for (const key of url.searchParams.keys()) {
    if (!allowed.has(key) || url.searchParams.getAll(key).length !== 1) {
      return json({ ok: false, code: "UNSUPPORTED_QUEUE_QUERY" }, 400);
    }
  }
  const customerId = url.searchParams.has("customerId") ? url.searchParams.get("customerId") : null;
  const cursor = url.searchParams.has("cursor") ? url.searchParams.get("cursor") : null;
  try {
    const result = await listActionableTickets(env.DDL_DB, actor, {
      customerId, cursorToken: cursor, nowMs: Date.now()
    });
    return json({ ok: true, ...result });
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    return json({ ok: false, code: error?.code || "TICKET_QUEUE_FAILED" }, status);
  }
}

export async function handleTicketCreateRequest(request, env) {
  if (env.TICKET_CREATE_API_ENABLED !== "true") {
    return json({ ok: false, code: "NOT_FOUND" }, 404);
  }
  const claims = await authenticate(request, env);
  if (!claims) return json({ ok: false, code: "UNAUTHORIZED" }, 401);

  const deviceId = env.ENVIRONMENT === "test" && env.AUTH_MODE === "test-hs256"
    ? claims.device_id : request.headers.get("x-device-id");
  if (typeof deviceId !== "string" || !deviceId.trim() || deviceId.length > 128) {
    return json({ ok: false, code: "DEVICE_REQUIRED" }, 403);
  }
  const actor = await resolveActor(env.DDL_DB, claims, deviceId);
  if (!actor) return json({ ok: false, code: "DEVICE_OR_USER_INACTIVE" }, 403);

  const commandId = request.headers.get("idempotency-key") || "";
  let body;
  try { body = await request.json(); }
  catch { return json({ ok: false, code: "INVALID_JSON" }, 400); }

  try {
    const result = await createTicket(
      env.DDL_DB, body, actor, deviceId, commandId, Date.now()
    );
    const { statusCode = result.replayed ? 200 : 201, ...response } = result;
    return json(response, statusCode);
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    const code = error?.code || "TICKET_CREATE_FAILED";
    if (env.ENVIRONMENT === "test" && status === 500) {
      console.error("TICKET_CREATE_TEST_ERROR", String(error?.message || error));
    }
    return json({ ok: false, code }, status);
  }
}

export async function scheduled(controller, env, ctx) {
  if (env.DAILY_PENDING_ENABLED !== "true") return;
  const scheduledAt = Number(controller?.scheduledTime ?? Date.now());
  if (!isWitaMidnightCronInstant(scheduledAt)) return;
  const jobs = [runDailyPendingTransitions(env.DDL_DB, scheduledAt)];
  if (env.RECURRING_REPORTS_ENABLED === "true") jobs.push(generateCurrentRecurringReportTickets(env.DDL_DB, scheduledAt));
  ctx.waitUntil(Promise.allSettled(jobs));
}

export default {
  scheduled,
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "pttpb-architecture-sync", version: 1 });
    }
    const isSyncRequest = request.method === "POST" && url.pathname === "/api/v1/sync/commands"
      && env.SYNC_API_ENABLED === "true";
    const isDeviceRegisterRequest = request.method === "POST" && url.pathname === "/api/v1/devices/register"
      && env.DEVICE_API_ENABLED === "true";
    const deviceRevokeMatch = request.method === "POST"
      ? url.pathname.match(/^\/api\/v1\/devices\/([0-9a-f-]{36})\/revoke$/i)
      : null;
    const isDeviceRevokeRequest = Boolean(deviceRevokeMatch)
      && env.DEVICE_API_ENABLED === "true";
    const isTestInspect = request.method === "GET" && url.pathname === "/api/v1/test/inspect"
      && env.ENVIRONMENT === "test" && env.ENABLE_TEST_METRICS === "true";
    if (!isSyncRequest && !isDeviceRegisterRequest && !isDeviceRevokeRequest && !isTestInspect) {
      return json({ ok: false, code: "NOT_FOUND" }, 404);
    }

    const claims = await authenticate(request, env);
    if (!claims) return json({ ok: false, code: "UNAUTHORIZED" }, 401);

    if (isDeviceRegisterRequest) {
      let registrationBody;
      try { registrationBody = await request.json(); }
      catch { return json({ ok: false, code: "INVALID_JSON" }, 400); }
      const registration = await registerDevice(env.DDL_DB, claims, registrationBody);
      return json(registration.body, registration.status);
    }

    const deviceId = env.ENVIRONMENT === "test" && env.AUTH_MODE === "test-hs256"
      ? claims.device_id : request.headers.get("x-device-id");
    if (typeof deviceId !== "string" || !deviceId.trim() || deviceId.length > 128) {
      return json({ ok: false, code: "DEVICE_REQUIRED" }, 403);
    }
    const actor = await resolveActor(env.DDL_DB, claims, deviceId);
    if (!actor) return json({ ok: false, code: "DEVICE_OR_USER_INACTIVE" }, 403);

    if (isTestInspect) {
      const ticketId = url.searchParams.get("ticketId");
      if (!ticketId || ticketId.length > 128) {
        return json({ ok: false, code: "INVALID_TICKET_ID" }, 400);
      }
      const ticket = await env.DDL_DB.prepare(`
        SELECT t.ticket_id, t.status, t.version,
          (SELECT COUNT(*) FROM ticket_claims tc
            WHERE tc.ticket_id = t.ticket_id AND tc.state = 'ACTIVE') AS active_claims,
          (SELECT COUNT(*) FROM ticket_executions te
            WHERE te.ticket_id = t.ticket_id AND te.ended_at IS NULL) AS active_executions,
          (SELECT COUNT(*) FROM ticket_events ev
            WHERE ev.ticket_id = t.ticket_id) AS event_count
        FROM tickets t
        WHERE t.ticket_id = ?
      `).bind(ticketId).first();
      if (!ticket) return json({ ok: false, code: "TICKET_NOT_FOUND" }, 404);
      return json({ ok: true, ticket });
    }

    if (isDeviceRevokeRequest) {
      let revocationBody;
      try { revocationBody = await request.json(); }
      catch { return json({ ok: false, code: "INVALID_JSON" }, 400); }
      if (revocationBody?.targetDeviceId !== deviceRevokeMatch[1]) {
        return json({ ok: false, code: "DEVICE_ID_PATH_MISMATCH" }, 400);
      }
      const revocation = await revokeDevice(env.DDL_DB, actor, deviceId, revocationBody);
      return json(revocation.body, revocation.status);
    }

    if (actor.role !== "TECHNICIAN") return json({ ok: false, code: "ROLE_NOT_ALLOWED" }, 403);

    let body;
    try { body = await request.json(); }
    catch { return json({ ok: false, code: "INVALID_JSON" }, 400); }
    if (!body || !Array.isArray(body.commands) || body.commands.length < 1 ||
        body.commands.length > 10 || body.commands.some(command => !validateCommand(command))) {
      return json({ ok: false, code: "INVALID_COMMAND_BATCH" }, 400);
    }
    const ids = body.commands.map(command => command.commandId);
    if (new Set(ids).size !== ids.length) {
      return json({ ok: false, code: "DUPLICATE_COMMAND_ID_IN_BATCH" }, 400);
    }

    const results = [];
    for (const command of body.commands) {
      const actualHash = await computeCommandHash(command);
      if (actualHash !== command.payloadSha256) {
        results.push({
          ok: false, commandId: command.commandId, ticketId: command.ticketId,
          outcome: "REJECTED", code: "PAYLOAD_HASH_MISMATCH"
        });
        continue;
      }
      try {
        results.push(await processCommand(
          env.DDL_DB, actor, deviceId, command, actualHash,
          Date.now(), env.ENABLE_TEST_METRICS === "true"
        ));
      } catch (error) {
        if (env.ENVIRONMENT === "test") console.error("SYNC_TEST_COMMAND_ERROR", String(error?.message || error));
        results.push({
          ok: false, commandId: command.commandId, ticketId: command.ticketId,
          outcome: "REJECTED", code: "COMMAND_PROCESSING_FAILED", retryable: true
        });
      }
    }
    return json({ ok: true, results });
  }
};
