import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acknowledgeAcceptedCommand,
  closeOfflineStore,
  enqueueCommand,
  getCommand,
  getEvidence,
  listReadyCommands,
  markCommandConflict,
  markEvidenceVerified,
  openOfflineStore,
  purgeVerifiedEvidence
} from "../offline/outbox-store.js";

let db;
let dbName;
let serial = 0;

function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Database deletion blocked"));
  });
}

function packet(commandId, ticketId, evidenceId, createdAt = 1) {
  return {
    commandId,
    ticketId,
    commandType: "SUBMIT_WORK",
    expectedVersion: 3,
    payloadSha256: "a".repeat(64),
    payload: { result: "work complete" },
    createdAt,
    evidence: [{
      localId: evidenceId,
      sha256: "b".repeat(64),
      fileName: "evidence.jpg",
      mediaType: "image/jpeg",
      blob: new Blob(["synthetic-image-bytes"], { type: "image/jpeg" })
    }]
  };
}

beforeEach(async () => {
  dbName = `pttpb-offline-test-${++serial}`;
  db = await openOfflineStore(dbName);
});

afterEach(async () => {
  if (db) closeOfflineStore(db);
  await deleteDatabase(dbName);
});

describe("PT TPB browser-local IndexedDB outbox prototype", () => {
  it("persists command payload and evidence bytes after closing and reopening the database", async () => {
    await enqueueCommand(db, packet("cmd-persist", "ticket-persist", "photo-persist", 10));
    closeOfflineStore(db);
    db = await openOfflineStore(dbName);

    const storedCommand = await getCommand(db, "cmd-persist");
    const storedEvidence = await getEvidence(db, "photo-persist");
    expect(storedCommand.syncState).toBe("READY");
    expect(storedCommand.expectedVersion).toBe(3);
    expect(storedEvidence.commandId).toBe("cmd-persist");
    expect(storedEvidence.blob).toBeInstanceOf(Blob);
    expect(await storedEvidence.blob.text()).toBe("synthetic-image-bytes");
  });

  it("marks a stale command terminal without removing its packet or evidence", async () => {
    await enqueueCommand(db, packet("cmd-conflict", "ticket-conflict", "photo-conflict"));
    const conflict = {
      ok: false,
      code: "STALE_VERSION",
      currentVersion: 4,
      currentStatus: "IN_PROGRESS"
    };

    await markCommandConflict(db, "cmd-conflict", conflict);
    expect(await listReadyCommands(db)).toHaveLength(0);
    expect((await getCommand(db, "cmd-conflict")).syncState).toBe("CONFLICT");
    expect((await getCommand(db, "cmd-conflict")).conflictResponse).toEqual(conflict);
    expect(await (await getEvidence(db, "photo-conflict")).blob.text()).toBe("synthetic-image-bytes");

    await markCommandConflict(db, "cmd-conflict", conflict);
    await expect(markCommandConflict(db, "cmd-conflict", {
      ...conflict, currentVersion: 5
    })).rejects.toThrow("CONFLICT_ALREADY_FINAL");
    expect(await getEvidence(db, "photo-conflict")).not.toBeUndefined();
  });

  it("keeps evidence after command acknowledgement until server-side attachment verification", async () => {
    await enqueueCommand(db, packet("cmd-accepted", "ticket-accepted", "photo-accepted"));
    await acknowledgeAcceptedCommand(db, "cmd-accepted", {
      ok: true,
      ticketId: "ticket-accepted",
      version: 4
    });

    expect(await getCommand(db, "cmd-accepted")).toBeUndefined();
    const evidence = await getEvidence(db, "photo-accepted");
    expect(evidence.commandAcked).toBe(true);
    expect(evidence.uploadState).toBe("LOCAL_ONLY");
    await expect(purgeVerifiedEvidence(db, "photo-accepted")).rejects.toThrow("EVIDENCE_NOT_VERIFIED");

    await expect(markEvidenceVerified(db, "photo-accepted", {
      objectKey: "ticket-accepted/photo-accepted",
      serverSha256: "c".repeat(64)
    })).rejects.toThrow("EVIDENCE_INTEGRITY_MISMATCH");

    await markEvidenceVerified(db, "photo-accepted", {
      objectKey: "ticket-accepted/photo-accepted",
      serverSha256: "b".repeat(64)
    });
    expect(await purgeVerifiedEvidence(db, "photo-accepted")).toBe(true);
    expect(await getEvidence(db, "photo-accepted")).toBeUndefined();
  });

  it("rolls back the whole local enqueue when an evidence key collides", async () => {
    await enqueueCommand(db, packet("cmd-original", "ticket-original", "photo-duplicate"));
    await expect(
      enqueueCommand(db, packet("cmd-should-rollback", "ticket-second", "photo-duplicate", 2))
    ).rejects.toBeTruthy();

    expect(await getCommand(db, "cmd-should-rollback")).toBeUndefined();
    expect((await getEvidence(db, "photo-duplicate")).commandId).toBe("cmd-original");
  });

  it("keeps per-Ticket sync outcomes independent and excludes conflicts from the ready queue", async () => {
    await enqueueCommand(db, packet("cmd-ticket-a", "ticket-a", "photo-a", 1));
    await enqueueCommand(db, packet("cmd-ticket-b", "ticket-b", "photo-b", 2));

    await acknowledgeAcceptedCommand(db, "cmd-ticket-a", {
      ok: true, ticketId: "ticket-a", version: 4
    });
    await markCommandConflict(db, "cmd-ticket-b", {
      ok: false, code: "STALE_VERSION", currentVersion: 4
    });

    expect(await getCommand(db, "cmd-ticket-a")).toBeUndefined();
    expect((await getCommand(db, "cmd-ticket-b")).syncState).toBe("CONFLICT");
    expect((await listReadyCommands(db)).map(item => item.commandId)).toEqual([]);
    expect(await getEvidence(db, "photo-a")).not.toBeUndefined();
    expect(await getEvidence(db, "photo-b")).not.toBeUndefined();
  });
});
