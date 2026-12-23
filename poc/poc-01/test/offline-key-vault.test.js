import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeOfflineStore, openOfflineStore } from "../offline/outbox-store.js";
import {
  createAndStoreOfflineKey,
  deleteOfflineKeyVaultEntry,
  rotateOfflineKeyPassphrase,
  unlockOfflineKey
} from "../offline/key-vault.js";

let db;
let dbName;
let serial = 0;
const context = { userId: "user-17", deviceId: "device-android-03" };
const keyId = "offline-key-user-17-device-03";
const passphrase = "PTTPB-random-recovery-secret-2026-very-long";
const nextPassphrase = "PTTPB-next-random-recovery-secret-2027";

function readEntry(id) {
  return new Promise((resolve, reject) => {
    const request = db.transaction("keyVault").objectStore("keyVault").get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function putEntry(entry) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("keyVault", "readwrite");
    tx.objectStore("keyVault").put(entry);
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

async function encryptProof(key, value = "encrypted offline payload") {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
  return { iv, ciphertext };
}

async function decryptProof(key, proof) {
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: proof.iv }, key, proof.ciphertext);
  return new TextDecoder().decode(plaintext);
}

beforeEach(async () => {
  dbName = `pttpb-key-vault-${++serial}`;
  db = await openOfflineStore(dbName);
});

afterEach(async () => {
  if (db) closeOfflineStore(db);
  await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(dbName);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
  });
});

describe("PT TPB offline key vault prototype", () => {

  it("rejects short PIN-like unlock secrets before deriving a wrapping key", async () => {
    await expect(createAndStoreOfflineKey(db, keyId, "123456", context))
      .rejects.toThrow("OFFLINE_UNLOCK_SECRET_TOO_SHORT");
  });

  it("stores only a passphrase-wrapped per-device key and restores the same key after database reopen", async () => {
    const originalKey = await createAndStoreOfflineKey(db, keyId, passphrase, context);
    const originalCiphertextProof = await encryptProof(originalKey);
    const entry = await readEntry(keyId);

    expect(entry.userId).toBe(context.userId);
    expect(entry.deviceId).toBe(context.deviceId);
    expect(entry.envelope.kdf).toBe("PBKDF2-SHA-256");
    expect(entry.envelope.iterations).toBe(600000);
    expect(entry.envelope.wrappedKey).toBeInstanceOf(Uint8Array);
    expect(JSON.stringify(entry)).not.toContain(passphrase);
    expect(entry).not.toHaveProperty("rawKey");
    expect(originalKey.extractable).toBe(false);

    closeOfflineStore(db);
    db = await openOfflineStore(dbName);
    const restoredKey = await unlockOfflineKey(db, keyId, passphrase, context);
    expect(restoredKey.extractable).toBe(false);
    expect(await decryptProof(restoredKey, originalCiphertextProof)).toBe("encrypted offline payload");
  });

  it("rejects a wrong passphrase and a different user or device identity", async () => {
    await createAndStoreOfflineKey(db, keyId, passphrase, context);
    await expect(unlockOfflineKey(db, keyId, "wrong-random-passphrase-for-testing-2026", context))
      .rejects.toThrow("OFFLINE_KEY_UNLOCK_FAILED");
    await expect(unlockOfflineKey(db, keyId, passphrase, {
      userId: "another-user", deviceId: context.deviceId
    })).rejects.toThrow("OFFLINE_KEY_ENTRY_NOT_FOUND_FOR_DEVICE");
    await expect(unlockOfflineKey(db, keyId, passphrase, {
      userId: context.userId, deviceId: "another-device"
    })).rejects.toThrow("OFFLINE_KEY_ENTRY_NOT_FOUND_FOR_DEVICE");
  });

  it("rotates the unlock secret without changing the underlying data key", async () => {
    const originalKey = await createAndStoreOfflineKey(db, keyId, passphrase, context);
    const proof = await encryptProof(originalKey);
    await rotateOfflineKeyPassphrase(db, keyId, passphrase, nextPassphrase, context);

    await expect(unlockOfflineKey(db, keyId, passphrase, context))
      .rejects.toThrow("OFFLINE_KEY_UNLOCK_FAILED");
    const nextKey = await unlockOfflineKey(db, keyId, nextPassphrase, context);
    expect(await decryptProof(nextKey, proof)).toBe("encrypted offline payload");
    expect((await readEntry(keyId)).keyVersion).toBe(2);
  });

  it("rejects a tampered wrapped-key envelope", async () => {
    await createAndStoreOfflineKey(db, keyId, passphrase, context);
    const entry = await readEntry(keyId);
    const corrupted = new Uint8Array(entry.envelope.wrappedKey);
    corrupted[0] ^= 1;
    await putEntry({
      ...entry,
      envelope: { ...entry.envelope, wrappedKey: corrupted }
    });
    await expect(unlockOfflineKey(db, keyId, passphrase, context))
      .rejects.toThrow("OFFLINE_KEY_UNLOCK_FAILED");
  });

  it("deletes only the matching device's wrapped key entry", async () => {
    await createAndStoreOfflineKey(db, keyId, passphrase, context);
    await expect(deleteOfflineKeyVaultEntry(db, keyId, {
      userId: context.userId, deviceId: "wrong-device"
    })).rejects.toThrow("OFFLINE_KEY_ENTRY_NOT_FOUND_FOR_DEVICE");
    expect(await deleteOfflineKeyVaultEntry(db, keyId, context)).toBe(true);
    expect(await readEntry(keyId)).toBeUndefined();
    expect(await deleteOfflineKeyVaultEntry(db, keyId, context)).toBe(false);
  });
});
