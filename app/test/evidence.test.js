import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  USERS,
  apiRequest,
  claim,
  commandBody,
  createCustomerWithLocation,
  createLocation,
  createOperationalTicket,
  createReportTicket,
  getTicket,
  headersFor,
  makeJpegBytes,
  makePdfBytes,
  runCommand,
  sha256HexBytes,
  start,
  uploadEvidence
} from "./ticket-helpers.js";
import {
  PROD_ENV,
  apiRequest as authApiRequest,
  insertUser,
  loginOk,
  uniqueName
} from "./auth-helpers.js";
import worker from "../src/index.js";

function ec(res) {
  return res.data?.errorCode ?? res.data?.error?.code;
}

async function sessionRawPut(path, cookie, bytes, contentType) {
  const req = new Request(`http://localhost${path}`, {
    method: "PUT",
    headers: { Cookie: `pttpb_session=${cookie}`, "Content-Type": contentType },
    body: bytes
  });
  const res = await worker.fetch(req, PROD_ENV());
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status: res.status, data, text };
}

async function startedTicket(actor = USERS.tech1, label = "EVD") {
  const { customer, location } = await createCustomerWithLocation(label);
  const created = await createOperationalTicket(actor, {}, { customer, location });
  await claim(created.ticketId, actor);
  await start(created.ticketId, actor);
  return { ticketId: created.ticketId, customer, location };
}

function intentBody(ticketId, overrides = {}) {
  return {
    clientAttachmentId: `local-${crypto.randomUUID()}`,
    entityType: "TICKET",
    entityId: ticketId,
    workflowStage: "PREPARE",
    category: "PREPARATION_CONTEXT",
    mediaType: "image/jpeg",
    byteSize: 100,
    sha256: "a".repeat(64),
    capturedAt: Date.now(),
    source: "CAMERA",
    fileName: "synthetic.jpg",
    ...overrides
  };
}

async function createIntent(ticketId, actor, { bytes = null, mediaType = "image/jpeg", ...overrides } = {}) {
  const data = bytes ?? (mediaType === "application/pdf" ? makePdfBytes() : makeJpegBytes());
  const sha256 = await sha256HexBytes(data);
  const res = await apiRequest("/api/v1/attachments/upload-intents", {
    method: "POST",
    actor,
    body: intentBody(ticketId, {
      clientAttachmentId: `local-${crypto.randomUUID()}`,
      mediaType,
      byteSize: data.length,
      sha256,
      category: mediaType === "application/pdf" ? "SOURCE_RECORD" : "PREPARATION_CONTEXT",
      ...overrides
    })
  });
  return { res, bytes: data, sha256 };
}

async function completeStage(ticketId, actor, stage, { uploads = null, identityChanges = null, note = null } = {}) {
  const t = await getTicket(ticketId, actor);
  const files = uploads ?? [
    await uploadEvidence({
      ticketId,
      actor,
      workflowStage: stage.code,
      category: stage.categories[0],
      bytes: makeJpegBytes(64, 64, `${ticketId}-${stage.code}`),
      fileName: `${stage.code.toLowerCase()}.jpg`
    })
  ];
  const payload = {
    stageCode: stage.code,
    outcomeCode: stage.outcomeCode,
    checklist: Object.fromEntries(stage.checklist.map((item) => [item.key, true])),
    evidenceAttachmentIds: files.map((f) => f.attachmentId)
  };
  if (identityChanges) payload.identityChanges = identityChanges(files);
  if (note) payload.note = note;
  return runCommand(ticketId, "work-stages", payload, actor, t.version);
}

describe("Task 05 Evidence Upload, Validation & Security", () => {
  it("uploads, verifies and serves private evidence with idempotent intents and no hard delete", async () => {
    const { ticketId } = await startedTicket(USERS.tech1, "EVDUP");
    const bytes = makeJpegBytes(120, 80, "private-photo");
    const uploaded = await uploadEvidence({
      ticketId,
      actor: USERS.tech1,
      workflowStage: "PREPARE",
      category: "PREPARATION_CONTEXT",
      bytes,
      clientAttachmentId: "local-idem-1"
    });
    expect(uploaded.confirm.uploadState).toBe("VERIFIED");
    expect(uploaded.confirm.width).toBe(120);
    expect(uploaded.confirm.height).toBe(80);
    expect(uploaded.confirm.contentUrl).toBe(`/api/v1/attachments/${uploaded.attachmentId}/content`);

    const meta = await apiRequest(`/api/v1/attachments/${uploaded.attachmentId}`, { actor: USERS.tech1 });
    expect(meta.status).toBe(200);
    expect(meta.data.data.uploadState).toBe("VERIFIED");
    expect(meta.data.data.contentUrl).not.toMatch(/^https?:\/\//);

    const content = await apiRequest(`/api/v1/attachments/${uploaded.attachmentId}/content`, {
      actor: USERS.tech1
    });
    expect(content.status).toBe(200);
    expect(content.headers.get("Content-Type")).toBe("image/jpeg");
    expect(content.headers.get("Cache-Control")).toBe("private, no-store");
    expect(content.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(content.headers.get("X-Frame-Options")).toBe("DENY");
    expect(content.text).toContain("synthetic-private-photo");

    // Same clientAttachmentId + metadata is an idempotent replay, not a new attachment row.
    const replay = await apiRequest("/api/v1/attachments/upload-intents", {
      method: "POST",
      actor: USERS.tech1,
      body: intentBody(ticketId, {
        clientAttachmentId: "local-idem-1",
        mediaType: "image/jpeg",
        byteSize: bytes.length,
        sha256: uploaded.sha256,
        category: "PREPARATION_CONTEXT"
      })
    });
    expect(replay.status).toBe(200);
    expect(replay.data.idempotentReplay).toBe(true);
    expect(replay.data.data.attachmentId).toBe(uploaded.attachmentId);
    expect(replay.data.uploadToken).toBeNull();

    // Same metadata key with different bytes conflicts.
    const reused = await apiRequest("/api/v1/attachments/upload-intents", {
      method: "POST",
      actor: USERS.tech1,
      body: intentBody(ticketId, {
        clientAttachmentId: "local-idem-1",
        mediaType: "image/jpeg",
        byteSize: bytes.length,
        sha256: "b".repeat(64),
        category: "PREPARATION_CONTEXT"
      })
    });
    expect(reused.status).toBe(409);
    expect(ec(reused)).toBe("IDEMPOTENCY_KEY_REUSED");

    // Duplicate content under a new local ID is rejected for the same Ticket.
    const dup = await apiRequest("/api/v1/attachments/upload-intents", {
      method: "POST",
      actor: USERS.tech1,
      body: intentBody(ticketId, {
        mediaType: "image/jpeg",
        byteSize: bytes.length,
        sha256: uploaded.sha256,
        category: "PREPARATION_CONTEXT"
      })
    });
    expect(dup.status).toBe(409);
    expect(ec(dup)).toBe("DUPLICATE_EVIDENCE");

    const deleted = await apiRequest(`/api/v1/attachments/${uploaded.attachmentId}`, {
      method: "DELETE",
      actor: USERS.tech1
    });
    expect(deleted.status).toBe(405);
    expect(ec(deleted)).toBe("ATTACHMENT_HARD_DELETE_FORBIDDEN");

    const row = await env.DB.prepare(`SELECT upload_state, object_key FROM attachments WHERE attachment_id = ?`)
      .bind(uploaded.attachmentId)
      .first();
    expect(row.upload_state).toBe("VERIFIED");
    expect(row.object_key).toBe(`evidence/${ticketId}/prepare/${uploaded.attachmentId}`);
  });

  it("rejects unsupported, oversized, invalid and tampered evidence on the server", async () => {
    const { ticketId } = await startedTicket(USERS.tech1, "EVDREJ");

    const pngIntent = await createIntent(ticketId, USERS.tech1, {
      mediaType: "image/png",
      fileName: "fake.jpg"
    });
    expect(pngIntent.res.status).toBe(400);
    expect(ec(pngIntent.res)).toBe("VALIDATION_ERROR");

    const tooBigPhoto = await apiRequest("/api/v1/attachments/upload-intents", {
      method: "POST",
      actor: USERS.tech1,
      body: intentBody(ticketId, { byteSize: 1024 * 1024 + 1, sha256: "c".repeat(64) })
    });
    expect(tooBigPhoto.status).toBe(400);
    expect(ec(tooBigPhoto)).toBe("VALIDATION_ERROR");

    const tooBigPdf = await apiRequest("/api/v1/attachments/upload-intents", {
      method: "POST",
      actor: USERS.tech1,
      body: intentBody(ticketId, {
        mediaType: "application/pdf",
        category: "WORK_DOCUMENT",
        byteSize: 5 * 1024 * 1024 + 1,
        sha256: "c".repeat(64)
      })
    });
    expect(tooBigPdf.status).toBe(400);
    expect(ec(tooBigPdf)).toBe("VALIDATION_ERROR");

    const pdfOperational = await createIntent(ticketId, USERS.tech1, {
      mediaType: "application/pdf",
      category: "WORK_DOCUMENT"
    });
    expect(pdfOperational.res.status).toBe(400);
    expect(ec(pdfOperational.res)).toBe("ATTACHMENT_POLICY_REJECTED");

    // Declared SHA-256 differs from uploaded bytes -> integrity failure.
    const tampered = await createIntent(ticketId, USERS.tech1, {
      bytes: makeJpegBytes(64, 64, "declared"),
      sha256: "d".repeat(64),
      byteSize: makeJpegBytes(64, 64, "declared").length
    });
    expect(tampered.res.status).toBe(201);
    const tamperedUpload = await apiRequest(
      `/api/v1/attachments/${tampered.res.data.data.attachmentId}/content`,
      {
        method: "PUT",
        actor: USERS.tech1,
        headers: { ...headersFor(USERS.tech1), "Content-Type": "image/jpeg" },
        rawBody: makeJpegBytes(64, 64, "different-bytes")
      }
    );
    expect(tamperedUpload.status).toBe(409);
    expect(ec(tamperedUpload)).toBe("ATTACHMENT_INTEGRITY_FAILED");

    // Hash is valid but bytes are not a JPEG -> rejected by content inspection.
    const corrupt = await createIntent(ticketId, USERS.tech1, {
      bytes: new TextEncoder().encode("this is not a jpeg file at all")
    });
    const corruptUpload = await apiRequest(`/api/v1/attachments/${corrupt.res.data.data.attachmentId}/content`, {
      method: "PUT",
      actor: USERS.tech1,
      headers: { ...headersFor(USERS.tech1), "Content-Type": "image/jpeg" },
      rawBody: corrupt.bytes
    });
    expect(corruptUpload.status).toBe(400);
    expect(ec(corruptUpload)).toBe("ATTACHMENT_POLICY_REJECTED");

    const tooWide = await createIntent(ticketId, USERS.tech1, {
      bytes: makeJpegBytes(961, 100, "wide")
    });
    const wideUpload = await apiRequest(`/api/v1/attachments/${tooWide.res.data.data.attachmentId}/content`, {
      method: "PUT",
      actor: USERS.tech1,
      headers: { ...headersFor(USERS.tech1), "Content-Type": "image/jpeg" },
      rawBody: tooWide.bytes
    });
    expect(wideUpload.status).toBe(400);
    expect(ec(wideUpload)).toBe("ATTACHMENT_POLICY_REJECTED");

    const truncatedBytes = makeJpegBytes(64, 64, "trunc").slice(0, 12);
    const truncated = await createIntent(ticketId, USERS.tech1, { bytes: truncatedBytes });
    const truncatedUpload = await apiRequest(
      `/api/v1/attachments/${truncated.res.data.data.attachmentId}/content`,
      {
        method: "PUT",
        actor: USERS.tech1,
        headers: { ...headersFor(USERS.tech1), "Content-Type": "image/jpeg" },
        rawBody: truncatedBytes
      }
    );
    expect(truncatedUpload.status).toBe(400);
    expect(ec(truncatedUpload)).toBe("ATTACHMENT_POLICY_REJECTED");
  });

  it("authorizes uploads by active execution owner and blocks out-of-scope reads with a real session", async () => {
    const { customer, location } = await createCustomerWithLocation("EVDSCOPE");
    const location2 = await createLocation(customer.customerId, "SITE2");
    const userA = await insertUser({
      username: uniqueName("evd-tech-a"),
      role: "TECHNICIAN",
      password: "SyntheticPass!2026",
      displayName: "Synthetic Evidence Tech A",
      locationIds: [location.workLocationId]
    });
    const userB = await insertUser({
      username: uniqueName("evd-tech-b"),
      role: "TECHNICIAN",
      password: "SyntheticPass!2026",
      displayName: "Synthetic Evidence Tech B",
      locationIds: [location2.workLocationId]
    });
    const sessionA = await loginOk(userA.username, "SyntheticPass!2026");
    const sessionB = await loginOk(userB.username, "SyntheticPass!2026");

    const created = await createOperationalTicket(USERS.tech1, {}, { customer, location });
    const cookieA = sessionA.cookie;
    const cookieB = sessionB.cookie;
    const t0 = await getTicket(created.ticketId, USERS.superuser);
    const claimRes = await authApiRequest(`/api/v1/tickets/${created.ticketId}/claim`, {
      method: "POST",
      cookie: cookieA,
      body: commandBody({}, { expectedVersion: t0.version })
    });
    expect(claimRes.status).toBe(200);
    const startRes = await authApiRequest(`/api/v1/tickets/${created.ticketId}/start`, {
      method: "POST",
      cookie: cookieA,
      body: commandBody({}, { expectedVersion: claimRes.data.entity.version })
    });
    expect(startRes.status).toBe(200);

    const bytes = makeJpegBytes(64, 64, "session-scope");
    const sha = await sha256HexBytes(bytes);
    const intentRes = await authApiRequest("/api/v1/attachments/upload-intents", {
      method: "POST",
      cookie: cookieA,
      body: intentBody(created.ticketId, {
        mediaType: "image/jpeg",
        byteSize: bytes.length,
        sha256: sha
      })
    });
    expect(intentRes.status).toBe(201);
    const attachmentId = intentRes.data.data.attachmentId;
    const putRes = await sessionRawPut(`/api/v1/attachments/${attachmentId}/content`, cookieA, bytes, "image/jpeg");
    expect(putRes.status).toBe(200);
    const confirmRes = await authApiRequest(`/api/v1/attachments/${attachmentId}/confirm`, {
      method: "POST",
      cookie: cookieA,
      body: {}
    });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.data.data.uploadState).toBe("VERIFIED");

    // Out-of-scope authenticated user cannot read metadata or bytes.
    const metaB = await authApiRequest(`/api/v1/attachments/${attachmentId}`, { cookie: cookieB });
    expect(metaB.status).toBe(404);
    const contentB = await authApiRequest(`/api/v1/attachments/${attachmentId}/content`, { cookie: cookieB });
    expect(contentB.status).toBe(404);
    // Unauthenticated read is rejected (production auth mode, no session cookie).
    const anonReq = new Request(`http://localhost/api/v1/attachments/${attachmentId}/content`, { method: "GET" });
    const anonRes = await worker.fetch(anonReq, PROD_ENV());
    expect(anonRes.status).toBe(401);

    // Another technician cannot start an upload intent for this claimed Ticket.
    const otherTech = await apiRequest("/api/v1/attachments/upload-intents", {
      method: "POST",
      actor: USERS.tech2,
      body: intentBody(created.ticketId, { sha256: "e".repeat(64) })
    });
    expect(otherTech.status).toBe(403);
    expect(ec(otherTech)).toBe("CLAIM_NOT_OWNED");

    // Non-field role cannot upload evidence.
    const supervisor = await apiRequest("/api/v1/attachments/upload-intents", {
      method: "POST",
      actor: USERS.supervisor1,
      body: intentBody(created.ticketId, { sha256: "f".repeat(64) })
    });
    expect(supervisor.status).toBe(403);
    // Supervisor is a field execution role in Task 02/04, but cannot upload to a Ticket owned by another user.
    expect(ec(supervisor)).toBe("CLAIM_NOT_OWNED");
    const manager = await apiRequest("/api/v1/attachments/upload-intents", {
      method: "POST",
      actor: USERS.manager,
      body: intentBody(created.ticketId, { sha256: "1".repeat(64) })
    });
    expect(manager.status).toBe(403);
    expect(ec(manager)).toBe("FORBIDDEN");
  });

  it("supports scoped upload token flow and rejects missing or conflicting uploads", async () => {
    const { ticketId } = await startedTicket(USERS.tech1, "EVDTOK");
    const bytes = makeJpegBytes(64, 64, "token-flow");
    const sha = await sha256HexBytes(bytes);
    const intent = await apiRequest("/api/v1/attachments/upload-intents", {
      method: "POST",
      actor: USERS.tech1,
      body: intentBody(ticketId, { byteSize: bytes.length, sha256: sha })
    });
    expect(intent.status).toBe(201);
    const { attachmentId } = intent.data.data;
    const token = intent.data.uploadToken;

    const confirmTooEarly = await apiRequest(`/api/v1/attachments/${attachmentId}/confirm`, {
      method: "POST",
      headers: { "X-Upload-Token": token },
      body: {}
    });
    expect(confirmTooEarly.status).toBe(409);
    expect(ec(confirmTooEarly)).toBe("ATTACHMENT_NOT_READY");

    const badToken = await apiRequest(`/api/v1/attachments/${attachmentId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg", "X-Upload-Token": "wrong-token" },
      rawBody: bytes
    });
    expect(badToken.status).toBe(401);

    const put = await apiRequest(`/api/v1/attachments/${attachmentId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg", "X-Upload-Token": token },
      rawBody: bytes
    });
    expect(put.status).toBe(200);
    expect(put.data.data.uploadState).toBe("UPLOADED");

    const confirmed = await apiRequest(`/api/v1/attachments/${attachmentId}/confirm`, {
      method: "POST",
      headers: { "X-Upload-Token": token },
      body: {}
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.data.data.uploadState).toBe("VERIFIED");

    // Replacing a verified attachment with different content is rejected.
    const conflictPut = await apiRequest(`/api/v1/attachments/${attachmentId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "image/jpeg", "X-Upload-Token": token },
      rawBody: makeJpegBytes(32, 32, "conflict")
    });
    expect(conflictPut.status).toBe(409);
    expect(conflictPut.data.error.code).toBe("OBJECT_KEY_CONFLICT");
  });

  it("enforces per-ticket limits of 20 photos and 5 PDFs", async () => {
    const { ticketId } = await startedTicket(USERS.tech1, "EVDLIM");
    for (let i = 0; i < 20; i++) {
      const intent = await createIntent(ticketId, USERS.tech1, {
        bytes: makeJpegBytes(16, 16, `limit-photo-${i}`)
      });
      expect(intent.res.status).toBe(201);
    }
    const overPhoto = await createIntent(ticketId, USERS.tech1, {
      bytes: makeJpegBytes(16, 16, "limit-photo-21")
    });
    expect(overPhoto.res.status).toBe(409);
    expect(ec(overPhoto.res)).toBe("ATTACHMENT_POLICY_REJECTED");

    const report = await createReportTicket(USERS.tech1, {}, { customer: (await createCustomerWithLocation("EVDLIMR")).customer });
    await claim(report.ticketId, USERS.tech1);
    await start(report.ticketId, USERS.tech1);
    for (let i = 0; i < 5; i++) {
      const intent = await createIntent(report.ticketId, USERS.tech1, {
        mediaType: "application/pdf",
        category: "SOURCE_RECORD",
        bytes: makePdfBytes(`limit-pdf-${i}`)
      });
      expect(intent.res.status).toBe(201);
    }
    const overPdf = await createIntent(report.ticketId, USERS.tech1, {
      mediaType: "application/pdf",
      category: "SOURCE_RECORD",
      bytes: makePdfBytes("limit-pdf-6")
    });
    expect(overPdf.res.status).toBe(409);
    expect(ec(overPdf.res)).toBe("ATTACHMENT_POLICY_REJECTED");
  });

  it("enforces structured categories, OTHER explanation, stage order and old/new identity evidence", async () => {
    const { ticketId } = await startedTicket(USERS.tech1, "EVDID");

    const otherMissing = await createIntent(ticketId, USERS.tech1, { category: "OTHER" });
    expect(otherMissing.res.status).toBe(400);
    expect(ec(otherMissing.res)).toBe("VALIDATION_ERROR");
    const otherGood = await createIntent(ticketId, USERS.tech1, {
      category: "OTHER",
      otherDescription: "Synthetic unexpected site condition",
      bytes: makeJpegBytes(32, 32, "other")
    });
    expect(otherGood.res.status).toBe(201);

    const freeTextStage = await createIntent(ticketId, USERS.tech1, {
      bytes: makeJpegBytes(32, 32, "extra-field")
    });
    const extraPayload = await apiRequest(`/api/v1/tickets/${ticketId}/work-stages`, {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(
        {
          stageCode: "PREPARE",
          outcomeCode: "PREPARED",
          checklist: { scopeConfirmed: true, toolsOrSourceReady: true, readinessChecked: true },
          evidenceAttachmentIds: [freeTextStage.res.data.data.attachmentId],
          unrestrictedText: "not allowed"
        },
        { expectedVersion: (await getTicket(ticketId)).version }
      )
    });
    expect(extraPayload.status).toBe(400);
    expect(ec(extraPayload)).toBe("VALIDATION_ERROR");

    const noEvidence = await apiRequest(`/api/v1/tickets/${ticketId}/work-stages`, {
      method: "POST",
      actor: USERS.tech1,
      body: commandBody(
        {
          stageCode: "PREPARE",
          outcomeCode: "PREPARED",
          checklist: { scopeConfirmed: true, toolsOrSourceReady: true, readinessChecked: true },
          evidenceAttachmentIds: []
        },
        { expectedVersion: (await getTicket(ticketId)).version }
      )
    });
    expect(noEvidence.status).toBe(400);

    const STAGES = (await import("../src/lib/evidence-constants.js")).WORK_STAGE_DEFINITIONS;
    const prep = await uploadEvidence({
      ticketId,
      actor: USERS.tech1,
      workflowStage: "PREPARE",
      category: "PREPARATION_CONTEXT",
      bytes: makeJpegBytes(64, 64, "identity-prep")
    });
    const wrongOrder = await runCommand(
      ticketId,
      "work-stages",
      {
        stageCode: "ARRIVE_CHECK",
        outcomeCode: STAGES[1].outcomeCode,
        checklist: Object.fromEntries(STAGES[1].checklist.map((i) => [i.key, true])),
        evidenceAttachmentIds: [prep.attachmentId]
      },
      USERS.tech1,
      (await getTicket(ticketId)).version
    );
    expect(wrongOrder.status).toBe(409);
    expect(ec(wrongOrder)).toBe("STAGE_OUT_OF_ORDER");

    const prepDone = await completeStage(ticketId, USERS.tech1, STAGES[0], { uploads: [prep] });
    expect(prepDone.status).toBe(200);
    const arrive = await completeStage(ticketId, USERS.tech1, STAGES[1]);
    expect(arrive.status).toBe(200);
    const baseline = await completeStage(ticketId, USERS.tech1, STAGES[2]);
    expect(baseline.status).toBe(200);

    // Wrong old/new identity categories are rejected server-side.
    const wrongOld = await uploadEvidence({
      ticketId,
      actor: USERS.tech1,
      workflowStage: "EXECUTE",
      category: "WORK_ACTION",
      bytes: makeJpegBytes(64, 64, "id-wrong-old")
    });
    const wrongNew = await uploadEvidence({
      ticketId,
      actor: USERS.tech1,
      workflowStage: "EXECUTE",
      category: "IDENTITY_NEW",
      bytes: makeJpegBytes(64, 64, "id-wrong-new")
    });
    const rejectedIdentity = await completeStage(ticketId, USERS.tech1, STAGES[3], {
      uploads: [wrongOld, wrongNew],
      identityChanges: (files) => [
        {
          field: "IMEI",
          oldValue: "860000000000001",
          newValue: "860000000000002",
          oldEvidenceAttachmentId: files[0].attachmentId,
          newEvidenceAttachmentId: files[1].attachmentId
        }
      ]
    });
    expect(rejectedIdentity.status).toBe(400);
    expect(ec(rejectedIdentity)).toBe("EVIDENCE_INCOMPLETE");

    const oldPhoto = await uploadEvidence({
      ticketId,
      actor: USERS.tech1,
      workflowStage: "EXECUTE",
      category: "IDENTITY_OLD",
      bytes: makeJpegBytes(64, 64, "id-old-imei")
    });
    const newPhoto = await uploadEvidence({
      ticketId,
      actor: USERS.tech1,
      workflowStage: "EXECUTE",
      category: "IDENTITY_NEW",
      bytes: makeJpegBytes(64, 64, "id-new-imei")
    });
    const execute = await completeStage(ticketId, USERS.tech1, STAGES[3], {
      uploads: [wrongNew, oldPhoto, newPhoto],
      identityChanges: (files) => [
        {
          field: "IMEI",
          oldValue: "860000000000001",
          newValue: "860000000000002",
          oldEvidenceAttachmentId: files[1].attachmentId,
          newEvidenceAttachmentId: files[2].attachmentId
        },
        {
          field: "SN",
          oldValue: "SN-OLD-01",
          newValue: "SN-NEW-02",
          oldEvidenceAttachmentId: files[1].attachmentId,
          newEvidenceAttachmentId: files[2].attachmentId
        }
      ]
    });
    expect(execute.status).toBe(200);
    const detail = await getTicket(ticketId, USERS.tech1);
    const execStage = detail.currentExecutionStages.find((s) => s.stageCode === "EXECUTE");
    expect(execStage.identityChanges).toHaveLength(2);
    expect(execStage.identityChanges[0]).toMatchObject({
      field: "IMEI",
      oldValue: "860000000000001",
      newValue: "860000000000002",
      oldEvidenceAttachmentId: oldPhoto.attachmentId,
      newEvidenceAttachmentId: newPhoto.attachmentId
    });
  });

  it("requires all six stages, Report final PDF, and preserves evidence history after closure", async () => {
    const STAGES = (await import("../src/lib/evidence-constants.js")).WORK_STAGE_DEFINITIONS;
    const { ticketId } = await startedTicket(USERS.tech1, "EVDHIST");
    const t = await getTicket(ticketId, USERS.tech1);

    const earlyCompletion = await runCommand(
      ticketId,
      "completion",
      { evidenceRefs: ["early.jpg"] },
      USERS.tech1,
      t.version
    );
    expect(earlyCompletion.status).toBe(400);
    expect(ec(earlyCompletion)).toBe("EVIDENCE_INCOMPLETE");
    expect(earlyCompletion.data.fieldErrors?.stages).toMatch(/PREPARE/);

    for (const stage of STAGES) {
      const res = await completeStage(ticketId, USERS.tech1, stage, {
        note: stage.code === "TEST" ? "Functional test passed on synthetic device" : null
      });
      expect(res.status).toBe(200);
    }
    const ready = await getTicket(ticketId, USERS.tech1);
    const completion = await runCommand(
      ticketId,
      "completion",
      { note: "All stages complete with verified evidence" },
      USERS.tech1,
      ready.version
    );
    expect(completion.status).toBe(200);
    expect(completion.data.entity.status).toBe("AWAITING_VERIFICATION");
    const submitted = await getTicket(ticketId, USERS.tech1);
    expect(submitted.submissions[0].evidenceRefs.length).toBeGreaterThanOrEqual(6);
    expect(submitted.submissions[0].evidenceRefs.every((r) => r.startsWith("attachment:"))).toBe(true);

    const verify = await runCommand(
      ticketId,
      "verification",
      { decision: "APPROVE" },
      USERS.supervisor1,
      submitted.version
    );
    expect(verify.status).toBe(200);
    const closed = await getTicket(ticketId, USERS.supervisor1);
    expect(closed.status).toBe("CLOSED");
    expect(closed.workStages).toHaveLength(6);
    expect(closed.attachments.length).toBeGreaterThanOrEqual(6);
    expect(closed.attachments.every((a) => a.uploadState === "VERIFIED")).toBe(true);
    const oneAttachment = closed.attachments[0];
    const download = await apiRequest(`/api/v1/attachments/${oneAttachment.attachmentId}/content`, {
      actor: USERS.supervisor1
    });
    expect(download.status).toBe(200);

    // Report Ticket requires a final HANDOVER PDF and final PDF reference/attachment.
    const { customer } = await createCustomerWithLocation("EVDREP");
    const report = await createReportTicket(USERS.tech1, {}, { customer });
    await claim(report.ticketId, USERS.tech1);
    await start(report.ticketId, USERS.tech1);
    for (const stage of STAGES.slice(0, 5)) {
      const res = await completeStage(report.ticketId, USERS.tech1, stage);
      expect(res.status).toBe(200);
    }
    const noPdfHandover = await completeStage(report.ticketId, USERS.tech1, STAGES[5]);
    expect(noPdfHandover.status).toBe(400);
    expect(ec(noPdfHandover)).toBe("EVIDENCE_INCOMPLETE");

    const finalPdf = await uploadEvidence({
      ticketId: report.ticketId,
      actor: USERS.tech1,
      workflowStage: "HANDOVER",
      category: "FINAL_DOCUMENT",
      mediaType: "application/pdf",
      bytes: makePdfBytes("final-report"),
      fileName: "synthetic-final-report.pdf"
    });
    const handover = await completeStage(report.ticketId, USERS.tech1, STAGES[5], { uploads: [finalPdf] });
    expect(handover.status).toBe(200);
    const reportReady = await getTicket(report.ticketId, USERS.tech1);
    const noOutput = await runCommand(
      report.ticketId,
      "completion",
      { note: "Final PDF attached as HANDOVER evidence" },
      USERS.tech1,
      reportReady.version
    );
    expect(noOutput.status).toBe(400);
    expect(ec(noOutput)).toBe("EVIDENCE_INCOMPLETE");
    const reportCompletion = await runCommand(
      report.ticketId,
      "completion",
      { finalOutputAttachmentId: finalPdf.attachmentId },
      USERS.tech1,
      reportReady.version
    );
    expect(reportCompletion.status).toBe(200);
    const reportDetail = await getTicket(report.ticketId, USERS.tech1);
    expect(reportDetail.submissions[0].finalOutputRef).toBe("synthetic-final-report.pdf");
  });
});
