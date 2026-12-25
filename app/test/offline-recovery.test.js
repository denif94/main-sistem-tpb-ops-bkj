import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import {
  SYNC_STATES,
  UPLOAD_STATES,
  enqueueOperation,
  getLocalEvidence,
  getOperation,
  openOfflineDatabase,
  requeueAuthReviewOperation,
  sha256HexBytes,
  updateOperation
} from "../public/js/offline-store.js";
import { synchronizeQueue } from "../public/js/sync-engine.js";

function apiError(status, code) {
  const err = new Error("Synthetic error");
  err.status = status;
  err.code = code;
  return err;
}

describe("Task 06 Offline Recovery After Expired Session", () => {
  it("preserves local work on 401 and retries the same operation ID after sign-in", async () => {
    const factory = new IDBFactory();
    const db = await openOfflineDatabase({ name: `task06-auth-retry-${crypto.randomUUID()}`, indexedDBFactory: factory });
    const ownerUserId = "synthetic-tech-auth";
    const operationId = crypto.randomUUID();
    const bytes = new TextEncoder().encode("synthetic-offline-photo-auth-retry");
    const sha256 = await sha256HexBytes(bytes);
    const blob = new Blob([bytes], { type: "image/jpeg" });
    await enqueueOperation(db, {
      ownerUserId,
      operationId,
      ticketId: "ticket-auth-1",
      ticketRef: "TPB-TKT-2026-000001",
      commandType: "COMPLETE_WORK_STAGE",
      expectedVersion: 3,
      payload: { stageCode: "PREPARE", outcomeCode: "PREPARED", checklist: {}, evidenceAttachmentIds: ["lev-auth-1"] },
      evidenceItems: [
        {
          localEvidenceId: "lev-auth-1",
          blob,
          sha256,
          byteSize: bytes.length,
          workflowStage: "PREPARE",
          category: "PREPARATION_CONTEXT",
          mediaType: "image/jpeg",
          capturedAt: Date.now(),
          source: "CAMERA",
          fileName: "prepare.jpg"
        }
      ]
    });

    const seenBatches = [];
    let sessionExpired = true;
    const api = {
      async createAttachmentUploadIntent() {
        return { data: { attachmentId: "att-auth-1", uploadState: "UPLOAD_AUTHORIZED" } };
      },
      async uploadAttachmentContent() {
        return { data: { attachmentId: "att-auth-1", uploadState: "UPLOADED" } };
      },
      async confirmAttachment() {
        return { data: { attachmentId: "att-auth-1", uploadState: "VERIFIED" } };
      },
      async syncCommands(commands) {
        seenBatches.push(commands);
        if (sessionExpired) throw apiError(401, "UNAUTHENTICATED");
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

    const first = await synchronizeQueue({ db, api, ownerUserId, online: true });
    expect(first.authRequired).toBe(true);
    expect(first.needsReview).toBe(1);
    const waiting = await getOperation(db, operationId);
    expect(waiting.syncState).toBe(SYNC_STATES.REVIEW);
    expect(waiting.lastError.code).toBe("UNAUTHENTICATED");
    expect(waiting.lastError.httpStatus).toBe(401);
    const uploadedEvidence = await getLocalEvidence(db, "lev-auth-1");
    expect(uploadedEvidence.uploadState).toBe(UPLOAD_STATES.UPLOADED_VERIFIED);
    expect(uploadedEvidence.commandAccepted).toBe(false);
    expect(uploadedEvidence.blob).toBeTruthy();

    // Manual retry is limited to authentication-review operations.
    await updateOperation(db, operationId, {
      lastError: { code: "STALE_VERSION", message: "Synthetic conflict", httpStatus: 409 },
      updatedAt: Date.now()
    });
    await expect(requeueAuthReviewOperation(db, operationId)).rejects.toMatchObject({
      code: "OFFLINE_OPERATION_NOT_AUTH_REVIEW"
    });
    await updateOperation(db, operationId, {
      lastError: { code: "UNAUTHENTICATED", message: "Session expired.", httpStatus: 401 },
      updatedAt: Date.now()
    });

    sessionExpired = false;
    const requeued = await requeueAuthReviewOperation(db, operationId);
    expect(requeued.operationId).toBe(operationId);
    expect(requeued.syncState).toBe(SYNC_STATES.WAITING);
    expect(requeued.lastError).toBeNull();
    expect(requeued.syncState).toBe(SYNC_STATES.WAITING);

    const second = await synchronizeQueue({ db, api, ownerUserId, online: true });
    expect(second.authRequired).toBeFalsy();
    expect(second.accepted).toBe(1);
    expect(seenBatches).toHaveLength(2);
    expect(seenBatches[1][0].commandId).toBe(operationId);
    const completed = await getOperation(db, operationId);
    expect(completed.syncState).toBe(SYNC_STATES.SYNCED);
    const acceptedEvidence = await getLocalEvidence(db, "lev-auth-1");
    expect(acceptedEvidence.commandAccepted).toBe(true);
    expect(acceptedEvidence.commandAcceptedVersion).toBe(4);

    await expect(requeueAuthReviewOperation(db, operationId)).rejects.toMatchObject({
      code: "OFFLINE_OPERATION_NOT_REVIEW"
    });
    db.close();
  });
});
