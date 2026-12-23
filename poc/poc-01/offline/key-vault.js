// Per-user/device offline data-encryption-key wrapping prototype.
// The passphrase is never persisted or sent to the server.
const encoder = new TextEncoder();
const PBKDF2_ITERATIONS = 600_000;
const KEY_LENGTH_BYTES = 32;

function cryptoApi() {
  if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) {
    throw new Error("WEBCRYPTO_UNAVAILABLE");
  }
  return globalThis.crypto;
}

function validateIdentity(keyId, context) {
  if (typeof keyId !== "string" || !keyId ||
      typeof context?.userId !== "string" || !context.userId ||
      typeof context?.deviceId !== "string" || !context.deviceId) {
    throw new Error("KEY_ID_USER_ID_AND_DEVICE_ID_REQUIRED");
  }
}

function validatePassphrase(passphrase) {
  if (typeof passphrase !== "string" || passphrase.length === 0) {
    throw new Error("OFFLINE_UNLOCK_SECRET_REQUIRED");
  }
  const normalized = passphrase.normalize("NFC");
  if (Array.from(normalized).length < 20) {
    throw new Error("OFFLINE_UNLOCK_SECRET_TOO_SHORT");
  }
  return normalized;
}

function keyAad(keyId, context, keyVersion) {
  return encoder.encode(JSON.stringify([
    "pttpb", "offline-key", 1, keyId, context.userId, context.deviceId, keyVersion
  ]));
}

async function deriveWrappingKey(passphrase, salt, iterations) {
  const material = await cryptoApi().subtle.importKey(
    "raw",
    encoder.encode(validatePassphrase(passphrase)),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return cryptoApi().subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function wrapRawKey(rawKey, passphrase, keyId, context, keyVersion) {
  const salt = cryptoApi().getRandomValues(new Uint8Array(16));
  const iv = cryptoApi().getRandomValues(new Uint8Array(12));
  const wrappingKey = await deriveWrappingKey(passphrase, salt, PBKDF2_ITERATIONS);
  const wrappedKey = await cryptoApi().subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: keyAad(keyId, context, keyVersion), tagLength: 128 },
    wrappingKey,
    rawKey
  );
  return {
    formatVersion: 1,
    kdf: "PBKDF2-SHA-256",
    iterations: PBKDF2_ITERATIONS,
    salt,
    iv,
    wrappedKey: new Uint8Array(wrappedKey)
  };
}

async function unwrapRawKey(envelope, passphrase, keyId, context, keyVersion) {
  if (envelope?.formatVersion !== 1 || envelope?.kdf !== "PBKDF2-SHA-256" ||
      envelope?.iterations !== PBKDF2_ITERATIONS ||
      !(envelope.salt instanceof Uint8Array) || envelope.salt.length !== 16 ||
      !(envelope.iv instanceof Uint8Array) || envelope.iv.length !== 12 ||
      !(envelope.wrappedKey instanceof Uint8Array)) {
    throw new Error("INVALID_WRAPPED_KEY_ENVELOPE");
  }
  const wrappingKey = await deriveWrappingKey(passphrase, envelope.salt, envelope.iterations);
  try {
    return new Uint8Array(await cryptoApi().subtle.decrypt(
      {
        name: "AES-GCM",
        iv: envelope.iv,
        additionalData: keyAad(keyId, context, keyVersion),
        tagLength: 128
      },
      wrappingKey,
      envelope.wrappedKey
    ));
  } catch {
    throw new Error("OFFLINE_KEY_UNLOCK_FAILED");
  }
}

async function importDataKey(rawKey) {
  try {
    return await cryptoApi().subtle.importKey(
      "raw",
      rawKey,
      { name: "AES-GCM" },
      false,
      ["encrypt", "decrypt"]
    );
  } finally {
    rawKey.fill(0);
  }
}

export async function createAndStoreOfflineKey(db, keyId, passphrase, context) {
  validateIdentity(keyId, context);
  const secret = validatePassphrase(passphrase);
  const rawKey = cryptoApi().getRandomValues(new Uint8Array(KEY_LENGTH_BYTES));
  let envelope;
  let key;
  try {
    envelope = await wrapRawKey(rawKey, secret, keyId, context, 1);
    key = await importDataKey(rawKey);
  } catch (error) {
    rawKey.fill(0);
    throw error;
  }
  const entry = {
    keyId,
    userId: context.userId,
    deviceId: context.deviceId,
    keyVersion: 1,
    envelope,
    createdAt: Date.now()
  };
  const tx = db.transaction("keyVault", "readwrite");
  tx.objectStore("keyVault").add(entry);
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error("KEY_VAULT_WRITE_ABORTED"));
    tx.onerror = () => reject(tx.error || new Error("KEY_VAULT_WRITE_FAILED"));
  });
  return key;
}

export async function unlockOfflineKey(db, keyId, passphrase, context) {
  validateIdentity(keyId, context);
  const tx = db.transaction("keyVault", "readonly");
  const request = tx.objectStore("keyVault").get(keyId);
  const entry = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  if (!entry || entry.userId !== context.userId || entry.deviceId !== context.deviceId) {
    throw new Error("OFFLINE_KEY_ENTRY_NOT_FOUND_FOR_DEVICE");
  }
  const rawKey = await unwrapRawKey(
    entry.envelope, passphrase, keyId, context, entry.keyVersion
  );
  return importDataKey(rawKey);
}

export async function rotateOfflineKeyPassphrase(db, keyId, oldPassphrase, newPassphrase, context) {
  validateIdentity(keyId, context);
  const readTx = db.transaction("keyVault", "readonly");
  const request = readTx.objectStore("keyVault").get(keyId);
  const entry = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  if (!entry || entry.userId !== context.userId || entry.deviceId !== context.deviceId) {
    throw new Error("OFFLINE_KEY_ENTRY_NOT_FOUND_FOR_DEVICE");
  }
  const rawKey = await unwrapRawKey(
    entry.envelope, oldPassphrase, keyId, context, entry.keyVersion
  );
  const nextVersion = entry.keyVersion + 1;
  let envelope;
  try {
    envelope = await wrapRawKey(
      rawKey, newPassphrase, keyId, context, nextVersion
    );
  } finally {
    rawKey.fill(0);
  }
  const tx = db.transaction("keyVault", "readwrite");
  tx.objectStore("keyVault").put({ ...entry, keyVersion: nextVersion, envelope, rotatedAt: Date.now() });
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error("KEY_VAULT_ROTATION_ABORTED"));
    tx.onerror = () => reject(tx.error || new Error("KEY_VAULT_ROTATION_FAILED"));
  });
}

export async function deleteOfflineKeyVaultEntry(db, keyId, context) {
  validateIdentity(keyId, context);
  const readTx = db.transaction("keyVault", "readonly");
  const request = readTx.objectStore("keyVault").get(keyId);
  const entry = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  if (!entry) return false;
  if (entry.userId !== context.userId || entry.deviceId !== context.deviceId) {
    throw new Error("OFFLINE_KEY_ENTRY_NOT_FOUND_FOR_DEVICE");
  }
  const tx = db.transaction("keyVault", "readwrite");
  tx.objectStore("keyVault").delete(keyId);
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error("KEY_VAULT_DELETE_ABORTED"));
    tx.onerror = () => reject(tx.error || new Error("KEY_VAULT_DELETE_FAILED"));
  });
  return true;
}
