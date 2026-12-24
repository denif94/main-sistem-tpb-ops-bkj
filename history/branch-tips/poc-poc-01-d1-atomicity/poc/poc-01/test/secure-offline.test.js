import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeOfflineStore, enqueueCommand, getCommand, getEvidence, listReadyCommands, openOfflineStore } from "../offline/outbox-store.js";
import {
  createOfflineEncryptionKey,
  decryptOfflineCommand,
  decryptOfflineEvidence,
  encryptOfflinePacket,
  markEncryptedCommandConflict,
  decryptStoredConflictResponse,
  acknowledgeEncryptedAcceptedCommand,
  decryptStoredAcknowledgement,
  markEncryptedCommandRejected,
  decryptStoredRejectionResponse
} from "../offline/secure-outbox.js";

let db;
let dbName;
let serial = 0;

beforeEach(async () => {
  dbName = `pttpb-secure-offline-${++serial}`;
  db = await openOfflineStore(dbName);
});

afterEach(async () => {
  if (db) closeOfflineStore(db);
  await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(dbName);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
});

function readAll(store) {
  return new Promise((resolve, reject) => {
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

describe("PT TPB encrypted offline outbox prototype", () => {
  it("stores only AES-GCM ciphertext for command payload, evidence bytes, and evidence metadata", async () => {
    const key = await createOfflineEncryptionKey();
    const original = {
      commandId: "secure-command-1",
      ticketId: "secure-ticket-1",
      commandType: "SUBMIT_WORK",
      expectedVersion: 7,
      payloadSha256: "a".repeat(64),
      payload: { finding: "confidential finding text", customerContact: "private contact" },
      createdAt: 123,
      evidence: [{
        localId: "secure-photo-1",
        sha256: "b".repeat(64),
        fileName: "sensitive-site-photo.jpg",
        mediaType: "image/jpeg",
        blob: new Blob(["sensitive photo bytes"], { type: "image/jpeg" })
      }]
    };
    const encrypted = await encryptOfflinePacket(original, key);
    await enqueueCommand(db, encrypted);

    const storedCommand = await getCommand(db, original.commandId);
    const storedEvidence = await getEvidence(db, "secure-photo-1");
    expect(storedCommand.payload.encrypted).toBe(true);
    expect(storedCommand.payload.envelope.algorithm).toBe("AES-GCM");
    expect(JSON.stringify(storedCommand)).not.toContain("confidential finding text");
    expect(JSON.stringify(storedCommand)).not.toContain("private contact");
    expect(await storedEvidence.blob.text()).not.toContain("sensitive photo bytes");
    expect(storedEvidence.blob.type).toBe("application/octet-stream");
    expect(storedEvidence.encryptedMetadata.algorithm).toBe("AES-GCM");
    expect(storedEvidence.encryptedBlob.algorithm).toBe("AES-GCM");
    expect(storedEvidence.encryptedBlob).not.toHaveProperty("ciphertext");
    expect(storedEvidence.blob.size).toBeGreaterThan(0);
    expect(storedEvidence).not.toHaveProperty("fileName");
    expect(storedEvidence).not.toHaveProperty("mediaType");

    const command = await decryptOfflineCommand(storedCommand, key);
    const evidence = await decryptOfflineEvidence(storedEvidence, key);
    expect(command).toEqual(original.payload);
    expect(evidence.fileName).toBe("sensitive-site-photo.jpg");
    expect(evidence.mediaType).toBe("image/jpeg");
    expect(await evidence.blob.text()).toBe("sensitive photo bytes");
  });

  it("rejects a wrong session key and detects ciphertext or identity tampering", async () => {
    const key = await createOfflineEncryptionKey();
    const wrongKey = await createOfflineEncryptionKey();
    const encrypted = await encryptOfflinePacket({
      commandId: "secure-command-2", ticketId: "secure-ticket-2",
      commandType: "SAVE_DRAFT", expectedVersion: 2,
      payloadSha256: "c".repeat(64), payload: { note: "must stay private" },
      createdAt: 124, evidence: []
    }, key);
    await enqueueCommand(db, encrypted);
    const record = await getCommand(db, "secure-command-2");

    await expect(decryptOfflineCommand(record, wrongKey)).rejects.toThrow("OFFLINE_DATA_DECRYPTION_FAILED");
    await expect(decryptOfflineCommand({ ...record, ticketId: "other-ticket" }, key))
      .rejects.toThrow("OFFLINE_DATA_DECRYPTION_FAILED");
    const corrupted = {
      ...record,
      payload: {
        ...record.payload,
        envelope: {
          ...record.payload.envelope,
          ciphertext: new Uint8Array(record.payload.envelope.ciphertext)
        }
      }
    };
    corrupted.payload.envelope.ciphertext[0] ^= 1;
    await expect(decryptOfflineCommand(corrupted, key)).rejects.toThrow("OFFLINE_DATA_DECRYPTION_FAILED");
  });

  it("rejects a wrong key and detects evidence-byte or evidence-identity tampering", async () => {
    const key = await createOfflineEncryptionKey();
    const wrongKey = await createOfflineEncryptionKey();
    const encrypted = await encryptOfflinePacket({
      commandId: "secure-command-evidence",
      ticketId: "secure-ticket-evidence",
      commandType: "SUBMIT_WORK",
      expectedVersion: 4,
      payloadSha256: "e".repeat(64),
      payload: { result: "private" },
      createdAt: 126,
      evidence: [{
        localId: "secure-photo-evidence",
        sha256: "f".repeat(64),
        fileName: "private.jpg",
        mediaType: "image/jpeg",
        blob: new Blob(["private evidence bytes"], { type: "image/jpeg" })
      }]
    }, key);
    await enqueueCommand(db, encrypted);
    const record = await getEvidence(db, "secure-photo-evidence");

    await expect(decryptOfflineEvidence(record, wrongKey))
      .rejects.toThrow("OFFLINE_DATA_DECRYPTION_FAILED");

    const bytes = new Uint8Array(await record.blob.arrayBuffer());
    bytes[0] ^= 1;
    await expect(decryptOfflineEvidence({
      ...record,
      blob: new Blob([bytes], { type: "application/octet-stream" })
    }, key)).rejects.toThrow("OFFLINE_DATA_DECRYPTION_FAILED");

    await expect(decryptOfflineEvidence({
      ...record,
      ticketId: "another-ticket"
    }, key)).rejects.toThrow("OFFLINE_DATA_DECRYPTION_FAILED");
  });

  it("does not persist the CryptoKey in IndexedDB", async () => {
    const key = await createOfflineEncryptionKey();
    const encrypted = await encryptOfflinePacket({
      commandId: "secure-command-3", ticketId: "secure-ticket-3",
      commandType: "SAVE_DRAFT", expectedVersion: 1,
      payloadSha256: "d".repeat(64), payload: { draft: "encrypted" },
      createdAt: 125, evidence: []
    }, key);
    await enqueueCommand(db, encrypted);

    const tx = db.transaction(["commands", "evidence"]);
    const [commands, evidence] = await Promise.all([
      readAll(tx.objectStore("commands")),
      readAll(tx.objectStore("evidence"))
    ]);
    const serialized = JSON.stringify({ commands, evidence });
    expect(serialized).not.toContain("CryptoKey");
    expect(commands[0].payload.encrypted).toBe(true);
    expect(key.extractable).toBe(false);
  });

  it("encrypts conflict and acknowledgement responses at rest and decrypts only with the session key", async () => {
    const key = await createOfflineEncryptionKey();
    const encrypted = await encryptOfflinePacket({
      commandId: "secure-response-command",
      ticketId: "secure-response-ticket",
      commandType: "SUBMIT_WORK",
      expectedVersion: 9,
      payloadSha256: "9".repeat(64),
      payload: { note: "private work note" },
      createdAt: 200,
      evidence: [{
        localId: "secure-response-photo",
        sha256: "8".repeat(64),
        fileName: "private.jpg",
        mediaType: "image/jpeg",
        blob: new Blob(["private photo"], { type: "image/jpeg" })
      }]
    }, key);
    await enqueueCommand(db, encrypted);

    const conflict = {
      ok: false, code: "STALE_VERSION", currentVersion: 10,
      currentStatus: "IN_PROGRESS", reasonCode: "SUPERVISOR_REASSIGNED",
      customerName: "CONFIDENTIAL CUSTOMER", debug: "must not be stored"
    };
    await markEncryptedCommandConflict(db, "secure-response-command", conflict, key);
    const conflicted = await getCommand(db, "secure-response-command");
    expect(conflicted.conflictResponse.encrypted).toBe(true);
    expect(JSON.stringify(conflicted)).not.toContain("STALE_VERSION");
    expect(JSON.stringify(conflicted)).not.toContain("CONFIDENTIAL CUSTOMER");
    expect(await decryptStoredConflictResponse(conflicted, key)).toEqual({
      ok: false, code: "STALE_VERSION", currentVersion: 10,
      currentStatus: "IN_PROGRESS", reasonCode: "SUPERVISOR_REASSIGNED"
    });
    await markEncryptedCommandConflict(db, "secure-response-command", conflict, key);

    // A fresh command exercises the accepted-response path and retained evidence.
    const acceptedPacket = await encryptOfflinePacket({
      commandId: "secure-ack-command",
      ticketId: "secure-ack-ticket",
      commandType: "SUBMIT_WORK",
      expectedVersion: 2,
      payloadSha256: "7".repeat(64),
      payload: { note: "accepted work" },
      createdAt: 201,
      evidence: [{
        localId: "secure-ack-photo",
        sha256: "6".repeat(64),
        fileName: "ack.jpg",
        mediaType: "image/jpeg",
        blob: new Blob(["ack photo"], { type: "image/jpeg" })
      }]
    }, key);
    await enqueueCommand(db, acceptedPacket);
    await acknowledgeEncryptedAcceptedCommand(db, "secure-ack-command", {
      ok: true, ticketId: "secure-ack-ticket", version: 3,
      status: "AWAITING_VERIFICATION", customerName: "PRIVATE"
    }, key);
    const acknowledged = await getEvidence(db, "secure-ack-photo");
    expect(acknowledged.commandAcked).toBe(true);
    expect(acknowledged.commandResponse.encrypted).toBe(true);
    expect(JSON.stringify(acknowledged)).not.toContain("AWAITING_VERIFICATION");
    expect(JSON.stringify(acknowledged)).not.toContain("PRIVATE");
    expect(await decryptStoredAcknowledgement(acknowledged, key)).toEqual({
      ok: true, ticketId: "secure-ack-ticket", version: 3,
      status: "AWAITING_VERIFICATION"
    });
    await expect(decryptStoredAcknowledgement(acknowledged, await createOfflineEncryptionKey()))
      .rejects.toThrow("OFFLINE_DATA_DECRYPTION_FAILED");
  });


  it("stores terminal rejected sync responses encrypted and excludes them from the READY outbox", async () => {
    const key = await createOfflineEncryptionKey();
    const encrypted = await encryptOfflinePacket({
      commandId: "secure-rejected-command",
      ticketId: "secure-rejected-ticket",
      commandType: "SUBMIT_WORK",
      expectedVersion: 5,
      payloadSha256: "3".repeat(64),
      payload: { note: "submitted work" },
      createdAt: 300,
      evidence: []
    }, key);
    await enqueueCommand(db, encrypted);
    const rejection = {
      ok: false, code: "VALIDATION_REJECTED",
      reasonCode: "EVIDENCE_POLICY_FAILED",
      customerName: "PRIVATE CUSTOMER",
      serverDebug: "must not persist"
    };
    await markEncryptedCommandRejected(db, "secure-rejected-command", rejection, key);
    const stored = await getCommand(db, "secure-rejected-command");
    expect(stored.syncState).toBe("REJECTED");
    expect(stored.rejectionResponse.encrypted).toBe(true);
    expect(JSON.stringify(stored)).not.toContain("VALIDATION_REJECTED");
    expect(JSON.stringify(stored)).not.toContain("PRIVATE CUSTOMER");
    expect((await listReadyCommands(db)).items.map(item => item.commandId))
      .not.toContain("secure-rejected-command");
    expect(await decryptStoredRejectionResponse(stored, key)).toEqual({
      ok: false, code: "VALIDATION_REJECTED", reasonCode: "EVIDENCE_POLICY_FAILED"
    });
    await markEncryptedCommandRejected(db, "secure-rejected-command", rejection, key);
    await expect(markEncryptedCommandRejected(db, "secure-rejected-command", {
      ok: false, code: "DIFFERENT_FINAL_REJECTION"
    }, key)).rejects.toThrow("REJECTION_ALREADY_FINAL");
    await expect(decryptStoredRejectionResponse(stored, await createOfflineEncryptionKey()))
      .rejects.toThrow("OFFLINE_DATA_DECRYPTION_FAILED");
  });


});
