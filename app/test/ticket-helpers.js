import { env } from "cloudflare:workers";
import worker from "../src/index.js";

export const DEV_ENV = () => ({
  ...env,
  ENVIRONMENT: "development",
  ALLOW_DEV_AUTH_ADAPTER: "true"
});

export const USERS = Object.freeze({
  superuser: { userId: "test-superuser-1", role: "SUPERUSER", displayName: "Test Superuser" },
  superuser2: { userId: "test-superuser-2", role: "SUPERUSER", displayName: "Test Superuser 2" },
  tech1: { userId: "test-tech-1", role: "TECHNICIAN", displayName: "Test Technician 1" },
  tech2: { userId: "test-tech-2", role: "TECHNICIAN", displayName: "Test Technician 2" },
  supervisor1: { userId: "dev-supervisor-1", role: "SUPERVISOR", displayName: "Dev Supervisor (Local)" },
  supervisor2: { userId: "dev-supervisor-2", role: "SUPERVISOR", displayName: "Dev Supervisor 2 (Local)" },
  supervisor3: { userId: "dev-supervisor-3", role: "SUPERVISOR", displayName: "Dev Supervisor 3 (Local)" },
  manager: { userId: "test-manager-1", role: "MANAGER", displayName: "Test Manager" }
});

export function headersFor(actor) {
  return {
    "Content-Type": "application/json",
    "X-Dev-User-Id": actor.userId,
    "X-Dev-User-Role": actor.role,
    "X-Dev-User-Name": actor.displayName
  };
}

export async function apiRequest(
  path,
  { method = "GET", body, actor = USERS.superuser, headers = null, runtimeEnv = DEV_ENV() } = {}
) {
  const req = new Request(`http://localhost${path}`, {
    method,
    headers: headers ?? headersFor(actor),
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

export function commandBody(payload, { commandId = crypto.randomUUID(), expectedVersion } = {}) {
  const body = { commandId, schemaVersion: 1, payload };
  if (expectedVersion !== undefined) body.expectedVersion = expectedVersion;
  return body;
}

let codeSeq = 0;
export function uniqueCode(prefix) {
  codeSeq += 1;
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${codeSeq}`;
}

export async function createCustomer(label = "TCK") {
  const res = await apiRequest("/api/v1/customers", {
    method: "POST",
    actor: USERS.superuser,
    body: {
      customerName: `PT Synthetic ${label}`,
      customerCode: uniqueCode(label),
      pic1Name: "Synthetic PIC",
      pic1Phone: "+62 812 0000 0000"
    }
  });
  if (res.status !== 201) throw new Error(`createCustomer failed: ${res.status} ${res.text}`);
  return res.data.data;
}

export async function createLocation(customerId, label = "SITE") {
  const res = await apiRequest(`/api/v1/customers/${customerId}/locations`, {
    method: "POST",
    actor: USERS.superuser,
    body: {
      locationName: `Synthetic Site ${label}`,
      locationCode: uniqueCode(label)
    }
  });
  if (res.status !== 201) throw new Error(`createLocation failed: ${res.status} ${res.text}`);
  return res.data.data;
}

export async function createCustomerWithLocation(label = "TCK") {
  const customer = await createCustomer(label);
  const location = await createLocation(customer.customerId, label);
  return { customer, location };
}

export function operationalPayload(customer, location, overrides = {}) {
  return {
    ticketKind: "OPERATIONAL",
    customerId: customer.customerId,
    workLocationId: location.workLocationId,
    vehicleId: "SYN-VEH-001",
    ticketType: "INSTALLATION",
    priority: "NORMAL",
    summary: "Synthetic operational ticket",
    verifierUserId: USERS.supervisor1.userId,
    ...overrides
  };
}

export function reportPayload(customer, overrides = {}) {
  return {
    ticketKind: "REPORT",
    customerId: customer.customerId,
    reportTitle: "Synthetic Daily Report",
    reportingCategory: "DAILY",
    reportingPeriod: { startDate: "2026-12-24", endDate: "2026-12-24" },
    summary: "Synthetic report ticket",
    verifierUserId: USERS.supervisor1.userId,
    ...overrides
  };
}

export async function createOperationalTicket(actor = USERS.tech1, overrides = {}, { customer, location } = {}) {
  const ctx = customer && location ? { customer, location } : await createCustomerWithLocation("OP");
  const res = await apiRequest("/api/v1/tickets", {
    method: "POST",
    actor,
    body: commandBody(operationalPayload(ctx.customer, ctx.location, overrides))
  });
  if (res.status !== 201) throw new Error(`createOperationalTicket failed: ${res.status} ${res.text}`);
  return { ...res.data, ticketId: res.data.entity.id, customer: ctx.customer, location: ctx.location };
}

export async function createReportTicket(actor = USERS.tech1, overrides = {}, { customer } = {}) {
  const cust = customer ?? (await createCustomer("RP"));
  const res = await apiRequest("/api/v1/tickets", {
    method: "POST",
    actor,
    body: commandBody(reportPayload(cust, overrides))
  });
  if (res.status !== 201) throw new Error(`createReportTicket failed: ${res.status} ${res.text}`);
  return { ...res.data, ticketId: res.data.entity.id, customer: cust };
}

export async function getTicket(ticketId, actor = USERS.superuser) {
  const res = await apiRequest(`/api/v1/tickets/${ticketId}`, { actor });
  if (res.status !== 200) throw new Error(`getTicket failed: ${res.status} ${res.text}`);
  return res.data.data;
}

export async function runCommand(ticketId, action, payload, actor, expectedVersion) {
  return apiRequest(`/api/v1/tickets/${ticketId}/${action}`, {
    method: "POST",
    actor,
    body: commandBody(payload, { expectedVersion })
  });
}

export async function claim(ticketId, actor = USERS.tech1) {
  const t = await getTicket(ticketId, actor);
  return runCommand(ticketId, "claim", {}, actor, t.version);
}

export async function start(ticketId, actor = USERS.tech1) {
  const t = await getTicket(ticketId, actor);
  return runCommand(ticketId, "start", {}, actor, t.version);
}

export async function submitPending(ticketId, actor, reasonCode = "RAINING") {
  const t = await getTicket(ticketId, actor);
  return runCommand(ticketId, "pending", { reasonCode }, actor, t.version);
}

export async function submitCompletion(ticketId, actor, payload = { evidenceRefs: ["photo-1"] }) {
  const t = await getTicket(ticketId, actor);
  return runCommand(ticketId, "completion", payload, actor, t.version);
}

export async function verify(ticketId, actor, decision, reasonCode) {
  const t = await getTicket(ticketId, actor);
  const payload = decision === "RETURN" ? { decision, reasonCode } : { decision };
  return runCommand(ticketId, "verification", payload, actor, t.version);
}

export async function advanceToSubmitted(actor = USERS.tech1, ticket = null) {
  const ticketId = ticket?.ticketId ?? (await createOperationalTicket(actor)).ticketId;
  const c = await claim(ticketId, actor);
  if (c.status !== 200) throw new Error(`claim failed: ${c.status} ${c.text}`);
  const s = await start(ticketId, actor);
  if (s.status !== 200) throw new Error(`start failed: ${s.status} ${s.text}`);
  const comp = await submitCompletion(ticketId, actor, { evidenceRefs: ["synthetic-evidence-1"] });
  if (comp.status !== 200) throw new Error(`completion failed: ${comp.status} ${comp.text}`);
  return ticketId;
}
