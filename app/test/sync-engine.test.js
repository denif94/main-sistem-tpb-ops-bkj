import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import {
  SYNC_STATES,
  UPLOAD_STATES,
  enqueueOperation,
  getLocalEvidence,
  getOperation,
  listOperationsForOwner,
  openOfflineDatabase,
  reconcileOperation,
  sha256HexBytes
} from "../public/js/offline-store.js";
import { synchronizeQueue } from "../public/js/sync-engine.js";

function apiError(status, code, message = "Synthetic API error") {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function makeApi(overrides = {}) {
  const calls = {
    intents: [],
    contents: [],
    confirms: [],
    syncBatches: []
  };
  let attachmentSeq = 0;
  const api = {
    async createAttachmentUploadIntent(payload) {
      calls.intents.push(payload);
      if (overrides.intent) return overrides.intent(payload, calls);
      attachmentSeq += 1;
      return {
        data: { attachmentId: `att-${attachmentSeq}`, uploadState: "UPLOAD_AUTHORIZED" },
        uploadToken: `tok-${attachmentSeq}`
      };
    },
    async uploadAttachmentContent(attachmentId, bytes, options) {
      calls.contents.push({ attachmentId, byteSize: bytes.length, options });
      if (overrides.content) return overrides.content(attachmentId, bytes, options, calls);
      return { data: { attachmentId, uploadState: "UPLOADED" } };
    },
    async confirmAttachment(attachmentId) {
      calls.confirms.push(attachmentId);
      if (overrides.confirm) return overrides.confirm(attachmentId, calls);
      return { data: { attachmentId, uploadState: "VERIFIED" } };
    },
    async syncCommands(commands) {
      calls.syncBatches.push(commands);
      if (overrides.sync) return overrides.sync(commands, calls);
      return {
        results: commands.map((c) => ({
          commandId: c.commandId,
          ticketId: c.ticketId,
          outcome: "ACCEPTED",
          httpStatus: 200,
          entity: { version: c.expectedVersion + 1, status: "IN_PROGRESS" }
        }))
      };
    }
  };
  return { api, calls };
}

async function setupDb() {
  const factory = new IDBFactory();
  const db = await openOfflineDatabase({
    name: `sync-engine-${crypto.randomUUID()}`,
    indexedDBFactory: factory
  });
  return db;
}

async function enqueueStageOp(db, {
  ownerUserId = "user-1",
  ticketId = "ticket-1",
  expectedVersion = 2,
  commandType = "COMPLETE_WORK_STAGE",
  stageCode = "PREPARE",
  withEvidence = true,
  operationId = crypto.randomUUID()
} = {}) {
  const localId = `lev_${crypto.randomUUID()}`;
  const bytes = new TextEncoder().encode(`synthetic-${operationId}`);
  const blob = new Blob([bytes], { type: "image/jpeg" });
  const sha256 = await sha256HexBytes(bytes);
  const evidenceItems = withEvidence
    ? [
        {
          localEvidenceId: localId,
          blob,
          sha256,
          byteSize: bytes.length,
          workflowStage: stageCode,
          category: "PREPARATION_CONTEXT",
          mediaType: "image/jpeg",
          capturedAt: Date.now(),
          source: "CAMERA",
          fileName: "photo.jpg"
        }
      ]
    : [];
  const payload =
    commandType === "COMPLETE_WORK_STAGE"
      ? {
          stageCode,
          outcomeCode: stageCode === "PREPARE" ? "PREPARED" : "ARRIVE_CHECKED",
          checklist: { scopeConfirmed: true, toolsOrSourceReady: true, readinessChecked: true },
          evidenceAttachmentIds: [withEvidence ? localId : "att-existing"]
        }
      : commandType === "SUBMIT_PENDING"
        ? { reasonCode: "RAINING" }
        : { note: "synthetic sync completion" };
  await enqueueOperation(db, {
    ownerUserId,
    operationId,
    ticketId,
    ticketRef: `TCK-${ticketId}`,
    commandType,
    expectedVersion,
    payload,
    evidenceItems,
    now: 1000
  });
  return { operationId, localId, sha256 };
}

describe("Task 05 Synchronization Engine (retry, idempotency, conflicts, recovery)", () => {
  it("uploads evidence then accepts the workflow command, keeping local evidence and using stable operation IDs", async () => {
    const db = await setupDb();
    const op = await enqueueStageOp(db);
    const { api, calls } = makeApi();
    const summary = await synchronizeQueue({ db, api, ownerUserId: "user-1" });
    expect(summary).toMatchObject({ accepted: 1, failed: 0, needsReview: 0, conflicts: 0 });
    const finalOp = await getOperation(db, op.operationId);
    expect(finalOp.syncState).toBe(SYNC_STATES.SYNCED);
    expect(finalOp.serverResult.version).toBe(3);
    expect(finalOp.serverResult.status).toBe("IN_PROGRESS");
    expect(calls.intents[0].clientAttachmentId).toBe(op.localId);
    expect(calls.syncBatches).toHaveLength(1);
    expect(calls.syncBatches[0][0].commandId).toBe(op.operationId);
    expect(calls.syncBatches[0][0].payload.evidenceAttachmentIds).toEqual(["att-1"]);
    const ev = await getLocalEvidence(db, op.localId);
    expect(ev.uploadState).toBe(UPLOAD_STATES.UPLOADED_VERIFIED);
    expect(ev.serverAttachmentId).toBe("att-1");
    expect(ev.commandAccepted).toBe(true);
    expect(ev.commandAcceptedVersion).toBe(3);
    expect(ev.blob).toBeInstanceOf(Blob);
    expect(await ev.blob.text()).toBe(`synthetic-${op.operationId}`);
  });

  it("retries temporary network failure automatically with backoff and reuses the same operation ID", async () => {
    const db = await setupDb();
    const op = await enqueueStageOp(db);
    let failUpload = true;
    const { api, calls } = makeApi({
      content(attachmentId, bytes, options) {
        if (failUpload) {
          failUpload = false;
          throw new TypeError("network connection lost");
        }
        return { data: { attachmentId, uploadState: "UPLOADED" } };
      }
    });
    const first = await synchronizeQueue({ db, api, ownerUserId: "user-1" });
    expect(first.failed).toBe(1);
    const failedOp = await getOperation(db, op.operationId);
    expect(failedOp.syncState).toBe(SYNC_STATES.FAILED);
    expect(failedOp.lastError.retryable).toBe(true);
    expect(failedOp.lastError.code).toBe("NETWORK_ERROR");
    expect(failedOp.attempts).toBe(1);
    expect(failedOp.nextRetryAt).toBeGreaterThan(1000);
    expect((await getLocalEvidence(db, op.localId)).uploadState).toBe(UPLOAD_STATES.LOCAL_ONLY);
    expect(calls.syncBatches).toHaveLength(0);

    // Before backoff expires, automatic sync does not retry.
    const early = await synchronizeQueue({ db, api, ownerUserId: "user-1", now: () => Date.now() - 100000 });
    expect(early.processed).toBe(0);
    // After backoff, retry reuses local evidence ID and command ID and succeeds.
    const retry = await synchronizeQueue({
      db,
      api,
      ownerUserId: "user-1",
      now: () => Date.now() + 10 * 60 * 1000
    });
    expect(retry.accepted).toBe(1);
    expect(calls.intents.map((i) => i.clientAttachmentId)).toEqual([op.localId, op.localId]);
    expect(calls.syncBatches[0][0].commandId).toBe(op.operationId);
    expect((await getOperation(db, op.operationId)).syncState).toBe(SYNC_STATES.SYNCED);
  });

  it("handles a server-accepted operation whose response was lost without duplicate evidence or commands", async () => {
    const db = await setupDb();
    const op = await enqueueStageOp(db);
    const server = { processedCommandIds: [], receipts: new Map() };
    let dropFirstResponse = true;
    const { api, calls } = makeApi({
      sync(commands) {
        for (const c of commands) {
          server.processedCommandIds.push(c.commandId);
          if (!server.receipts.has(c.commandId)) {
            server.receipts.set(c.commandId, {
              commandId: c.commandId,
              ticketId: c.ticketId,
              outcome: "ACCEPTED",
              httpStatus: 200,
              entity: { version: c.expectedVersion + 1, status: "IN_PROGRESS" }
            });
          }
        }
        if (dropFirstResponse) {
          dropFirstResponse = false;
          throw new TypeError("connection dropped after server processed request");
        }
        return {
          results: commands.map((c) => ({ ...server.receipts.get(c.commandId), replayed: true }))
        };
      }
    });
    const first = await synchronizeQueue({ db, api, ownerUserId: "user-1" });
    expect(first.failed).toBe(1);
    const afterDrop = await getOperation(db, op.operationId);
    expect(afterDrop.syncState).toBe(SYNC_STATES.FAILED);
    expect(afterDrop.lastError.retryable).toBe(true);
    expect((await getLocalEvidence(db, op.localId)).uploadState).toBe(UPLOAD_STATES.UPLOADED_VERIFIED);

    const retry = await synchronizeQueue({
      db,
      api,
      ownerUserId: "user-1",
      now: () => Date.now() + 10 * 60 * 1000
    });
    expect(retry.accepted).toBe(1);
    expect(calls.intents).toHaveLength(1);
    expect(calls.contents).toHaveLength(1);
    expect(calls.confirms).toHaveLength(1);
    expect(calls.syncBatches).toHaveLength(2);
    expect(calls.syncBatches[0][0].commandId).toBe(calls.syncBatches[1][0].commandId);
    expect(new Set(server.processedCommandIds).size).toBe(1);
    expect(server.processedCommandIds).toHaveLength(2);
    const finalOp = await getOperation(db, op.operationId);
    expect(finalOp.syncState).toBe(SYNC_STATES.SYNCED);
    expect(finalOp.serverResult.replayed).toBe(true);
    expect(finalOp.serverResult.version).toBe(3);
  });

  it("recovers from partial evidence upload (content sent, confirm failed) on retry", async () => {
    const db = await setupDb();
    const op = await enqueueStageOp(db);
    let failConfirm = true;
    const { api, calls } = makeApi({
      confirm(attachmentId) {
        if (failConfirm) {
          failConfirm = false;
          throw new TypeError("network lost during confirm");
        }
        return { data: { attachmentId, uploadState: "VERIFIED" } };
      }
    });
    const first = await synchronizeQueue({ db, api, ownerUserId: "user-1" });
    expect(first.failed).toBe(1);
    expect((await getLocalEvidence(db, op.localId)).uploadState).toBe(UPLOAD_STATES.LOCAL_ONLY);
    expect(calls.contents).toHaveLength(1);
    expect(calls.confirms).toHaveLength(1);

    const retry = await synchronizeQueue({
      db,
      api,
      ownerUserId: "user-1",
      now: () => Date.now() + 10 * 60 * 1000
    });
    expect(retry.accepted).toBe(1);
    expect(calls.intents).toHaveLength(2);
    expect(calls.intents[0].clientAttachmentId).toBe(calls.intents[1].clientAttachmentId);
    expect(calls.contents).toHaveLength(2);
    expect(calls.confirms).toHaveLength(2);
    const ev = await getLocalEvidence(db, op.localId);
    expect(ev.uploadState).toBe(UPLOAD_STATES.UPLOADED_VERIFIED);
    expect(await ev.blob.text()).toBe(`synthetic-${op.operationId}`);
  });

  it("classifies permanent validation and authorization failures as Requires Review and does not retry forever", async () => {
    const db = await setupDb();
    const validationOp = await enqueueStageOp(db, { ticketId: "ticket-validation" });
    const authOp = await enqueueStageOp(db, { ticketId: "ticket-auth" });
    let syncCalls = 0;
    const { api, calls } = makeApi({
      intent(payload) {
        if (payload.entityId === "ticket-auth") {
          throw apiError(401, "UNAUTHENTICATED", "Session expired.");
        }
        return { data: { attachmentId: "att-v", uploadState: "UPLOAD_AUTHORIZED" }, uploadToken: "tok-v" };
      },
      sync(commands) {
        syncCalls += 1;
        return {
          results: commands.map((c) => ({
            commandId: c.commandId,
            ticketId: c.ticketId,
            outcome: "REJECTED",
            httpStatus: 400,
            errorCode: "VALIDATION_ERROR",
            message: "Evidence category invalid for stage.",
            retryable: false,
            preserveLocalPayload: true
          }))
        };
      }
    });
    const first = await synchronizeQueue({ db, api, ownerUserId: "user-1" });
    expect(first.needsReview).toBe(2);
    expect(first.authRequired).toBe(true);
    expect(first.failed).toBe(0);
    const vOp = await getOperation(db, validationOp.operationId);
    expect(vOp.syncState).toBe(SYNC_STATES.REVIEW);
    expect(vOp.lastError).toMatchObject({ code: "VALIDATION_ERROR", retryable: false });
    const aOp = await getOperation(db, authOp.operationId);
    expect(aOp.syncState).toBe(SYNC_STATES.REVIEW);
    expect(aOp.lastError.code).toBe("UNAUTHENTICATED");
    // Local evidence is preserved in both cases.
    expect(await (await getLocalEvidence(db, validationOp.localId)).blob.text()).toBe(
      `synthetic-${validationOp.operationId}`
    );
    expect(await (await getLocalEvidence(db, authOp.localId)).blob.text()).toBe(
      `synthetic-${authOp.operationId}`
    );
    expect(syncCalls).toBe(1);
    const callsBefore = calls.intents.length;
    const second = await synchronizeQueue({
      db,
      api,
      ownerUserId: "user-1",
      now: () => Date.now() + 60 * 60 * 1000
    });
    expect(second.processed).toBe(0);
    expect(calls.intents.length).toBe(callsBefore);
    expect(syncCalls).toBe(1);
  });

  it("reports stale state as a conflict, preserves evidence, and recovers by requeueing with a fresh version", async () => {
    const db = await setupDb();
    const op = await enqueueStageOp(db, { expectedVersion: 2 });
    let stale = true;
    const { api, calls } = makeApi({
      sync(commands) {
        if (stale) {
          return {
            results: commands.map((c) => ({
              commandId: c.commandId,
              ticketId: c.ticketId,
              outcome: "CONFLICT",
              httpStatus: 409,
              errorCode: "STALE_VERSION",
              message: "Ticket was modified by another request.",
              preserveLocalPayload: true,
              canonical: { entityId: c.ticketId, version: 5, status: "IN_PROGRESS" }
            }))
          };
        }
        return {
          results: commands.map((c) => ({
            commandId: c.commandId,
            ticketId: c.ticketId,
            outcome: "ACCEPTED",
            httpStatus: 200,
            entity: { version: c.expectedVersion + 1, status: "IN_PROGRESS" }
          }))
        };
      }
    });
    const conflictSummary = await synchronizeQueue({ db, api, ownerUserId: "user-1" });
    expect(conflictSummary.conflicts).toBe(1);
    expect(conflictSummary.needsReview).toBe(1);
    const conflicted = await getOperation(db, op.operationId);
    expect(conflicted.syncState).toBe(SYNC_STATES.REVIEW);
    expect(conflicted.lastError.code).toBe("STALE_VERSION");
    expect(conflicted.conflict).toEqual({ entityId: "ticket-1", version: 5, status: "IN_PROGRESS" });
    expect((await getLocalEvidence(db, op.localId)).uploadState).toBe(UPLOAD_STATES.UPLOADED_VERIFIED);

    // Automatic sync does not overwrite newer server data or retry the conflict endlessly.
    const noAuto = await synchronizeQueue({ db, api, ownerUserId: "user-1", now: () => Date.now() + 3600000 });
    expect(noAuto.processed).toBe(0);
    expect(calls.syncBatches).toHaveLength(1);

    const newOpId = crypto.randomUUID();
    await reconcileOperation(db, op.operationId, { newOperationId: newOpId, expectedVersion: 5 });
    const oldOp = await getOperation(db, op.operationId);
    const newOp = await getOperation(db, newOpId);
    expect(oldOp.syncState).toBe(SYNC_STATES.REVIEW);
    expect(newOp.syncState).toBe(SYNC_STATES.WAITING);
    expect(newOp.supersedesOperationId).toBe(op.operationId);
    expect(newOp.evidenceIds).toEqual([op.localId]);
    expect(newOp.expectedVersion).toBe(5);

    stale = false;
    const recovered = await synchronizeQueue({ db, api, ownerUserId: "user-1" });
    expect(recovered.accepted).toBe(1);
    expect(calls.syncBatches[1][0].commandId).toBe(newOpId);
    expect(calls.syncBatches[1][0].commandId).not.toBe(op.operationId);
    expect(calls.intents).toHaveLength(1); // already verified evidence is not re-uploaded
    expect((await getOperation(db, newOpId)).syncState).toBe(SYNC_STATES.SYNCED);
    expect((await getOperation(db, op.operationId)).syncState).toBe(SYNC_STATES.REVIEW);
    const ev = await getLocalEvidence(db, op.localId);
    expect(ev.commandAccepted).toBe(true);
    expect(await ev.blob.text()).toBe(`synthetic-${op.operationId}`);
  });

  it("preserves missing local files in review and respects per-ticket dependencies", async () => {
    const db = await setupDb();
    const first = await enqueueStageOp(db, { ticketId: "ticket-order", expectedVersion: 2, stageCode: "PREPARE" });
    const second = await enqueueStageOp(db, { ticketId: "ticket-order", expectedVersion: 3, stageCode: "ARRIVE_CHECK" });
    const { updateLocalEvidence } = await import("../public/js/offline-store.js");
    await updateLocalEvidence(db, first.localId, { blob: null });
    const { api, calls } = makeApi();
    const summary = await synchronizeQueue({ db, api, ownerUserId: "user-1" });
    expect(summary.needsReview).toBe(1);
    expect(summary.skipped).toBe(1);
    expect(calls.syncBatches).toHaveLength(0);
    const firstOp = await getOperation(db, first.operationId);
    expect(firstOp.syncState).toBe(SYNC_STATES.REVIEW);
    expect(firstOp.lastError.code).toBe("OFFLINE_EVIDENCE_MISSING");
    expect(firstOp.lastError.message).toMatch(/missing/i);
    const secondOp = await getOperation(db, second.operationId);
    expect(secondOp.syncState).toBe(SYNC_STATES.WAITING);
    expect((await getLocalEvidence(db, first.localId))).toBeTruthy();
    expect((await getLocalEvidence(db, first.localId)).localEvidenceId).toBe(first.localId);
  });

  it("submits at most 10 commands per sync request and processes the rest on the next run", async () => {
    const db = await setupDb();
    const ops = [];
    for (let i = 0; i < 11; i++) {
      ops.push(await enqueueStageOp(db, { ticketId: `ticket-batch-${i}`, expectedVersion: 2, withEvidence: false }));
    }
    const { api, calls } = makeApi();
    const first = await synchronizeQueue({ db, api, ownerUserId: "user-1" });
    expect(first.accepted).toBe(10);
    expect(calls.syncBatches).toHaveLength(1);
    expect(calls.syncBatches[0]).toHaveLength(10);
    const remaining = (await listOperationsForOwner(db, "user-1")).filter(
      (o) => o.syncState === SYNC_STATES.WAITING
    );
    expect(remaining).toHaveLength(1);
    const second = await synchronizeQueue({ db, api, ownerUserId: "user-1" });
    expect(second.accepted).toBe(1);
    expect(calls.syncBatches).toHaveLength(2);
    expect(calls.syncBatches[1]).toHaveLength(1);
    const all = await listOperationsForOwner(db, "user-1");
    expect(all.every((o) => o.syncState === SYNC_STATES.SYNCED)).toBe(true);
  });

  it("recovers an interrupted SYNCING operation with the same ID and supports queued Pending/Completion commands", async () => {
    const db = await setupDb();
    const pendingOp = await enqueueStageOp(db, {
      ticketId: "ticket-pending",
      commandType: "SUBMIT_PENDING",
      withEvidence: false
    });
    const { updateOperation } = await import("../public/js/offline-store.js");
    await updateOperation(db, pendingOp.operationId, { syncState: SYNC_STATES.SYNCING });
    const completionOp = await enqueueStageOp(db, {
      ticketId: "ticket-completion",
      commandType: "SUBMIT_COMPLETION",
      withEvidence: false
    });
    const { api } = makeApi({
      sync(commands) {
        return {
          results: commands.map((c) => ({
            commandId: c.commandId,
            ticketId: c.ticketId,
            outcome: "ACCEPTED",
            httpStatus: 200,
            entity: {
              version: c.expectedVersion + 1,
              status: c.commandType === "SUBMIT_PENDING" ? "PENDING" : "AWAITING_VERIFICATION"
            }
          }))
        };
      }
    });
    const summary = await synchronizeQueue({ db, api, ownerUserId: "user-1" });
    expect(summary.accepted).toBe(2);
    const p = await getOperation(db, pendingOp.operationId);
    expect(p.syncState).toBe(SYNC_STATES.SYNCED);
    expect(p.serverResult.status).toBe("PENDING");
    expect(p.attempts).toBe(0);
    const c = await getOperation(db, completionOp.operationId);
    expect(c.syncState).toBe(SYNC_STATES.SYNCED);
    expect(c.serverResult.status).toBe("AWAITING_VERIFICATION");
  });

  it("rejects offline-only eligibility: unsupported command types reach the server only as explicit online-only rejections", async () => {
    const db = await setupDb();
    const op = await enqueueStageOp(db, {
      ticketId: "ticket-create",
      commandType: "CREATE_TICKET",
      withEvidence: false
    });
    const { api, calls } = makeApi({
      sync(commands) {
        return {
          results: commands.map((c) => ({
            commandId: c.commandId,
            ticketId: c.ticketId,
            outcome: "REJECTED",
            httpStatus: 403,
            errorCode: "OFFLINE_OPERATION_FORBIDDEN",
            message: "This operation is online-only and cannot be executed through offline synchronization.",
            retryable: false,
            preserveLocalPayload: true
          }))
        };
      }
    });
    const summary = await synchronizeQueue({ db, api, ownerUserId: "user-1" });
    expect(summary.needsReview).toBe(1);
    expect(calls.syncBatches[0][0].commandId).toBe(op.operationId);
    const finalOp = await getOperation(db, op.operationId);
    expect(finalOp.syncState).toBe(SYNC_STATES.REVIEW);
    expect(finalOp.lastError.code).toBe("OFFLINE_OPERATION_FORBIDDEN");
  });
});
