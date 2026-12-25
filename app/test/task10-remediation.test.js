import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  PROD_ENV,
  apiRequest,
  commandBody,
  createCustomerAs,
  createLocationAs,
  createTicketAs,
  insertUser,
  loginOk,
  uniqueName
} from "./auth-helpers.js";
import { uploadEvidence, makeJpegBytes, completeAllStages } from "./ticket-helpers.js";

async function sessionUser({ role, password, locationIds = [], username = uniqueName(role.toLowerCase()) }) {
  const user = await insertUser({ username, role, password, locationIds });
  const login = await loginOk(username, password);
  return { ...user, cookie: login.cookie, username };
}

async function setupOrg() {
  const password = "Synthetic!Passw0rd-2026";
  const superuser = await sessionUser({ role: "SUPERUSER", password });
  const customer = await createCustomerAs(superuser.cookie, "T10");
  const location = await createLocationAs(superuser.cookie, customer.customerId, "T10");
  return { password, superuser, customer, location };
}

async function ticketAction(cookie, ticketId, action, payload = {}) {
  const detail = await apiRequest(`/api/v1/tickets/${ticketId}`, { cookie });
  if (detail.status !== 200) throw new Error(`detail failed: ${detail.status} ${detail.text}`);
  return apiRequest(`/api/v1/tickets/${ticketId}/${action}`, {
    method: "POST",
    cookie,
    body: commandBody(payload, { expectedVersion: detail.data.data.version })
  });
}

describe("Task 10 WP-6 headers, CSRF origin and bounded rate limits", () => {
  it("adds CSP, HSTS and Permissions-Policy headers", async () => {
    const res = await apiRequest("/api/v1/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(res.headers.get("Strict-Transport-Security")).toContain("max-age=31536000");
    expect(res.headers.get("Permissions-Policy")).toContain("camera=(self)");
  });

  it("rejects cross-origin state-changing requests", async () => {
    const res = await apiRequest("/api/v1/auth/login", {
      method: "POST",
      runtimeEnv: { ...env, ENVIRONMENT: "production", ALLOW_DEV_AUTH_ADAPTER: "false" },
      headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
      body: { username: "nobody", password: "wrong-password" }
    });
    expect(res.status).toBe(403);
    expect(res.data.error.code).toBe("CSRF_ORIGIN_REJECTED");
  });
});

describe("Task 10 WP-4 M-05 Batch PIC validation", () => {
  it("accepts active in-scope PIC and rejects nonexistent, inactive, ineligible and out-of-scope PIC", async () => {
    const { password, superuser, customer, location } = await setupOrg();
    const tech = await sessionUser({ role: "TECHNICIAN", password, locationIds: [location.workLocationId] });
    const outOfScope = await sessionUser({ role: "TECHNICIAN", password });
    const inactive = await insertUser({
      username: uniqueName("inactive"),
      role: "TECHNICIAN",
      status: "INACTIVE",
      locationIds: [location.workLocationId]
    });
    const manager = await sessionUser({ role: "MANAGER", password, locationIds: [location.workLocationId] });

    const create = (picUserId) =>
      apiRequest("/api/v1/mobilization-batches", {
        method: "POST",
        cookie: superuser.cookie,
        body: commandBody({ customerId: customer.customerId, workLocationId: location.workLocationId, picUserId })
      });

    for (const bad of ["usr-missing", inactive.userId, manager.userId, outOfScope.userId]) {
      const res = await create(bad);
      expect(res.status).toBe(400);
      expect(res.data.errorCode).toBe("PIC_INVALID");
    }
    const ok = await create(tech.userId);
    expect(ok.status).toBe(201);
    expect(ok.data.entity.picUserId).toBe(tech.userId);
  });
});

describe("Task 10 WP-4 M-03 dispatch, force release and verifier reassignment", () => {
  it("enforces role, target scope, concurrency, protection of active execution and independent verifier", async () => {
    const { password, superuser, customer, location } = await setupOrg();
    const tech = await sessionUser({ role: "TECHNICIAN", password, locationIds: [location.workLocationId] });
    const otherTech = await sessionUser({ role: "TECHNICIAN", password });
    const supervisor1 = await sessionUser({ role: "SUPERVISOR", password, locationIds: [location.workLocationId] });
    const supervisor2 = await sessionUser({ role: "SUPERVISOR", password, locationIds: [location.workLocationId] });

    const ticket = await createTicketAs(superuser.cookie, {
      customerId: customer.customerId,
      workLocationId: location.workLocationId,
      verifierUserId: supervisor1.userId
    });

    const forbidden = await ticketAction(tech.cookie, ticket.ticketId, "dispatch", { technicianUserId: tech.userId });
    expect(forbidden.status).toBe(403);

    const outOfScope = await ticketAction(supervisor1.cookie, ticket.ticketId, "dispatch", { technicianUserId: otherTech.userId });
    expect(outOfScope.status).toBe(400);

    const dispatched = await ticketAction(supervisor1.cookie, ticket.ticketId, "dispatch", { technicianUserId: tech.userId });
    expect(dispatched.status).toBe(200);
    const again = await ticketAction(supervisor1.cookie, ticket.ticketId, "dispatch", { technicianUserId: tech.userId });
    expect(again.status).toBe(409);
    expect(again.data.errorCode).toBe("ALREADY_CLAIMED");

    const forceNonSuper = await ticketAction(supervisor1.cookie, ticket.ticketId, "force-release", { reason: "no" });
    expect(forceNonSuper.status).toBe(403);
    const forceMissingReason = await ticketAction(superuser.cookie, ticket.ticketId, "force-release", {});
    expect(forceMissingReason.status).toBe(400);
    expect(forceMissingReason.data.errorCode).toBe("REASON_REQUIRED");
    const forced = await ticketAction(superuser.cookie, ticket.ticketId, "force-release", { reason: "Synthetic dispatch correction" });
    expect(forced.status).toBe(200);

    expect((await ticketAction(tech.cookie, ticket.ticketId, "claim", {})).status).toBe(200);
    expect((await ticketAction(tech.cookie, ticket.ticketId, "start", {})).status).toBe(200);
    const protectedRelease = await ticketAction(superuser.cookie, ticket.ticketId, "force-release", { reason: "Protect unsynced evidence" });
    expect(protectedRelease.status).toBe(409);
    expect(protectedRelease.data.errorCode).toBe("FORCE_RELEASE_PROTECTED");

    const reassignForbidden = await ticketAction(supervisor1.cookie, ticket.ticketId, "reassign-verifier", {
      verifierUserId: supervisor2.userId,
      reason: "Not allowed"
    });
    expect(reassignForbidden.status).toBe(403);
    const reassignSelf = await ticketAction(superuser.cookie, ticket.ticketId, "reassign-verifier", {
      verifierUserId: superuser.userId,
      reason: "Ineligible"
    });
    expect(reassignSelf.status).toBe(400);
    expect(reassignSelf.data.errorCode).toBe("VERIFIER_FORBIDDEN");
    const reassigned = await ticketAction(superuser.cookie, ticket.ticketId, "reassign-verifier", {
      verifierUserId: supervisor2.userId,
      reason: "Synthetic supervisor unavailable"
    });
    expect(reassigned.status).toBe(200);
    const detail = await apiRequest(`/api/v1/tickets/${ticket.ticketId}`, { cookie: superuser.cookie });
    expect(detail.data.data.verifierUserId).toBe(supervisor2.userId);
  });
});

describe("Task 10 WP-5 M-09 execution-scoped evidence", () => {
  it("rejects evidence uploaded in a previous execution for completion and keeps execution scope strict", async () => {
    const { password, superuser, customer, location } = await setupOrg();
    const tech = await sessionUser({ role: "TECHNICIAN", password, locationIds: [location.workLocationId] });
    const supervisor = await sessionUser({ role: "SUPERVISOR", password, locationIds: [location.workLocationId] });
    const ticket = await createTicketAs(superuser.cookie, {
      customerId: customer.customerId,
      workLocationId: location.workLocationId,
      verifierUserId: supervisor.userId
    });

    expect((await ticketAction(tech.cookie, ticket.ticketId, "claim", {})).status).toBe(200);
    expect((await ticketAction(tech.cookie, ticket.ticketId, "start", {})).status).toBe(200);
    const cookieHeaders = { "Content-Type": "application/json", Cookie: `pttpb_session=${tech.cookie}` };
    const oldEvidence = await uploadEvidence({
      ticketId: ticket.ticketId,
      headers: cookieHeaders,
      runtimeEnv: PROD_ENV(),
      workflowStage: "PREPARE",
      category: "PREPARATION_CONTEXT",
      bytes: makeJpegBytes(64, 64, "exec1")
    });
    expect((await ticketAction(tech.cookie, ticket.ticketId, "pending", { reasonCode: "RAINING" })).status).toBe(200);
    expect((await ticketAction(tech.cookie, ticket.ticketId, "claim", {})).status).toBe(200);
    expect((await ticketAction(tech.cookie, ticket.ticketId, "start", {})).status).toBe(200);

    const detail = await apiRequest(`/api/v1/tickets/${ticket.ticketId}`, { cookie: superuser.cookie });
    const stageRes = await apiRequest(`/api/v1/tickets/${ticket.ticketId}/work-stages`, {
      method: "POST",
      cookie: tech.cookie,
      body: commandBody(
        {
          stageCode: "PREPARE",
          outcomeCode: "PREPARED",
          checklist: { scopeConfirmed: true, toolsOrSourceReady: true, readinessChecked: true },
          evidenceAttachmentIds: [oldEvidence.attachmentId]
        },
        { expectedVersion: detail.data.data.version }
      )
    });
    expect(stageRes.status).toBe(400);
    expect(stageRes.data.errorCode).toBe("EVIDENCE_INCOMPLETE");
    expect(stageRes.data.message).toContain("different execution");
  });
});
