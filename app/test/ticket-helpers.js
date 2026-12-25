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
  { method = "GET", body, rawBody, actor = USERS.superuser, headers = null, runtimeEnv = DEV_ENV() } = {}
) {
  const requestBody =
    rawBody !== undefined
      ? rawBody
      : body !== undefined
        ? typeof body === "string"
          ? body
          : JSON.stringify(body)
        : undefined;
  const req = new Request(`http://localhost${path}`, {
    method,
    headers: headers ?? headersFor(actor),
    body: requestBody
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

let evidenceSerial = 0;

export function makeJpegBytes(width = 64, height = 64, seed = null) {
  evidenceSerial += 1;
  const comment = new TextEncoder().encode(`synthetic-${seed ?? evidenceSerial}-${Date.now()}-${evidenceSerial}`);
  const bytes = [
    0xff, 0xd8,
    0xff, 0xfe, (comment.length >> 8) & 0xff, comment.length & 0xff, ...comment,
    0xff, 0xc0, 0x00, 0x11, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00,
    0x01, 0x02, 0x03,
    0xff, 0xd9
  ];
  return new Uint8Array(bytes);
}

export function makePdfBytes(seed = null) {
  evidenceSerial += 1;
  const text = `%PDF-1.4\n1 0 obj\n<< /Seed (synthetic-${seed ?? evidenceSerial}-${Date.now()}-${evidenceSerial}) >>\nendobj\n%%EOF\n`;
  return new TextEncoder().encode(text);
}

export async function sha256HexBytes(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function uploadEvidence({
  ticketId,
  actor = USERS.tech1,
  headers = null,
  runtimeEnv = DEV_ENV(),
  workflowStage = "PREPARE",
  category = "PREPARATION_CONTEXT",
  mediaType = "image/jpeg",
  bytes = null,
  otherDescription = null,
  source = "CAMERA",
  fileName = null,
  capturedAt = Date.now(),
  clientAttachmentId = null
}) {
  const data = bytes ?? (mediaType === "application/pdf" ? makePdfBytes() : makeJpegBytes());
  const sha256 = await sha256HexBytes(data);
  const baseHeaders = headers ?? headersFor(actor);
  const intentRes = await apiRequest("/api/v1/attachments/upload-intents", {
    method: "POST",
    headers: baseHeaders,
    runtimeEnv,
    body: {
      clientAttachmentId: clientAttachmentId ?? `local-${crypto.randomUUID()}`,
      entityType: "TICKET",
      entityId: ticketId,
      workflowStage,
      category,
      ...(otherDescription ? { otherDescription } : {}),
      mediaType,
      byteSize: data.length,
      sha256,
      capturedAt,
      source,
      fileName: fileName ?? (mediaType === "application/pdf" ? "synthetic-evidence.pdf" : "synthetic-evidence.jpg")
    }
  });
  if (intentRes.status !== 201 && intentRes.status !== 200) {
    throw new Error(`upload intent failed: ${intentRes.status} ${intentRes.text}`);
  }
  const { attachmentId } = intentRes.data.data;
  const putRes = await apiRequest(`/api/v1/attachments/${attachmentId}/content`, {
    method: "PUT",
    headers: { ...baseHeaders, "Content-Type": mediaType },
    runtimeEnv,
    rawBody: data
  });
  if (putRes.status !== 200) throw new Error(`upload content failed: ${putRes.status} ${putRes.text}`);
  const confirmRes = await apiRequest(`/api/v1/attachments/${attachmentId}/confirm`, {
    method: "POST",
    headers: baseHeaders,
    runtimeEnv,
    body: {}
  });
  if (confirmRes.status !== 200) throw new Error(`confirm attachment failed: ${confirmRes.status} ${confirmRes.text}`);
  return { attachmentId, sha256, bytes: data, intent: intentRes.data.data, confirm: confirmRes.data.data };
}

/**
 * Completes all six canonical work stages for the active execution using synthetic evidence.
 * Used by legacy Task 02-04 regression flows that now must satisfy Task 05 evidence rules.
 */
export async function completeAllStages(ticketId, actor = USERS.tech1, { headers = null, runtimeEnv = DEV_ENV() } = {}) {
  const detailRes = await apiRequest(`/api/v1/tickets/${ticketId}`, { headers: headers ?? headersFor(actor), runtimeEnv });
  if (detailRes.status !== 200) throw new Error(`getTicket failed: ${detailRes.status} ${detailRes.text}`);
  const ticket = detailRes.data.data;
  if (ticket.status !== "IN_PROGRESS") throw new Error(`completeAllStages requires IN_PROGRESS, got ${ticket.status}`);
  const existing = ticket.currentExecutionStages?.map((s) => s.stageCode) ?? [];
  const { WORK_STAGE_DEFINITIONS } = await import("../src/lib/evidence-constants.js");
  for (const stage of WORK_STAGE_DEFINITIONS) {
    if (existing.includes(stage.code)) continue;
    let category = stage.categories[0];
    let mediaType = "image/jpeg";
    if (ticket.ticketKind === "REPORT" && stage.code === "HANDOVER") {
      category = "FINAL_DOCUMENT";
      mediaType = "application/pdf";
    }
    const uploaded = await uploadEvidence({
      ticketId,
      actor,
      headers,
      runtimeEnv,
      workflowStage: stage.code,
      category,
      mediaType,
      bytes: mediaType === "application/pdf" ? makePdfBytes(`${ticketId}-${stage.code}`) : makeJpegBytes(64, 64, `${ticketId}-${stage.code}`),
      fileName: mediaType === "application/pdf" ? "final-report.pdf" : `${stage.code.toLowerCase()}.jpg`
    });
    const freshRes = await apiRequest(`/api/v1/tickets/${ticketId}`, { headers: headers ?? headersFor(actor), runtimeEnv });
    const fresh = freshRes.data.data;
    const res = await apiRequest(`/api/v1/tickets/${ticketId}/work-stages`, {
      method: "POST",
      headers: headers ?? headersFor(actor),
      runtimeEnv,
      body: commandBody(
        {
          stageCode: stage.code,
          outcomeCode: stage.outcomeCode,
          checklist: Object.fromEntries(stage.checklist.map((item) => [item.key, true])),
          evidenceAttachmentIds: [uploaded.attachmentId]
        },
        { expectedVersion: fresh.version }
      )
    });
    if (res.status !== 200) throw new Error(`stage ${stage.code} failed: ${res.status} ${res.text}`);
  }
}

export async function submitCompletion(ticketId, actor, payload = { evidenceRefs: ["photo-1"] }) {
  let t = await getTicket(ticketId, actor);
  if (t.status === "IN_PROGRESS") {
    await completeAllStages(ticketId, actor);
    t = await getTicket(ticketId, actor);
  }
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
