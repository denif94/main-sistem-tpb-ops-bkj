import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import {
  SYNC_STATES,
  UPLOAD_STATES,
  closeOfflineDatabase,
  enqueueOperation,
  getLocalEvidence,
  getOperation,
  listEvidenceForOwner,
  listOperationsForOwner,
  markEvidenceUploaded,
  openOfflineDatabase,
  sha256HexBytes,
  updateLocalEvidence,
  verifyLocalEvidenceFile
} from "../public/js/offline-store.js";

async function makeEvidenceBlob(text, mediaType = "image/jpeg") {
  const bytes = new TextEncoder().encode(text);
  const blob = new Blob([bytes], { type: mediaType });
  const sha256 = await sha256HexBytes(bytes);
  return { blob, sha256, byteSize: bytes.length };
}

function makeOperation(overrides = {}) {
  return {
    ownerUserId: "user-1",
    operationId: crypto.randomUUID(),
    ticketId: "ticket-1",
    ticketRef: "TCK-001",
    commandType: "COMPLETE_WORK_STAGE",
    expectedVersion: 2,
    payload: {
      stageCode: "PREPARE",
      outcomeCode: "PREPARED",
      checklist: { scopeConfirmed: true, toolsOrSourceReady: true, readinessChecked: true },
      evidenceAttachmentIds: ["lev-placeholder"]
    },
    evidenceItems: [],
    ...overrides
  };
}

async function setupDb(name) {
  const factory = new IDBFactory();
  const db = await openOfflineDatabase({ name, indexedDBFactory: factory });
  return { factory, db, name };
}

describe("Task 05 Local Offline Store (IndexedDB)", () => {
  it("persists queued operations and photo blobs across refresh and browser restart, with owner isolation", async () => {
    const { factory, db, name } = await setupDb(`offline-persist-${crypto.randomUUID()}`);
    const { blob, sha256, byteSize } = await makeEvidenceBlob("persisted-photo-bytes");
    const localId = `lev_${crypto.randomUUID()}`;
    const op = makeOperation({
      payload: { stageCode: "PREPARE", outcomeCode: "PREPARED", evidenceAttachmentIds: [localId] },
      evidenceItems: [
        {
          localEvidenceId: localId,
          blob,
          sha256,
          byteSize,
          workflowStage: "PREPARE",
          category: "PREPARATION_CONTEXT",
          mediaType: "image/jpeg",
          capturedAt: Date.now(),
          source: "CAMERA",
          fileName: "photo.jpg"
        }
      ]
    });
    await enqueueOperation(db, op);
    closeOfflineDatabase(db);

    // Simulates page refresh / browser restart: same persistent IndexedDB factory, new connection.
    const reopened = await openOfflineDatabase({ name, indexedDBFactory: factory });
    const ops = await listOperationsForOwner(reopened, "user-1");
    expect(ops).toHaveLength(1);
    expect(ops[0].operationId).toBe(op.operationId);
    expect(ops[0].syncState).toBe(SYNC_STATES.WAITING);
    expect(ops[0].evidenceIds).toEqual([localId]);
    expect(await listOperationsForOwner(reopened, "user-2")).toHaveLength(0);

    const evidence = await getLocalEvidence(reopened, localId);
    expect(evidence.blob).toBeInstanceOf(Blob);
    expect(await evidence.blob.text()).toBe("persisted-photo-bytes");
    expect(evidence.uploadState).toBe(UPLOAD_STATES.LOCAL_ONLY);
    expect(evidence.commandAccepted).toBe(false);
    await expect(verifyLocalEvidenceFile(evidence)).resolves.toBe(sha256);
    expect((await listEvidenceForOwner(reopened, "user-1"))).toHaveLength(1);
    closeOfflineDatabase(reopened);
  });

  it("handles storage quota errors atomically without leaving partial records and keeps recovery guidance", async () => {
    const { db } = await setupDb(`offline-quota-${crypto.randomUUID()}`);
    const { blob, sha256, byteSize } = await makeEvidenceBlob("quota-photo");
    const realTransaction = db.transaction.bind(db);
    db.transaction = (stores, mode) => {
      if (mode !== "readwrite") return realTransaction(stores, mode);
      const quotaError = new Error("The quota has been exceeded.");
      quotaError.name = "QuotaExceededError";
      const fakeTx = {
        oncomplete: null,
        onabort: null,
        onerror: null,
        objectStore() {
          return {
            add() {
              throw quotaError;
            }
          };
        },
        abort() {
          this.onabort?.();
        }
      };
      return fakeTx;
    };
    const localId = `lev_${crypto.randomUUID()}`;
    const op = makeOperation({
      payload: { stageCode: "PREPARE", evidenceAttachmentIds: [localId] },
      evidenceItems: [
        {
          localEvidenceId: localId,
          blob,
          sha256,
          byteSize,
          workflowStage: "PREPARE",
          category: "PREPARATION_CONTEXT",
          mediaType: "image/jpeg",
          capturedAt: Date.now()
        }
      ]
    });
    await expect(enqueueOperation(db, op)).rejects.toMatchObject({
      code: "OFFLINE_STORAGE_QUOTA_EXCEEDED"
    });
    try {
      await enqueueOperation(db, op);
    } catch (err) {
      expect(err.message).toMatch(/Free device space/i);
      expect(err.message).toMatch(/not deleted/i);
    }
    db.transaction = realTransaction;
    expect(await listOperationsForOwner(db, "user-1")).toHaveLength(0);
    expect(await listEvidenceForOwner(db, "user-1")).toHaveLength(0);
  });

  it("detects missing and corrupted local evidence files and never marks them as verified", async () => {
    const { db } = await setupDb(`offline-integrity-${crypto.randomUUID()}`);
    const { blob, sha256, byteSize } = await makeEvidenceBlob("original-photo-bytes");
    const localId = `lev_${crypto.randomUUID()}`;
    const op = makeOperation({
      payload: { stageCode: "PREPARE", evidenceAttachmentIds: [localId] },
      evidenceItems: [
        {
          localEvidenceId: localId,
          blob,
          sha256,
          byteSize,
          workflowStage: "PREPARE",
          category: "PREPARATION_CONTEXT",
          mediaType: "image/jpeg",
          capturedAt: Date.now()
        }
      ]
    });
    await enqueueOperation(db, op);

    const missing = await updateLocalEvidence(db, localId, { blob: null });
    await expect(verifyLocalEvidenceFile(missing)).rejects.toMatchObject({ code: "OFFLINE_EVIDENCE_MISSING" });

    const tamperedBlob = new Blob([new TextEncoder().encode("tampered-photo-bytes")], { type: "image/jpeg" });
    const corrupted = await updateLocalEvidence(db, localId, { blob: tamperedBlob });
    await expect(verifyLocalEvidenceFile(corrupted)).rejects.toMatchObject({ code: "OFFLINE_EVIDENCE_CORRUPTED" });

    // Upload verification requires the exact server hash and sets separate upload/acceptance flags.
    await expect(
      markEvidenceUploaded(db, localId, { attachmentId: "att-1", serverSha256: "0".repeat(64) })
    ).rejects.toMatchObject({ code: "OFFLINE_EVIDENCE_INTEGRITY_MISMATCH" });
    const uploaded = await markEvidenceUploaded(db, localId, { attachmentId: "att-1", serverSha256: sha256 });
    expect(uploaded.uploadState).toBe(UPLOAD_STATES.UPLOADED_VERIFIED);
    expect(uploaded.serverAttachmentId).toBe("att-1");
    expect(uploaded.commandAccepted).toBe(false);
    expect((await getOperation(db, op.operationId)).syncState).toBe(SYNC_STATES.WAITING);
  });
});
