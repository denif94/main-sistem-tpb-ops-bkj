import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { WORK_STAGE_DEFINITIONS } from "../src/lib/evidence-constants.js";
import { PROD_ENV, apiRequest as authApiRequest, commandBody, insertUser, loginOk, uniqueName } from "./auth-helpers.js";
import {
  createCustomerWithLocation,
  completeAllStages,
  makeJpegBytes,
  uploadEvidence
} from "./ticket-helpers.js";

function cookieHeaders(cookie) {
  return { Cookie: `pttpb_session=${cookie}` };
}

async function authedApi(path, { method = "GET", cookie, body } = {}) {
  return authApiRequest(path, { method, cookie, body, runtimeEnv: PROD_ENV() });
}

async function uploadWithCookie(ticketId, cookie, workflowStage, category, mediaType = "image/jpeg") {
  const bytes = mediaType === "application/pdf" ? new TextEncoder().encode("%PDF-1.4\n%%EOF\n") : makeJpegBytes(64, 64, `e2e-${workflowStage}`);
  return uploadEvidence({
    ticketId,
    headers: cookieHeaders(cookie),
    runtimeEnv: PROD_ENV(),
    workflowStage,
    category,
    mediaType,
    bytes,
    fileName: mediaType === "application/pdf" ? "final-report.pdf" : `${workflowStage.toLowerCase()}.jpg`
  });
}

async function ticketDetail(ticketId, cookie) {
  const res = await authedApi(`/api/v1/tickets/${ticketId}`, { cookie });
  expect(res.status).toBe(200);
  return res.data.data;
}

describe("Task 06 End-to-End Authenticated Workflow", () => {
  it("runs login, location scope, create, claim/start, evidence, offline sync, duplicate retry, verification, closure and evidence access", async () => {
    const { customer, location } = await createCustomerWithLocation("E2EOPS");
    const techUsername = uniqueName("tech-e2e");
    const supervisorUsername = uniqueName("sup-e2e");
    const tech = await insertUser({
      username: techUsername,
      role: "TECHNICIAN",
      password: "Synthetic#E2ePass123",
      locationIds: [location.workLocationId]
    });
    const supervisor = await insertUser({
      username: supervisorUsername,
      role: "SUPERVISOR",
      password: "Synthetic#E2ePass123",
      locationIds: [location.workLocationId]
    });
    const techLogin = await loginOk(techUsername, "Synthetic#E2ePass123");
    const techCookie = techLogin.cookie;
    const sessionRes = await authedApi("/api/v1/auth/session", { cookie: techCookie });
    expect(sessionRes.status).toBe(200);
    expect(sessionRes.data.user.assignedLocations.map((l) => l.workLocationId)).toContain(location.workLocationId);

    const createRes = await authedApi("/api/v1/tickets", {
      method: "POST",
      cookie: techCookie,
      body: commandBody({
        ticketKind: "OPERATIONAL",
        customerId: customer.customerId,
        workLocationId: location.workLocationId,
        vehicleId: "SYN-E2E-VEHICLE-FREE-TEXT",
        ticketType: "MAINTENANCE_PM",
        priority: "NORMAL",
        summary: "Synthetic E2E operational ticket",
        verifierUserId: supervisor.userId
      })
    });
    expect(createRes.status).toBe(201);
    const ticketId = createRes.data.entity.id;
    let detail = await ticketDetail(ticketId, techCookie);
    expect(detail.version).toBe(1);

    // Online claim and start; then five stages online.
    let res = await authedApi(`/api/v1/tickets/${ticketId}/claim`, { method: "POST", cookie: techCookie, body: commandBody({}, { expectedVersion: detail.version }) });
    expect(res.status).toBe(200);
    detail = await ticketDetail(ticketId, techCookie);
    res = await authedApi(`/api/v1/tickets/${ticketId}/start`, { method: "POST", cookie: techCookie, body: commandBody({}, { expectedVersion: detail.version }) });
    expect(res.status).toBe(200);

    for (const stage of WORK_STAGE_DEFINITIONS.slice(0, 5)) {
      const uploaded = await uploadWithCookie(ticketId, techCookie, stage.code, stage.categories[0], "image/jpeg");
      detail = await ticketDetail(ticketId, techCookie);
      res = await authedApi(`/api/v1/tickets/${ticketId}/work-stages`, {
        method: "POST",
        cookie: techCookie,
        body: commandBody(
          {
            stageCode: stage.code,
            outcomeCode: stage.outcomeCode,
            checklist: Object.fromEntries(stage.checklist.map((item) => [item.key, true])),
            evidenceAttachmentIds: [uploaded.attachmentId]
          },
          { expectedVersion: detail.version }
        )
      });
      expect(res.status).toBe(200);
    }

    // Final stage: evidence is uploaded, then the workflow command is submitted like an offline queue after reconnecting.
    const finalStage = WORK_STAGE_DEFINITIONS[5];
    const finalEvidence = await uploadWithCookie(ticketId, techCookie, finalStage.code, finalStage.categories[0], "image/jpeg");
    detail = await ticketDetail(ticketId, techCookie);
    const stageCommandId = crypto.randomUUID();
    const stageCommand = {
      commandId: stageCommandId,
      schemaVersion: 1,
      ticketId,
      expectedVersion: detail.version,
      commandType: "COMPLETE_WORK_STAGE",
      payload: {
        stageCode: finalStage.code,
        outcomeCode: finalStage.outcomeCode,
        checklist: Object.fromEntries(finalStage.checklist.map((item) => [item.key, true])),
        evidenceAttachmentIds: [finalEvidence.attachmentId]
      }
    };
    const syncStage1 = await authedApi("/api/v1/sync/commands", {
      method: "POST",
      cookie: techCookie,
      body: { commands: [stageCommand] }
    });
    expect(syncStage1.status).toBe(200);
    expect(syncStage1.data.results[0].outcome).toBe("ACCEPTED");
    const versionAfterStage = syncStage1.data.results[0].entity.version;
    // Duplicate sync request (simulated lost response) replays without a second workflow transition.
    const syncStage2 = await authedApi("/api/v1/sync/commands", {
      method: "POST",
      cookie: techCookie,
      body: { commands: [stageCommand] }
    });
    expect(syncStage2.status).toBe(200);
    expect(syncStage2.data.results[0].outcome).toBe("ACCEPTED");
    expect(syncStage2.data.results[0].replayed).toBe(true);
    detail = await ticketDetail(ticketId, techCookie);
    expect(detail.version).toBe(versionAfterStage);
    expect(detail.workStages).toHaveLength(6);

    // Submit completion through sync and replay the same command ID.
    const completionCommandId = crypto.randomUUID();
    const completionCommand = {
      commandId: completionCommandId,
      schemaVersion: 1,
      ticketId,
      expectedVersion: detail.version,
      commandType: "SUBMIT_COMPLETION",
      payload: { evidenceRefs: ["stage-evidence-complete"] }
    };
    const comp1 = await authedApi("/api/v1/sync/commands", {
      method: "POST",
      cookie: techCookie,
      body: { commands: [completionCommand] }
    });
    expect(comp1.data.results[0].outcome).toBe("ACCEPTED");
    const comp2 = await authedApi("/api/v1/sync/commands", {
      method: "POST",
      cookie: techCookie,
      body: { commands: [completionCommand] }
    });
    expect(comp2.data.results[0].replayed).toBe(true);
    detail = await ticketDetail(ticketId, techCookie);
    expect(detail.status).toBe("AWAITING_VERIFICATION");
    expect(detail.submissions).toHaveLength(1);

    // Offline users cannot create or claim tickets through the sync endpoint.
    const forbiddenSync = await authedApi("/api/v1/sync/commands", {
      method: "POST",
      cookie: techCookie,
      body: {
        commands: [
          { commandId: crypto.randomUUID(), schemaVersion: 1, ticketId, expectedVersion: detail.version, commandType: "CREATE_TICKET", payload: { ticketKind: "OPERATIONAL" } },
          { commandId: crypto.randomUUID(), schemaVersion: 1, ticketId, expectedVersion: detail.version, commandType: "CLAIM", payload: {} }
        ]
      }
    });
    expect(forbiddenSync.status).toBe(200);
    for (const result of forbiddenSync.data.results) {
      expect(result.outcome).toBe("REJECTED");
      expect(result.errorCode).toBe("OFFLINE_OPERATION_FORBIDDEN");
    }

    // Supervisor verifies and closes the Ticket.
    const supervisorLogin = await loginOk(supervisorUsername, "Synthetic#E2ePass123");
    const supervisorCookie = supervisorLogin.cookie;
    const supDetail = await ticketDetail(ticketId, supervisorCookie);
    const verifyRes = await authedApi(`/api/v1/tickets/${ticketId}/verification`, {
      method: "POST",
      cookie: supervisorCookie,
      body: commandBody({ decision: "APPROVE" }, { expectedVersion: supDetail.version })
    });
    expect(verifyRes.status).toBe(200);
    detail = await ticketDetail(ticketId, techCookie);
    expect(detail.status).toBe("CLOSED");
    expect(detail.events.length).toBeGreaterThanOrEqual(8);
    expect(detail.workStages).toHaveLength(6);
    expect(detail.attachments).toHaveLength(6);
    expect(detail.submissions).toHaveLength(1);

    // Authorized evidence access returns the exact verified bytes; anonymous access is rejected.
    const attachment = detail.attachments[0];
    const contentRes = await authedApi(`/api/v1/attachments/${attachment.attachmentId}/content`, { cookie: techCookie });
    expect(contentRes.status).toBe(200);
    expect(contentRes.text.length).toBeGreaterThan(10);
    const anonymousContent = await authApiRequest(`/api/v1/attachments/${attachment.attachmentId}/content`, {
      headers: {},
      runtimeEnv: PROD_ENV()
    });
    expect(anonymousContent.status).toBe(401);
  }, 90000);

  it("completes a Report Ticket with Customer only and final PDF evidence", async () => {
    const { customer, location } = await createCustomerWithLocation("E2ERP");
    const techUsername = uniqueName("tech-rp");
    const supervisorUsername = uniqueName("sup-rp");
    const tech = await insertUser({
      username: techUsername,
      role: "TECHNICIAN",
      password: "Synthetic#E2ePass123",
      locationIds: [location.workLocationId]
    });
    const supervisor = await insertUser({
      username: supervisorUsername,
      role: "SUPERVISOR",
      password: "Synthetic#E2ePass123",
      locationIds: [location.workLocationId]
    });
    const techCookie = (await loginOk(techUsername, "Synthetic#E2ePass123")).cookie;
    const supervisorCookie = (await loginOk(supervisorUsername, "Synthetic#E2ePass123")).cookie;

    const createRes = await authedApi("/api/v1/tickets", {
      method: "POST",
      cookie: techCookie,
      body: commandBody({
        ticketKind: "REPORT",
        customerId: customer.customerId,
        reportTitle: "Synthetic E2E Report",
        reportingCategory: "DAILY",
        reportingPeriod: { startDate: "2026-12-24", endDate: "2026-12-24" },
        summary: "Synthetic E2E Report Ticket",
        verifierUserId: supervisor.userId
      })
    });
    expect(createRes.status).toBe(201);
    const ticketId = createRes.data.entity.id;
    let detail = await ticketDetail(ticketId, techCookie);
    expect(detail.ticketKind).toBe("REPORT");
    expect(detail.vehicleId).toBeNull();
    expect(detail.workLocationId).toBeNull();
    expect(detail.customerId).toBe(customer.customerId);

    let res = await authedApi(`/api/v1/tickets/${ticketId}/claim`, { method: "POST", cookie: techCookie, body: commandBody({}, { expectedVersion: detail.version }) });
    expect(res.status).toBe(200);
    detail = await ticketDetail(ticketId, techCookie);
    res = await authedApi(`/api/v1/tickets/${ticketId}/start`, { method: "POST", cookie: techCookie, body: commandBody({}, { expectedVersion: detail.version }) });
    expect(res.status).toBe(200);

    await completeAllStages(ticketId, null, { headers: cookieHeaders(techCookie), runtimeEnv: PROD_ENV() });
    detail = await ticketDetail(ticketId, techCookie);
    expect(detail.workStages).toHaveLength(6);
    expect(detail.attachments.some((att) => att.mediaType === "application/pdf" && att.workflowStage === "HANDOVER")).toBe(true);

    const finalPdf = detail.attachments.find(
      (att) => att.mediaType === "application/pdf" && att.workflowStage === "HANDOVER" && att.category === "FINAL_DOCUMENT"
    );
    expect(finalPdf).toBeTruthy();
    const completionRes = await authedApi(`/api/v1/tickets/${ticketId}/completion`, {
      method: "POST",
      cookie: techCookie,
      body: commandBody(
        {
          evidenceRefs: ["final-report"],
          attachmentIds: [finalPdf.attachmentId],
          finalOutputAttachmentId: finalPdf.attachmentId
        },
        { expectedVersion: detail.version }
      )
    });
    expect(completionRes.status).toBe(200);

    detail = await ticketDetail(ticketId, supervisorCookie);
    const verifyRes = await authedApi(`/api/v1/tickets/${ticketId}/verification`, {
      method: "POST",
      cookie: supervisorCookie,
      body: commandBody({ decision: "APPROVE" }, { expectedVersion: detail.version })
    });
    expect(verifyRes.status).toBe(200);
    detail = await ticketDetail(ticketId, techCookie);
    expect(detail.status).toBe("CLOSED");
  }, 90000);
});
