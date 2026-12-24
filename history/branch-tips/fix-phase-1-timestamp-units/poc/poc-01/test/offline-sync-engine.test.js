import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeOfflineStore, enqueueCommand, getCommand, getEvidence, listReadyCommands, openOfflineStore } from "../offline/outbox-store.js";
import {
  createOfflineEncryptionKey,
  decryptStoredAcknowledgement,
  decryptStoredConflictResponse,
  decryptStoredRejectionResponse,
  encryptOfflinePacket
} from "../offline/secure-outbox.js";
import { syncReadyCommands } from "../offline/sync-engine.js";

let db;
let dbName;
let key;
let serial = 0;

async function queueCommand(commandId, ticketId, createdAt) {
  const packet = await encryptOfflinePacket({
    commandId,
    ticketId,
    commandType: "SAVE_WORK_PACKET",
    expectedVersion: 4,
    payloadSha256: "a".repeat(64),
    payload: { finding: "synthetic finding for " + ticketId },
    createdAt,
    evidence: [{
      localId: "photo-" + commandId,
      sha256: "b".repeat(64),
      fileName: "synthetic.jpg",
      mediaType: "image/jpeg",
      blob: new Blob(["synthetic evidence " + ticketId], { type: "image/jpeg" })
    }]
  }, key);
  await enqueueCommand(db, packet);
}

beforeEach(async () => {
  dbName = `pttpb-sync-engine-${++serial}`;
  db = await openOfflineStore(dbName);
  key = await createOfflineEncryptionKey();
});

afterEach(async () => {
  if (db) closeOfflineStore(db);
  await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(dbName);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
  });
});

describe("PT TPB local offline sync coordinator", () => {
  it("rejects a client batch limit above the Worker maximum of 10", async () => {
    let transportCalled = false;
    const transport = { async submitCommands() { transportCalled = true; return []; } };
    await expect(syncReadyCommands({ db, key, transport, batchSize: 11 }))
      .rejects.toThrow("SYNC_BATCH_SIZE_MUST_BE_1_TO_10");
    expect(transportCalled).toBe(false);
  });

  it("isolates ACCEPTED, CONFLICT, and REJECTED outcomes per Ticket and encrypts stored responses", async () => {
    await queueCommand("cmd-accepted", "ticket-a", 1);
    await queueCommand("cmd-conflict", "ticket-b", 2);
    await queueCommand("cmd-rejected", "ticket-c", 3);

    const transport = {
      async submitCommands(commands) {
        expect(commands.map(item => item.commandId)).toEqual([
          "cmd-accepted", "cmd-conflict", "cmd-rejected"
        ]);
        expect(commands[0].payload.finding).toBe("synthetic finding for ticket-a");
        return [
          { commandId: "cmd-accepted", ticketId: "ticket-a", outcome: "ACCEPTED", version: 5, status: "IN_PROGRESS", customerName: "PRIVATE CUSTOMER" },
          { commandId: "cmd-conflict", ticketId: "ticket-b", outcome: "CONFLICT", code: "STALE_VERSION", currentVersion: 6, currentStatus: "IN_PROGRESS", customerName: "PRIVATE CUSTOMER" },
          { commandId: "cmd-rejected", ticketId: "ticket-c", outcome: "REJECTED", code: "PERMISSION_DENIED", reasonCode: "SCOPE_REVOKED", privateDetails: "DO NOT STORE" }
        ];
      }
    };

    const result = await syncReadyCommands({ db, key, transport, batchSize: 10 });
    expect(result.outcomes).toEqual([
      { commandId: "cmd-accepted", outcome: "ACCEPTED" },
      { commandId: "cmd-conflict", outcome: "CONFLICT" },
      { commandId: "cmd-rejected", outcome: "REJECTED" }
    ]);

    expect(await getCommand(db, "cmd-accepted")).toBeUndefined();
    const acceptedEvidence = await getEvidence(db, "photo-cmd-accepted");
    expect(acceptedEvidence.commandAcked).toBe(true);
    expect(acceptedEvidence.commandResponse.encrypted).toBe(true);
    expect(JSON.stringify(acceptedEvidence)).not.toContain("PRIVATE CUSTOMER");
    expect(await decryptStoredAcknowledgement(acceptedEvidence, key)).toEqual({
      ok: true, ticketId: "ticket-a", version: 5, status: "IN_PROGRESS"
    });

    const conflict = await getCommand(db, "cmd-conflict");
    expect(conflict.syncState).toBe("CONFLICT");
    expect(conflict.conflictResponse.encrypted).toBe(true);
    expect(JSON.stringify(conflict)).not.toContain("PRIVATE CUSTOMER");
    expect(await decryptStoredConflictResponse(conflict, key)).toEqual({
      ok: false, code: "STALE_VERSION", currentVersion: 6, currentStatus: "IN_PROGRESS"
    });
    expect(await getEvidence(db, "photo-cmd-conflict")).toBeDefined();

    const rejected = await getCommand(db, "cmd-rejected");
    expect(rejected.syncState).toBe("REJECTED");
    expect(rejected.rejectionResponse.encrypted).toBe(true);
    expect(JSON.stringify(rejected)).not.toContain("DO NOT STORE");
    expect(await decryptStoredRejectionResponse(rejected, key)).toEqual({
      ok: false, code: "PERMISSION_DENIED", reasonCode: "SCOPE_REVOKED"
    });
    expect(await getEvidence(db, "photo-cmd-rejected")).toBeDefined();
    expect((await listReadyCommands(db)).items).toHaveLength(0);
  });

  it("keeps a command READY after a lost acknowledgement and replays the same idempotent command", async () => {
    await queueCommand("cmd-lost-ack", "ticket-lost-ack", 1);
    const receipts = new Map();
    let businessEffects = 0;
    let calls = 0;
    const transport = {
      async submitCommands(commands) {
        calls += 1;
        const results = commands.map(command => {
          const previous = receipts.get(command.commandId);
          if (previous) return previous;
          businessEffects += 1;
          const response = {
            commandId: command.commandId,
            ticketId: command.ticketId,
            outcome: "ACCEPTED",
            version: 5,
            status: "IN_PROGRESS"
          };
          receipts.set(command.commandId, response);
          return response;
        });
        if (calls === 1) throw new Error("SIMULATED_ACK_LOST");
        return results;
      }
    };

    await expect(syncReadyCommands({ db, key, transport, batchSize: 5 }))
      .rejects.toThrow("SIMULATED_ACK_LOST");
    expect((await getCommand(db, "cmd-lost-ack")).syncState).toBe("READY");
    expect((await getEvidence(db, "photo-cmd-lost-ack")).commandAcked).toBe(false);

    const retry = await syncReadyCommands({ db, key, transport, batchSize: 5 });
    expect(retry.outcomes).toEqual([{ commandId: "cmd-lost-ack", outcome: "ACCEPTED" }]);
    expect(calls).toBe(2);
    expect(businessEffects).toBe(1);
    expect(await getCommand(db, "cmd-lost-ack")).toBeUndefined();
    expect((await getEvidence(db, "photo-cmd-lost-ack")).commandAcked).toBe(true);
  });

  it("processes only one bounded page and leaves later commands READY", async () => {
    await queueCommand("cmd-page-a", "ticket-page-a", 1);
    await queueCommand("cmd-page-b", "ticket-page-b", 2);
    await queueCommand("cmd-page-c", "ticket-page-c", 3);
    const transport = {
      async submitCommands(commands) {
        return commands.map(command => ({
          commandId: command.commandId,
          ticketId: command.ticketId,
          outcome: "ACCEPTED",
          version: 5
        }));
      }
    };
    const result = await syncReadyCommands({ db, key, transport, batchSize: 2 });
    expect(result.submitted).toBe(2);
    expect(result.hasMore).toBe(true);
    expect(await getCommand(db, "cmd-page-a")).toBeUndefined();
    expect(await getCommand(db, "cmd-page-b")).toBeUndefined();
    expect((await getCommand(db, "cmd-page-c")).syncState).toBe("READY");
  });

  it("rejects unknown or duplicate response IDs before mutating any local command", async () => {
    await queueCommand("cmd-response-a", "ticket-response-a", 1);
    await queueCommand("cmd-response-b", "ticket-response-b", 2);
    const transport = {
      async submitCommands() {
        return [
          { commandId: "cmd-response-a", ticketId: "ticket-response-a", outcome: "ACCEPTED", version: 5 },
          { commandId: "cmd-response-a", ticketId: "ticket-response-a", outcome: "ACCEPTED", version: 5 }
        ];
      }
    };
    await expect(syncReadyCommands({ db, key, transport, batchSize: 5 }))
      .rejects.toThrow("SYNC_RESPONSE_MISMATCH");
    expect((await getCommand(db, "cmd-response-a")).syncState).toBe("READY");
    expect((await getCommand(db, "cmd-response-b")).syncState).toBe("READY");
  });
});
