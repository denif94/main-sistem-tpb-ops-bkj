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
  purgeVerifiedEvidence,
  reconcileConflict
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


function createLegacyV1Database(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      const commands = db.createObjectStore("commands", { keyPath: "commandId" });
      commands.createIndex("bySyncState", "syncState", { unique: false });
      commands.createIndex("byTicketId", "ticketId", { unique: false });
      const evidence = db.createObjectStore("evidence", { keyPath: "localId" });
      evidence.createIndex("byCommandId", "commandId", { unique: false });
      evidence.createIndex("byUploadState", "uploadState", { unique: false });
      commands.add({
        commandId: "legacy-command",
        ticketId: "legacy-ticket",
        commandType: "SUBMIT_WORK",
        expectedVersion: 1,
        payloadSha256: "a".repeat(64),
        payload: { result: "queued before upgrade" },
        evidenceIds: ["legacy-photo"],
        createdAt: 5,
        syncState: "READY",
        conflictResponse: null
      });
      evidence.add({
        localId: "legacy-photo",
        ticketId: "legacy-ticket",
        commandId: "legacy-command",
        sha256: "b".repeat(64),
        blob: new Blob(["legacy-evidence"]),
        uploadState: "LOCAL_ONLY",
        commandAcked: false
      });
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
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
  it("migrates a version-1 offline database to version 2 without losing queued commands or evidence", async () => {
    closeOfflineStore(db);
    await deleteDatabase(dbName);
    await createLegacyV1Database(dbName);

    db = await openOfflineStore(dbName);
    expect(db.version).toBe(3);

    const command = await getCommand(db, "legacy-command");
    const evidence = await getEvidence(db, "legacy-photo");
    expect(command.syncState).toBe("READY");
    expect(command.payload.result).toBe("queued before upgrade");
    expect(await evidence.blob.text()).toBe("legacy-evidence");

    const page = await listReadyCommands(db, { limit: 10 });
    expect(page.items.map(item => item.commandId)).toEqual(["legacy-command"]);
    expect(page.hasMore).toBe(false);
  });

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
      currentStatus: "IN_PROGRESS",
      customerName: "CONFIDENTIAL CUSTOMER",
      debugPayload: { privateNote: "must not persist" }
    };

    await markCommandConflict(db, "cmd-conflict", conflict);
    expect((await listReadyCommands(db)).items).toHaveLength(0);
    expect((await getCommand(db, "cmd-conflict")).syncState).toBe("CONFLICT");
    expect((await getCommand(db, "cmd-conflict")).conflictResponse).toEqual({
      ok: false, code: "STALE_VERSION", currentVersion: 4, currentStatus: "IN_PROGRESS"
    });
    expect(JSON.stringify(await getCommand(db, "cmd-conflict"))).not.toContain("CONFIDENTIAL CUSTOMER");
    expect(JSON.stringify(await getCommand(db, "cmd-conflict"))).not.toContain("must not persist");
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
      version: 4,
      customerName: "CONFIDENTIAL CUSTOMER",
      privateNotes: "must not persist"
    });

    expect(await getCommand(db, "cmd-accepted")).toBeUndefined();
    const evidence = await getEvidence(db, "photo-accepted");
    expect(evidence.commandAcked).toBe(true);
    expect(evidence.uploadState).toBe("LOCAL_ONLY");
    expect(evidence.commandResponse).toEqual({
      ok: true, ticketId: "ticket-accepted", version: 4
    });
    expect(JSON.stringify(evidence.commandResponse)).not.toContain("CONFIDENTIAL CUSTOMER");
    expect(JSON.stringify(evidence.commandResponse)).not.toContain("must not persist");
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


  it("maps an injected quota failure and rolls back command plus evidence without corrupting the store", async () => {
    const originalAdd = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function(value, key) {
      if (this.name === "evidence") {
        throw new DOMException("Synthetic browser quota exhaustion", "QuotaExceededError");
      }
      return originalAdd.call(this, value, key);
    };
    try {
      await expect(enqueueCommand(db, packet(
        "cmd-quota-failure", "ticket-quota-failure", "photo-quota-failure", 50
      ))).rejects.toThrow("OFFLINE_STORAGE_QUOTA_EXCEEDED");
    } finally {
      IDBObjectStore.prototype.add = originalAdd;
    }

    expect(await getCommand(db, "cmd-quota-failure")).toBeUndefined();
    expect(await getEvidence(db, "photo-quota-failure")).toBeUndefined();

    await enqueueCommand(db, packet("cmd-after-quota", "ticket-after-quota", "photo-after-quota", 51));
    expect((await getCommand(db, "cmd-after-quota")).syncState).toBe("READY");
    expect((await getEvidence(db, "photo-after-quota")).commandId).toBe("cmd-after-quota");
  });



  it("recovers cleanly after an interrupted IndexedDB write and database reopen", async () => {
    const originalAdd = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function(value, key) {
      if (this.name === "evidence") {
        throw new DOMException("Synthetic interrupted write", "AbortError");
      }
      return originalAdd.call(this, value, key);
    };
    try {
      await expect(enqueueCommand(db, packet(
        "cmd-interrupted", "ticket-interrupted", "photo-interrupted", 60
      ))).rejects.toThrow("OFFLINE_STORAGE_TRANSACTION_ABORTED");
    } finally {
      IDBObjectStore.prototype.add = originalAdd;
    }

    expect(await getCommand(db, "cmd-interrupted")).toBeUndefined();
    expect(await getEvidence(db, "photo-interrupted")).toBeUndefined();
    closeOfflineStore(db);
    db = await openOfflineStore(dbName);
    expect(await getCommand(db, "cmd-interrupted")).toBeUndefined();
    expect(await getEvidence(db, "photo-interrupted")).toBeUndefined();

    await enqueueCommand(db, packet("cmd-after-interruption", "ticket-after-interruption", "photo-after-interruption", 61));
    expect((await getCommand(db, "cmd-after-interruption")).syncState).toBe("READY");
  });


  it("rolls back the whole local enqueue when an evidence key collides", async () => {
    await enqueueCommand(db, packet("cmd-original", "ticket-original", "photo-duplicate"));
    await expect(
      enqueueCommand(db, packet("cmd-should-rollback", "ticket-second", "photo-duplicate", 2))
    ).rejects.toBeTruthy();

    expect(await getCommand(db, "cmd-should-rollback")).toBeUndefined();
    expect((await getEvidence(db, "photo-duplicate")).commandId).toBe("cmd-original");
  });

  it("reconciles a conflict with a new command ID while reusing the same local evidence Blob", async () => {
    const oldCommandId = "cmd-before-reconcile";
    const newCommandId = "cmd-after-reconcile";
    await enqueueCommand(db, packet(oldCommandId, "ticket-reconcile", "photo-reconcile"));
    await markCommandConflict(db, oldCommandId, {
      ok: false, code: "STALE_VERSION", currentVersion: 4
    });

    await reconcileConflict(db, oldCommandId, {
      commandId: newCommandId,
      ticketId: "ticket-reconcile",
      commandType: "SUBMIT_WORK_RECONCILED",
      expectedVersion: 4,
      payloadSha256: "c".repeat(64),
      payload: { result: "reconciled after refresh" },
      createdAt: 2
    });

    const oldCommand = await getCommand(db, oldCommandId);
    const newCommand = await getCommand(db, newCommandId);
    const evidence = await getEvidence(db, "photo-reconcile");
    expect(oldCommand.syncState).toBe("CONFLICT");
    expect(newCommand.syncState).toBe("READY");
    expect(newCommand.supersedesCommandId).toBe(oldCommandId);
    expect(newCommand.evidenceIds).toEqual(["photo-reconcile"]);
    expect(evidence.commandId).toBe(oldCommandId);
    expect(await evidence.blob.text()).toBe("synthetic-image-bytes");

    await acknowledgeAcceptedCommand(db, newCommandId, {
      ok: true, ticketId: "ticket-reconcile", version: 5
    });
    expect(await getCommand(db, newCommandId)).toBeUndefined();
    expect((await getEvidence(db, "photo-reconcile")).commandAcked).toBe(true);
    expect((await getCommand(db, oldCommandId)).syncState).toBe("CONFLICT");
  });

  it("serializes duplicate command enqueue attempts from two database connections", async () => {
    const secondConnection = await openOfflineStore(dbName);
    const samePacket = packet("cmd-two-tabs", "ticket-two-tabs", "photo-two-tabs");
    const outcomes = await Promise.allSettled([
      enqueueCommand(db, samePacket),
      enqueueCommand(secondConnection, samePacket)
    ]);
    closeOfflineStore(secondConnection);

    expect(outcomes.filter(item => item.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter(item => item.status === "rejected")).toHaveLength(1);
    expect((await getCommand(db, "cmd-two-tabs")).syncState).toBe("READY");
    expect((await getEvidence(db, "photo-two-tabs")).commandId).toBe("cmd-two-tabs");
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
    expect((await listReadyCommands(db)).items.map(item => item.commandId)).toEqual([]);
    expect(await getEvidence(db, "photo-a")).not.toBeUndefined();
    expect(await getEvidence(db, "photo-b")).not.toBeUndefined();
  });

  it("pages a large READY outbox in stable bounded keyset batches", async () => {
    const ids = ["cmd-page-e", "cmd-page-a", "cmd-page-d", "cmd-page-b", "cmd-page-c"];
    for (const id of ids) {
      await enqueueCommand(db, packet(id, "ticket-" + id, "photo-" + id, 100));
    }

    const first = await listReadyCommands(db, { limit: 2 });
    expect(first.items.map(item => item.commandId)).toEqual(["cmd-page-a", "cmd-page-b"]);
    expect(first.hasMore).toBe(true);
    expect(first.nextCursor).toEqual({ createdAt: 100, commandId: "cmd-page-b" });

    const second = await listReadyCommands(db, { limit: 2, after: first.nextCursor });
    expect(second.items.map(item => item.commandId)).toEqual(["cmd-page-c", "cmd-page-d"]);
    expect(second.hasMore).toBe(true);

    const third = await listReadyCommands(db, { limit: 2, after: second.nextCursor });
    expect(third.items.map(item => item.commandId)).toEqual(["cmd-page-e"]);
    expect(third.hasMore).toBe(false);
    expect(third.nextCursor).toBeNull();

    await expect(listReadyCommands(db, { limit: 0 })).rejects.toThrow("PAGE_LIMIT_MUST_BE_1_TO_100");
    await expect(listReadyCommands(db, { after: { createdAt: -1, commandId: "x" } }))
      .rejects.toThrow("INVALID_PAGE_CURSOR");
  });

});
