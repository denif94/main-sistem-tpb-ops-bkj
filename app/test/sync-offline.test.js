import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  USERS,
  apiRequest,
  claim,
  commandBody,
  completeAllStages,
  createCustomerWithLocation,
  createOperationalTicket,
  getTicket,
  makeJpegBytes,
  start,
  submitPending,
  uploadEvidence
} from "./ticket-helpers.js";
import { runWitaBoundaryPending } from "../src/jobs/wita-boundary.js";
import { WORK_STAGE_DEFINITIONS } from "../src/lib/evidence-constants.js";

const PREPARE = WORK_STAGE_DEFINITIONS[0];
const ARRIVE = WORK_STAGE_DEFINITIONS[1];

async function startedTicket(actor = USERS.tech1, label = "SYNC") {
  const { customer, location } = await createCustomerWithLocation(label);
  const created = await createOperationalTicket(actor, {}, { customer, location });
  await claim(created.ticketId, actor);
  await start(created.ticketId, actor);
  return { ticketId: created.ticketId, customer, location };
}

function syncCommand({ commandId = crypto.randomUUID(), ticketId, expectedVersion, commandType, payload }) {
  return { commandId, schemaVersion: 1, ticketId, expectedVersion, commandType, payload };
}

function preparePayload(attachmentIds) {
  return {
    stageCode: PREPARE.code,
    outcomeCode: PREPARE.outcomeCode,
    checklist: Object.fromEntries(PREPARE.checklist.map((i) => [i.key, true])),
    evidenceAttachmentIds: attachmentIds
  };
}

async function syncRequest(commands, actor = USERS.tech1) {
  return apiRequest("/api/v1/sync/commands", {
    method: "POST",
    actor,
    body: { commands }
  });
}

describe("Task 05 Offline Synchronization & Business Rules", () => {
  it("rejects online-only operations (including offline create and claim) and enforces the 10-command limit", async () => {
    const { ticketId, customer, location } = await startedTicket(USERS.tech1, "SYNCFORB");
    const detail = await getTicket(ticketId, USERS.tech1);
    const commands = [
      syncCommand({
        ticketId,
        expectedVersion: detail.version,
        commandType: "CREATE_TICKET",
        payload: { ticketKind: "OPERATIONAL" }
      }),
      syncCommand({ ticketId, expectedVersion: detail.version, commandType: "CLAIM", payload: {} }),
      syncCommand({ ticketId, expectedVersion: detail.version, commandType: "START", payload: {} }),
      syncCommand({ ticketId, expectedVersion: detail.version, commandType: "RELEASE", payload: { reasonCode: "RAINING" } }),
      syncCommand({ ticketId, expectedVersion: detail.version, commandType: "VERIFY_TICKET", payload: { decision: "APPROVE" } }),
      syncCommand({ ticketId, expectedVersion: detail.version, commandType: "CANCEL_TICKET", payload: { reason: "test" } })
    ];
    const res = await syncRequest(commands);
    expect(res.status).toBe(200);
    expect(res.data.results).toHaveLength(6);
    for (const result of res.data.results) {
      expect(result.outcome).toBe("REJECTED");
      expect(result.httpStatus).toBe(403);
      expect(result.errorCode).toBe("OFFLINE_OPERATION_FORBIDDEN");
      expect(result.retryable).toBe(false);
      expect(result.preserveLocalPayload).toBe(true);
    }
    const after = await getTicket(ticketId, USERS.tech1);
    expect(after.status).toBe("IN_PROGRESS");
    expect(after.version).toBe(detail.version);

    const tooMany = Array.from({ length: 11 }, () =>
      syncCommand({ ticketId, expectedVersion: detail.version, commandType: "SUBMIT_PENDING", payload: { reasonCode: "RAINING" } })
    );
    const limitRes = await syncRequest(tooMany);
    expect(limitRes.status).toBe(400);
    expect(limitRes.data.error.code).toBe("VALIDATION_ERROR");

    const empty = await syncRequest([]);
    expect(empty.status).toBe(400);

    // Unauthenticated sync is rejected.
    const unauthReq = new Request("http://localhost/api/v1/sync/commands", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ commands: [] })
    });
    const worker = (await import("../src/index.js")).default;
    const unauth = await worker.fetch(unauthReq, { ...env, ENVIRONMENT: "production", ALLOW_DEV_AUTH_ADAPTER: "false" });
    expect(unauth.status).toBe(401);
    void customer;
    void location;
  });

  it("synchronizes a stage with evidence idempotently and replays a lost acknowledgement without duplicates", async () => {
    const { ticketId } = await startedTicket(USERS.tech1, "SYNCOK");
    const photo = await uploadEvidence({
      ticketId,
      actor: USERS.tech1,
      workflowStage: PREPARE.code,
      category: "PREPARATION_CONTEXT",
      bytes: makeJpegBytes(64, 64, "sync-stage")
    });
    const t = await getTicket(ticketId, USERS.tech1);
    const commandId = crypto.randomUUID();
    const command = syncCommand({
      commandId,
      ticketId,
      expectedVersion: t.version,
      commandType: "COMPLETE_WORK_STAGE",
      payload: preparePayload([photo.attachmentId])
    });
    const first = await syncRequest([command]);
    expect(first.status).toBe(200);
    expect(first.data.results[0].outcome).toBe("ACCEPTED");
    expect(first.data.results[0].httpStatus).toBe(200);
    expect(first.data.results[0].entity.version).toBe(t.version + 1);
    expect(first.data.results[0].entity.status).toBe("IN_PROGRESS");

    const events = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM ticket_events WHERE ticket_id = ? AND event_type = 'WORK_STAGE_COMPLETED'`
    )
      .bind(ticketId)
      .first();
    expect(Number(events.total)).toBe(1);
    const stages = await env.DB.prepare(`SELECT COUNT(*) AS total FROM ticket_work_stages WHERE ticket_id = ?`)
      .bind(ticketId)
      .first();
    expect(Number(stages.total)).toBe(1);

    // Client lost the response and retries with the exact same commandId.
    const retry = await syncRequest([command]);
    expect(retry.status).toBe(200);
    expect(retry.data.results[0].outcome).toBe("ACCEPTED");
    expect(retry.data.results[0].replayed).toBe(true);
    expect(retry.data.results[0].entity.version).toBe(t.version + 1);
    const eventsAfter = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM ticket_events WHERE ticket_id = ? AND event_type = 'WORK_STAGE_COMPLETED'`
    )
      .bind(ticketId)
      .first();
    expect(Number(eventsAfter.total)).toBe(1);

    // Same commandId with different payload is a conflict, not a new execution.
    const changed = await syncRequest([
      { ...command, payload: preparePayload([photo.attachmentId]), expectedVersion: t.version + 1 }
    ]);
    expect(changed.data.results[0].outcome).toBe("CONFLICT");
    expect(changed.data.results[0].errorCode).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(changed.data.results[0].preserveLocalPayload).toBe(true);
    const after = await getTicket(ticketId, USERS.tech1);
    expect(after.version).toBe(t.version + 1);
  });

  it("reports stale ticket state as a conflict with canonical data and permanent validation/auth failures as rejected", async () => {
    const { ticketId } = await startedTicket(USERS.tech1, "SYNCCONF");
    const photo = await uploadEvidence({
      ticketId,
      actor: USERS.tech1,
      workflowStage: PREPARE.code,
      category: "PREPARATION_CONTEXT",
      bytes: makeJpegBytes(64, 64, "sync-conflict")
    });
    const t = await getTicket(ticketId, USERS.tech1);

    const stale = await syncRequest([
      syncCommand({
        ticketId,
        expectedVersion: t.version - 1,
        commandType: "COMPLETE_WORK_STAGE",
        payload: preparePayload([photo.attachmentId])
      })
    ]);
    expect(stale.status).toBe(200);
    expect(stale.data.results[0].outcome).toBe("CONFLICT");
    expect(stale.data.results[0].errorCode).toBe("STALE_VERSION");
    expect(stale.data.results[0].preserveLocalPayload).toBe(true);
    expect(stale.data.results[0].canonical).toEqual({
      entityId: ticketId,
      version: t.version,
      status: "IN_PROGRESS"
    });

    const validationFailure = await syncRequest([
      syncCommand({
        ticketId,
        expectedVersion: t.version,
        commandType: "COMPLETE_WORK_STAGE",
        payload: { ...preparePayload([photo.attachmentId]), stageCode: "TEST", outcomeCode: "TEST_RECORDED" }
      })
    ]);
    expect(validationFailure.data.results[0].outcome).toBe("REJECTED");
    expect(validationFailure.data.results[0].httpStatus).toBe(400);
    expect(validationFailure.data.results[0].retryable).toBe(false);

    // Another authenticated technician cannot execute the ticket owner's offline work.
    const authFailure = await syncRequest(
      [
        syncCommand({
          ticketId,
          expectedVersion: t.version,
          commandType: "COMPLETE_WORK_STAGE",
          payload: preparePayload([photo.attachmentId])
        })
      ],
      USERS.tech2
    );
    expect(authFailure.data.results[0].outcome).toBe("REJECTED");
    expect(authFailure.data.results[0].httpStatus).toBe(403);
    expect(authFailure.data.results[0].errorCode).toBe("CLAIM_NOT_OWNED");
    expect(authFailure.data.results[0].retryable).toBe(false);
    // Local evidence remains intact and verified after rejected sync attempts.
    const content = await apiRequest(`/api/v1/attachments/${photo.attachmentId}/content`, { actor: USERS.tech1 });
    expect(content.status).toBe(200);
  });

  it("accepts SUBMIT_PENDING and SUBMIT_COMPLETION through sync while preserving lifecycle and receipts", async () => {
    const { ticketId, customer, location } = await startedTicket(USERS.tech1, "SYNCWF");
    const pending = await syncRequest([
      syncCommand({
        ticketId,
        expectedVersion: (await getTicket(ticketId)).version,
        commandType: "SUBMIT_PENDING",
        payload: { reasonCode: "RAINING" }
      })
    ]);
    expect(pending.data.results[0].outcome).toBe("ACCEPTED");
    expect(pending.data.results[0].entity.status).toBe("PENDING");
    const pendingDetail = await getTicket(ticketId);
    expect(pendingDetail.status).toBe("PENDING");

    // Resume and complete through sync.
    await claim(ticketId, USERS.tech1);
    await start(ticketId, USERS.tech1);
    await completeAllStages(ticketId, USERS.tech1);
    const ready = await getTicket(ticketId, USERS.tech1);
    const completion = await syncRequest([
      syncCommand({
        ticketId,
        expectedVersion: ready.version,
        commandType: "SUBMIT_COMPLETION",
        payload: { note: "Accepted through offline sync" }
      })
    ]);
    expect(completion.data.results[0].outcome).toBe("ACCEPTED");
    expect(completion.data.results[0].entity.status).toBe("AWAITING_VERIFICATION");
    const after = await getTicket(ticketId);
    expect(after.status).toBe("AWAITING_VERIFICATION");
    expect(after.submissions[0].note).toBe("Accepted through offline sync");
    // New claim/start after midnight remain valid Task 02 flows.
    void customer;
    void location;
  });

  it("keeps server-side midnight WITA transition idempotent and makes post-midnight sync respect PENDING state", async () => {
    const { ticketId } = await startedTicket(USERS.tech1, "SYNCMID");
    const photo = await uploadEvidence({
      ticketId,
      actor: USERS.tech1,
      workflowStage: PREPARE.code,
      category: "PREPARATION_CONTEXT",
      bytes: makeJpegBytes(64, 64, "midnight")
    });
    const before = await getTicket(ticketId, USERS.tech1);
    // 2026-12-31 00:00:00 Asia/Makassar = 2026-12-30 16:00:00 UTC (future boundary)
    const boundaryNow = Date.UTC(2026, 11, 30, 16, 0, 0);
    const first = await runWitaBoundaryPending(env.DB, { now: boundaryNow });
    expect(first.processedTicketIds).toContain(ticketId);
    const second = await runWitaBoundaryPending(env.DB, { now: boundaryNow + 60000 });
    expect(second.processedTicketIds).not.toContain(ticketId);
    const pendingDetail = await getTicket(ticketId, USERS.tech1);
    expect(pendingDetail.status).toBe("PENDING");
    expect(pendingDetail.activeClaim).toBeNull();
    expect(pendingDetail.activeExecution).toBeNull();
    expect(pendingDetail.version).toBe(before.version + 1);
    const midnightEvents = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM ticket_events WHERE ticket_id = ? AND event_type = 'AUTO_PENDING_DAY_BOUNDARY'`
    )
      .bind(ticketId)
      .first();
    expect(Number(midnightEvents.total)).toBe(1);

    // Sync arrives after midnight with the pre-midnight version. Server rejects as conflict
    // with canonical PENDING state and local evidence is untouched.
    const syncLate = await syncRequest([
      syncCommand({
        ticketId,
        expectedVersion: before.version,
        commandType: "COMPLETE_WORK_STAGE",
        payload: preparePayload([photo.attachmentId])
      })
    ]);
    expect(syncLate.data.results[0].outcome).toBe("CONFLICT");
    expect(syncLate.data.results[0].errorCode).toBe("STALE_VERSION");
    expect(syncLate.data.results[0].canonical.status).toBe("PENDING");
    expect(syncLate.data.results[0].preserveLocalPayload).toBe(true);
    const after = await getTicket(ticketId, USERS.tech1);
    expect(after.status).toBe("PENDING");
    expect(after.currentExecutionStages).toHaveLength(0);

    // Even with the fresh version, stage progress is rejected while PENDING.
    const freshAttempt = await syncRequest([
      syncCommand({
        ticketId,
        expectedVersion: after.version,
        commandType: "COMPLETE_WORK_STAGE",
        payload: preparePayload([photo.attachmentId])
      })
    ]);
    expect(freshAttempt.data.results[0].outcome).toBe("CONFLICT");
    expect(freshAttempt.data.results[0].errorCode).toBe("INVALID_STATE_TRANSITION");
    expect(freshAttempt.data.results[0].preserveLocalPayload).toBe(true);

    // Evidence remains VERIFIED and available for later resumption.
    const content = await apiRequest(`/api/v1/attachments/${photo.attachmentId}/content`, { actor: USERS.tech1 });
    expect(content.status).toBe(200);

    // Pending ticket lifecycle remains valid: reclaim and start create a new execution.
    // M-09: evidence from the earlier execution must not satisfy the new execution.
    await claim(ticketId, USERS.tech1);
    await start(ticketId, USERS.tech1);
    const resumed = await getTicket(ticketId, USERS.tech1);
    const syncOldEvidence = await syncRequest([
      syncCommand({
        ticketId,
        expectedVersion: resumed.version,
        commandType: "COMPLETE_WORK_STAGE",
        payload: preparePayload([photo.attachmentId])
      })
    ]);
    expect(syncOldEvidence.data.results[0].outcome).toBe("REJECTED");
    expect(syncOldEvidence.data.results[0].errorCode).toBe("EVIDENCE_INCOMPLETE");
    const freshPhoto = await uploadEvidence({
      ticketId,
      actor: USERS.tech1,
      workflowStage: "PREPARE",
      category: "PREPARATION_CONTEXT",
      bytes: makeJpegBytes(64, 64, "post-resume-evidence")
    });
    const syncResumed = await syncRequest([
      syncCommand({
        ticketId,
        expectedVersion: resumed.version,
        commandType: "COMPLETE_WORK_STAGE",
        payload: preparePayload([freshPhoto.attachmentId])
      })
    ]);
    expect(syncResumed.data.results[0].outcome).toBe("ACCEPTED");
    const finalDetail = await getTicket(ticketId, USERS.tech1);
    expect(finalDetail.status).toBe("IN_PROGRESS");
    expect(finalDetail.currentExecutionStages[0].stageCode).toBe("PREPARE");
    void ARRIVE;
  });
});
