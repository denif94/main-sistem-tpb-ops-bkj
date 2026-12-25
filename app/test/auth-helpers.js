import { env } from "cloudflare:workers";
import worker from "../src/index.js";
import { generateId, nowUtcMs } from "../src/lib/ids.js";
import { hashNewPassword } from "../src/auth/password.js";

export const PROD_ENV = () => ({
  ...env,
  ENVIRONMENT: "production",
  ALLOW_DEV_AUTH_ADAPTER: "false"
});

export const DEV_ENV = () => ({
  ...env,
  ENVIRONMENT: "development",
  ALLOW_DEV_AUTH_ADAPTER: "true"
});

export function headersFor(actor) {
  return {
    "Content-Type": "application/json",
    "X-Dev-User-Id": actor.userId,
    "X-Dev-User-Role": actor.role,
    "X-Dev-User-Name": actor.displayName
  };
}

let seq = 0;
export function uniqueName(prefix = "user") {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

export async function insertUser({
  username,
  role = "TECHNICIAN",
  status = "ACTIVE",
  password = null,
  displayName = null,
  locationIds = [],
  employeeNumber = null,
  positionTitle = null,
  joinDate = null,
  profilePhotoRef = null,
  db = env.DB
}) {
  const userId = generateId("usr");
  const now = nowUtcMs();
  await db
    .prepare(
      `INSERT INTO users (
         user_id, username, auth_subject, employee_number, display_name, role, status,
         profile_photo_ref, position_title, join_date, version, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    )
    .bind(
      userId,
      username,
      `local:${userId}`,
      employeeNumber,
      displayName ?? `Synthetic ${username}`,
      role,
      status,
      profilePhotoRef,
      positionTitle,
      joinDate,
      now,
      now
    )
    .run();
  if (password !== null) {
    const cred = await hashNewPassword(password);
    await db
      .prepare(
        `INSERT INTO user_credentials (
           user_id, password_hash, password_salt, password_iterations, password_changed_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(userId, cred.passwordHash, cred.passwordSalt, cred.passwordIterations, now, now, now)
      .run();
  }
  for (const workLocationId of locationIds) {
    await db
      .prepare(
        `INSERT INTO user_location_scopes (
           scope_id, user_id, work_location_id, valid_from, valid_until, status,
           granted_by, reason_code, version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, NULL, 'ACTIVE', ?, 'TEST_ASSIGNMENT', 1, ?, ?)`
      )
      .bind(generateId("scope"), userId, workLocationId, now, userId, now, now)
      .run();
  }
  return { userId, username, role, status, displayName: displayName ?? `Synthetic ${username}` };
}

export async function apiRequest(
  path,
  { method = "GET", body, cookie = null, headers = {}, runtimeEnv = PROD_ENV() } = {}
) {
  const h = { "Content-Type": "application/json", ...headers };
  if (cookie) h.Cookie = `pttpb_session=${cookie}`;
  const req = new Request(`http://localhost${path}`, {
    method,
    headers: h,
    body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined
  });
  const res = await worker.fetch(req, runtimeEnv);
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  return { status: res.status, headers: res.headers, data, text };
}

export function extractCookieToken(response) {
  const setCookie = response.headers.get("Set-Cookie") ?? "";
  const match = setCookie.match(/pttpb_session=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export async function login(username, password, { runtimeEnv = PROD_ENV(), headers = {} } = {}) {
  const res = await apiRequest("/api/v1/auth/login", {
    method: "POST",
    body: { username, password },
    runtimeEnv,
    headers
  });
  return { ...res, cookie: extractCookieToken(res) };
}

export async function loginOk(username, password, options = {}) {
  const res = await login(username, password, options);
  if (res.status !== 200 || !res.cookie) {
    throw new Error(`login failed: ${res.status} ${res.text}`);
  }
  return { ...res.data, cookie: res.cookie };
}

export async function createCustomerAs(cookie, label = "SEC") {
  const res = await apiRequest("/api/v1/customers", {
    method: "POST",
    cookie,
    body: {
      customerName: `PT Synthetic ${label}`,
      customerCode: `SC-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 10000)}`,
      pic1Name: "Synthetic PIC",
      pic1Phone: "+62 812 0000 0000"
    }
  });
  if (res.status !== 201) throw new Error(`createCustomerAs failed: ${res.status} ${res.text}`);
  return res.data.data;
}

export async function createLocationAs(cookie, customerId, label = "SITE") {
  const res = await apiRequest(`/api/v1/customers/${customerId}/locations`, {
    method: "POST",
    cookie,
    body: {
      locationName: `Synthetic Site ${label}`,
      locationCode: `SL-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 10000)}`
    }
  });
  if (res.status !== 201) throw new Error(`createLocationAs failed: ${res.status} ${res.text}`);
  return res.data.data;
}

export function commandBody(payload, { commandId = crypto.randomUUID(), expectedVersion } = {}) {
  const body = { commandId, schemaVersion: 1, payload };
  if (expectedVersion !== undefined) body.expectedVersion = expectedVersion;
  return body;
}

export async function createTicketAs(cookie, { customerId, workLocationId, verifierUserId, overrides = {} }) {
  const res = await apiRequest("/api/v1/tickets", {
    method: "POST",
    cookie,
    body: commandBody({
      ticketKind: "OPERATIONAL",
      customerId,
      workLocationId,
      vehicleId: `SYN-${Math.floor(Math.random() * 100000)}`,
      ticketType: "INSTALLATION",
      priority: "NORMAL",
      summary: "Synthetic scoped ticket",
      verifierUserId,
      ...overrides
    })
  });
  if (res.status !== 201) throw new Error(`createTicketAs failed: ${res.status} ${res.text}`);
  return { ...res.data, ticketId: res.data.entity.id };
}

export async function createBatchAs(cookie, { customerId, workLocationId }) {
  const res = await apiRequest("/api/v1/mobilization-batches", {
    method: "POST",
    cookie,
    body: commandBody({ customerId, workLocationId })
  });
  if (res.status !== 201) throw new Error(`createBatchAs failed: ${res.status} ${res.text}`);
  return { ...res.data, batchId: res.data.entity.id };
}
