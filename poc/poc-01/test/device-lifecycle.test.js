import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import worker from "../src/sync-command-handler.js";
import { computeDeviceCommandHash } from "../src/device-lifecycle-handler.js";
import {
  createFirebaseTestToken,
  firebaseTestProjectId,
  getFirebaseTestJwks
} from "./helpers/firebase-token.js";

const db = env.DDL_DB;
const testJwks = await getFirebaseTestJwks();
const workerEnv = {
  DDL_DB: db,
  ENVIRONMENT: "test",
  FIREBASE_PROJECT_ID: firebaseTestProjectId,
  AUTH_TEST_JWKS: JSON.stringify(testJwks),
  DEVICE_API_ENABLED: "true",
  SYNC_API_ENABLED: "true",
  ENABLE_TEST_METRICS: "true"
};

async function seedUser(suffix, role = "TECHNICIAN", status = "ACTIVE") {
  const userId = "device-user-" + suffix;
  const subject = "device-subject-" + suffix;
  await db.prepare(
    "INSERT INTO users (user_id, auth_subject, employee_number, display_name, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)"
  ).bind(userId, subject, "EMP-" + suffix, "Device User " + suffix, role, status, 1, 1).run();
  return { userId, subject };
}

async function seedDevice(userId, deviceId = crypto.randomUUID(), status = "ACTIVE", revokedBy = null) {
  const revoked = status === "REVOKED";
  await db.prepare(
    "INSERT INTO devices (device_id, user_id, device_label, status, registered_at, revoked_at, revoked_by, revoke_reason_code) VALUES (?,?,?,?,?,?,?,?)"
  ).bind(deviceId, userId, "Seed device", status, 1, revoked ? 2 : null,
    revoked ? revokedBy : null, revoked ? "DEVICE_LOST" : null).run();
  return deviceId;
}

const revokePath = (deviceId) => "/api/v1/devices/" + deviceId + "/revoke";

async function request(path, subject, body, deviceId = null) {
  const token = await createFirebaseTestToken(subject);
  const headers = {
    authorization: "Bearer " + token,
    "content-type": "application/json"
  };
  if (deviceId) headers["x-device-id"] = deviceId;
  return worker.fetch(new Request("https://local.test" + path, {
    method: "POST", headers, body: JSON.stringify(body)
  }), workerEnv);
}

async function registrationCommand() {
  const command = {
    commandId: crypto.randomUUID(),
    deviceId: crypto.randomUUID(),
    deviceLabel: "Chrome desktop"
  };
  command.payloadSha256 = await computeDeviceCommandHash({
    commandType: "REGISTER_DEVICE",
    deviceId: command.deviceId,
    deviceLabel: command.deviceLabel
  });
  return command;
}

async function revocationCommand(targetDeviceId, reasonCode = "DEVICE_LOST") {
  const command = {
    commandId: crypto.randomUUID(),
    targetDeviceId,
    reasonCode
  };
  command.payloadSha256 = await computeDeviceCommandHash({
    commandType: "REVOKE_DEVICE",
    targetDeviceId,
    reasonCode
  });
  return command;
}

describe("PT TPB device registration and revocation — local D1-compatible Worker", () => {
  it("registers the first device atomically and writes one audit event and receipt", async () => {
    const user = await seedUser("register-one");
    const command = await registrationCommand();
    const response = await request("/api/v1/devices/register", user.subject, command);
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.outcome).toBe("REGISTERED");
    expect(body.deviceId).toBe(command.deviceId);

    const device = await db.prepare(
      "SELECT user_id, status, device_label FROM devices WHERE device_id=?"
    ).bind(command.deviceId).first();
    expect(device).toEqual({ user_id: user.userId, status: "ACTIVE", device_label: "Chrome desktop" });
    const registrationTime = await db.prepare(
      "SELECT registered_at FROM devices WHERE device_id=?"
    ).bind(command.deviceId).first();
    expect(registrationTime.registered_at).toBeGreaterThan(1_000_000_000_000);
    const event = await db.prepare(
      "SELECT event_type, actor_user_id, command_id FROM device_events WHERE device_id=?"
    ).bind(command.deviceId).first();
    expect(event).toEqual({
      event_type: "DEVICE_REGISTERED", actor_user_id: user.userId, command_id: command.commandId
    });
    const registrationEventTime = await db.prepare(
      "SELECT occurred_at FROM device_events WHERE device_id=?"
    ).bind(command.deviceId).first();
    expect(registrationEventTime.occurred_at).toBeGreaterThan(1_000_000_000_000);
    const receipt = await db.prepare(
      "SELECT outcome, command_type FROM command_receipts WHERE actor_user_id=? AND device_id=? AND command_id=?"
    ).bind(user.userId, command.deviceId, command.commandId).first();
    expect(receipt).toEqual({ outcome: "ACCEPTED", command_type: "REGISTER_DEVICE" });
    const registrationReceiptTime = await db.prepare(
      "SELECT created_at FROM command_receipts WHERE actor_user_id=? AND device_id=? AND command_id=?"
    ).bind(user.userId, command.deviceId, command.commandId).first();
    expect(registrationReceiptTime.created_at).toBeGreaterThan(1_000_000_000_000);
  });

  it("rolls back a registration if the receipt insert fails", async () => {
    const user = await seedUser("register-atomic-rollback");
    const command = await registrationCommand();
    await db.prepare(`
      CREATE TRIGGER test_fail_device_register_receipt
      BEFORE INSERT ON command_receipts
      WHEN NEW.command_type = 'REGISTER_DEVICE'
      BEGIN SELECT RAISE(ABORT, 'INJECT_DEVICE_RECEIPT_FAILURE'); END
    `).run();
    let response;
    try {
      response = await request("/api/v1/devices/register", user.subject, command);
    } finally {
      await db.prepare("DROP TRIGGER IF EXISTS test_fail_device_register_receipt").run();
    }
    expect(response.status).toBe(409);
    const device = await db.prepare("SELECT COUNT(*) AS n FROM devices WHERE device_id=?")
      .bind(command.deviceId).first();
    const events = await db.prepare("SELECT COUNT(*) AS n FROM device_events WHERE device_id=?")
      .bind(command.deviceId).first();
    const receipts = await db.prepare("SELECT COUNT(*) AS n FROM command_receipts WHERE device_id=?")
      .bind(command.deviceId).first();
    expect([device.n, events.n, receipts.n]).toEqual([0, 0, 0]);
  });

  it("replays an identical registration without duplicate audit or receipt writes", async () => {
    const user = await seedUser("register-replay");
    const command = await registrationCommand();
    const first = await request("/api/v1/devices/register", user.subject, command);
    const second = await request("/api/v1/devices/register", user.subject, command);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect((await second.json()).replayed).toBe(true);
    const count = await db.prepare(
      "SELECT COUNT(*) AS n FROM device_events WHERE device_id=? AND command_id=?"
    ).bind(command.deviceId, command.commandId).first();
    expect(count.n).toBe(1);
  });

  it("serializes concurrent first-device registration attempts for one account", async () => {
    const user = await seedUser("register-race");
    const first = await registrationCommand();
    const second = await registrationCommand();
    const responses = await Promise.all([
      request("/api/v1/devices/register", user.subject, first),
      request("/api/v1/devices/register", user.subject, second)
    ]);
    const statuses = responses.map(response => response.status).sort((a,b)=>a-b);
    expect(statuses).toEqual([201, 409]);
    const active = await db.prepare(
      "SELECT COUNT(*) AS n FROM devices WHERE user_id=? AND status='ACTIVE'"
    ).bind(user.userId).first();
    const events = await db.prepare(
      "SELECT COUNT(*) AS n FROM device_events WHERE user_id=? AND event_type='DEVICE_REGISTERED'"
    ).bind(user.userId).first();
    const receipts = await db.prepare(
      "SELECT COUNT(*) AS n FROM command_receipts WHERE actor_user_id=? AND command_type='REGISTER_DEVICE'"
    ).bind(user.userId).first();
    expect([active.n, events.n, receipts.n]).toEqual([1, 1, 1]);
  });

  it("rejects a second active device instead of silently replacing the first", async () => {
    const user = await seedUser("register-conflict");
    await seedDevice(user.userId);
    const command = await registrationCommand();
    const response = await request("/api/v1/devices/register", user.subject, command);
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("ACTIVE_DEVICE_EXISTS");
  });

  it("does not allow a revoked device ID to be registered again", async () => {
    const admin = await seedUser("register-revoked-admin", "SUPERUSER");
    const user = await seedUser("register-revoked-target");
    const deviceId = crypto.randomUUID();
    await seedDevice(user.userId, deviceId, "REVOKED", admin.userId);
    const command = await registrationCommand();
    command.deviceId = deviceId;
    command.payloadSha256 = await computeDeviceCommandHash({
      commandType: "REGISTER_DEVICE", deviceId, deviceLabel: command.deviceLabel
    });
    const response = await request("/api/v1/devices/register", user.subject, command);
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("DEVICE_REVOKED");
  });

  it("rejects inactive D1 users even when the Firebase token is valid", async () => {
    const user = await seedUser("register-inactive", "TECHNICIAN", "INACTIVE");
    const command = await registrationCommand();
    const response = await request("/api/v1/devices/register", user.subject, command);
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("USER_INACTIVE");
  });

  it("rejects command ID reuse with a different registration payload", async () => {
    const user = await seedUser("register-idempotency");
    const command = await registrationCommand();
    expect((await request("/api/v1/devices/register", user.subject, command)).status).toBe(201);
    const changed = { ...command, deviceLabel: "Changed label" };
    changed.payloadSha256 = await computeDeviceCommandHash({
      commandType: "REGISTER_DEVICE",
      deviceId: changed.deviceId,
      deviceLabel: changed.deviceLabel
    });
    const response = await request("/api/v1/devices/register", user.subject, changed);
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("allows a Superuser to revoke another device and makes the revocation immediately effective online", async () => {
    const admin = await seedUser("revoke-admin", "SUPERUSER");
    const adminDevice = await seedDevice(admin.userId);
    const target = await seedUser("revoke-target");
    const targetDevice = await seedDevice(target.userId);
    const command = await revocationCommand(targetDevice, "DEVICE_LOST");

    const response = await request(revokePath(targetDevice), admin.subject, command, adminDevice);
    expect(response.status).toBe(200);
    expect((await response.json()).outcome).toBe("REVOKED");

    const revoked = await db.prepare(
      "SELECT status, revoked_by, revoke_reason_code FROM devices WHERE device_id=?"
    ).bind(targetDevice).first();
    expect(revoked).toEqual({
      status: "REVOKED", revoked_by: admin.userId, revoke_reason_code: "DEVICE_LOST"
    });
    const revocationTime = await db.prepare(
      "SELECT revoked_at FROM devices WHERE device_id=?"
    ).bind(targetDevice).first();
    expect(revocationTime.revoked_at).toBeGreaterThan(1_000_000_000_000);

    const event = await db.prepare(
      "SELECT event_type, actor_user_id, reason_code FROM device_events WHERE device_id=?"
    ).bind(targetDevice).first();
    expect(event).toEqual({
      event_type: "DEVICE_REVOKED", actor_user_id: admin.userId, reason_code: "DEVICE_LOST"
    });

    const replay = await request(revokePath(targetDevice), admin.subject, command, adminDevice);
    expect(replay.status).toBe(200);
    expect((await replay.json()).replayed).toBe(true);

    const blocked = await request("/api/v1/sync/commands", target.subject, { commands: [] }, targetDevice);
    expect(blocked.status).toBe(403);
    expect((await blocked.json()).code).toBe("DEVICE_OR_USER_INACTIVE");
  });

  it("rolls back device revocation if its receipt insert fails", async () => {
    const admin = await seedUser("revoke-atomic-admin", "SUPERUSER");
    const adminDevice = await seedDevice(admin.userId);
    const target = await seedUser("revoke-atomic-target");
    const targetDevice = await seedDevice(target.userId);
    const command = await revocationCommand(targetDevice);
    await db.prepare(`
      CREATE TRIGGER test_fail_device_revoke_receipt
      BEFORE INSERT ON command_receipts
      WHEN NEW.command_type = 'REVOKE_DEVICE'
      BEGIN SELECT RAISE(ABORT, 'INJECT_DEVICE_REVOKE_RECEIPT_FAILURE'); END
    `).run();
    let response;
    try {
      response = await request(revokePath(targetDevice), admin.subject, command, adminDevice);
    } finally {
      await db.prepare("DROP TRIGGER IF EXISTS test_fail_device_revoke_receipt").run();
    }
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("DEVICE_REVOCATION_CONFLICT");
    const targetState = await db.prepare("SELECT status FROM devices WHERE device_id=?")
      .bind(targetDevice).first();
    const events = await db.prepare("SELECT COUNT(*) AS n FROM device_events WHERE device_id=?")
      .bind(targetDevice).first();
    const receipts = await db.prepare(
      "SELECT COUNT(*) AS n FROM command_receipts WHERE actor_user_id=? AND device_id=? AND command_id=?"
    ).bind(admin.userId, adminDevice, command.commandId).first();
    expect(targetState.status).toBe("ACTIVE");
    expect([events.n, receipts.n]).toEqual([0, 0]);
  });

  it("does not allow a Technician to revoke devices", async () => {
    const technician = await seedUser("revoke-technician");
    const technicianDevice = await seedDevice(technician.userId);
    const target = await seedUser("revoke-technician-target");
    const targetDevice = await seedDevice(target.userId);
    const command = await revocationCommand(targetDevice);
    const response = await request(revokePath(targetDevice), technician.subject, command, technicianDevice);
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("ROLE_NOT_ALLOWED");
  });

  it("rejects a revocation path whose device ID differs from the command target", async () => {
    const admin = await seedUser("revoke-path-mismatch", "SUPERUSER");
    const adminDevice = await seedDevice(admin.userId);
    const target = await seedUser("revoke-path-target");
    const targetDevice = await seedDevice(target.userId);
    const otherTarget = await seedUser("revoke-path-other");
    const otherDevice = await seedDevice(otherTarget.userId);
    const command = await revocationCommand(targetDevice);
    const response = await request(revokePath(otherDevice), admin.subject, command, adminDevice);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("DEVICE_ID_PATH_MISMATCH");
    const state = await db.prepare("SELECT status FROM devices WHERE device_id=?")
      .bind(targetDevice).first();
    expect(state.status).toBe("ACTIVE");
  });

  it("does not expose the legacy device revocation route", async () => {
    const admin = await seedUser("revoke-legacy-route", "SUPERUSER");
    const adminDevice = await seedDevice(admin.userId);
    const target = await seedUser("revoke-legacy-target");
    const targetDevice = await seedDevice(target.userId);
    const command = await revocationCommand(targetDevice);
    const response = await request("/api/v1/devices/revoke", admin.subject, command, adminDevice);
    expect(response.status).toBe(404);
  });

  it("prevents a Superuser from revoking the device used for the request", async () => {
    const admin = await seedUser("revoke-self", "SUPERUSER");
    const adminDevice = await seedDevice(admin.userId);
    const command = await revocationCommand(adminDevice);
    const response = await request(revokePath(adminDevice), admin.subject, command, adminDevice);
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("SELF_REVOCATION_NOT_ALLOWED");
  });
});
