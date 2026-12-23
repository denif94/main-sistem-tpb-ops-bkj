// Browser-local offline outbox prototype. Not yet wired to a production PWA or Worker API.
function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function normalizeOfflineStorageError(error) {
  const candidate = error?.target?.error || error?.error || error;
  if (candidate?.name === "QuotaExceededError") {
    return new Error("OFFLINE_STORAGE_QUOTA_EXCEEDED");
  }
  if (candidate?.name === "AbortError") {
    return new Error("OFFLINE_STORAGE_TRANSACTION_ABORTED");
  }
  return candidate instanceof Error ? candidate : new Error("OFFLINE_STORAGE_FAILED");
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(normalizeOfflineStorageError(transaction.error || new Error("IndexedDB transaction aborted")));
    transaction.onerror = () => reject(normalizeOfflineStorageError(transaction.error || new Error("IndexedDB transaction failed")));
  });
}

export function openOfflineStore(name, indexedDBFactory = globalThis.indexedDB) {
  if (!indexedDBFactory) throw new Error("IndexedDB is unavailable");
  return new Promise((resolve, reject) => {
    const request = indexedDBFactory.open(name, 3);
    request.onupgradeneeded = () => {
      const db = request.result;
      const upgradeTx = request.transaction;
      const commands = db.objectStoreNames.contains("commands")
        ? upgradeTx.objectStore("commands")
        : db.createObjectStore("commands", { keyPath: "commandId" });
      if (!commands.indexNames.contains("bySyncState")) {
        commands.createIndex("bySyncState", "syncState", { unique: false });
      }
      if (!commands.indexNames.contains("bySyncOrder")) {
        commands.createIndex("bySyncOrder", ["syncState", "createdAt", "commandId"], { unique: false });
      }
      if (!commands.indexNames.contains("byTicketId")) {
        commands.createIndex("byTicketId", "ticketId", { unique: false });
      }
      const evidence = db.objectStoreNames.contains("evidence")
        ? upgradeTx.objectStore("evidence")
        : db.createObjectStore("evidence", { keyPath: "localId" });
      if (!evidence.indexNames.contains("byCommandId")) {
        evidence.createIndex("byCommandId", "commandId", { unique: false });
      }
      if (!evidence.indexNames.contains("byUploadState")) {
        evidence.createIndex("byUploadState", "uploadState", { unique: false });
      }
      if (!db.objectStoreNames.contains("keyVault")) {
        db.createObjectStore("keyVault", { keyPath: "keyId" });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("IndexedDB upgrade is blocked by another open connection"));
  });
}

export async function enqueueCommand(db, packet) {
  if (!packet?.commandId || !packet?.ticketId || !packet?.payloadSha256) {
    throw new Error("commandId, ticketId, and payloadSha256 are required");
  }
  if (!Number.isSafeInteger(packet.createdAt) || packet.createdAt < 0) {
    throw new Error("createdAt must be a non-negative safe integer");
  }
  const evidence = packet.evidence || [];
  if (!Array.isArray(evidence) || evidence.some(item => !item?.localId || !item.blob || !item.sha256)) {
    throw new Error("Each evidence item requires localId, blob, and sha256");
  }
  const tx = db.transaction(["commands", "evidence"], "readwrite");
  const completion = transactionDone(tx);
  const commands = tx.objectStore("commands");
  const evidenceStore = tx.objectStore("evidence");
  try {
    commands.add({
      commandId: packet.commandId,
      ticketId: packet.ticketId,
      commandType: packet.commandType,
      expectedVersion: packet.expectedVersion,
      payloadSha256: packet.payloadSha256,
      payload: packet.payload,
      evidenceIds: evidence.map(item => item.localId),
      createdAt: packet.createdAt,
      syncState: "READY",
      conflictResponse: null
    });
    for (const item of evidence) {
      evidenceStore.add({
        ...item,
        ticketId: packet.ticketId,
        commandId: packet.commandId,
        uploadState: "LOCAL_ONLY",
        commandAcked: false,
        objectKey: null,
        serverSha256: null
      });
    }
    await completion;
  } catch (error) {
    try { tx.abort(); } catch {}
    await completion.catch(() => {});
    throw normalizeOfflineStorageError(error);
  }
}

export async function getCommand(db, commandId) {
  return requestResult(db.transaction("commands").objectStore("commands").get(commandId));
}

export async function getEvidence(db, localId) {
  return requestResult(db.transaction("evidence").objectStore("evidence").get(localId));
}

// Bounded keyset page. Cursor order is stable even when multiple commands share createdAt.
export async function listReadyCommands(db, { limit = 20, after = null } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("PAGE_LIMIT_MUST_BE_1_TO_100");
  }
  if (after && (
    !Number.isSafeInteger(after.createdAt) ||
    after.createdAt < 0 ||
    typeof after.commandId !== "string" ||
    !after.commandId
  )) {
    throw new Error("INVALID_PAGE_CURSOR");
  }

  const lower = after
    ? ["READY", after.createdAt, after.commandId]
    : ["READY", 0, ""];
  const upper = ["READY", Number.MAX_SAFE_INTEGER, "\uffff"];
  const range = IDBKeyRange.bound(lower, upper, Boolean(after), false);
  const tx = db.transaction("commands");
  const index = tx.objectStore("commands").index("bySyncOrder");
  const rows = await new Promise((resolve, reject) => {
    const collected = [];
    const request = index.openCursor(range, "next");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor || collected.length >= limit + 1) {
        resolve(collected);
        return;
      }
      collected.push(cursor.value);
      cursor.continue();
    };
  });

  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return {
    items,
    hasMore,
    nextCursor: hasMore && last
      ? { createdAt: last.createdAt, commandId: last.commandId }
      : null
  };
}

function minimalConflictResponse(response) {
  if (!response || response.ok !== false ||
      typeof response.code !== "string" || !response.code.trim()) {
    throw new Error("INVALID_CONFLICT_RESPONSE");
  }
  const safe = { ok: false, code: response.code.slice(0, 64) };
  if (Number.isSafeInteger(response.currentVersion) && response.currentVersion >= 0) {
    safe.currentVersion = response.currentVersion;
  }
  if (typeof response.currentStatus === "string") {
    safe.currentStatus = response.currentStatus.slice(0, 40);
  }
  if (typeof response.reasonCode === "string") {
    safe.reasonCode = response.reasonCode.slice(0, 64);
  }
  return safe;
}

function minimalAcceptedResponse(response) {
  if (!response || response.ok !== true ||
      typeof response.ticketId !== "string" || !response.ticketId ||
      !Number.isSafeInteger(response.version) || response.version < 0) {
    throw new Error("INVALID_ACCEPTED_RESPONSE");
  }
  const safe = { ok: true, ticketId: response.ticketId, version: response.version };
  if (typeof response.status === "string") safe.status = response.status.slice(0, 40);
  return safe;
}

export async function markCommandConflict(db, commandId, conflictResponse) {
  const safeConflict = minimalConflictResponse(conflictResponse);
  const tx = db.transaction("commands", "readwrite");
  const store = tx.objectStore("commands");
  const current = await requestResult(store.get(commandId));
  if (!current) {
    tx.abort();
    throw new Error("COMMAND_NOT_FOUND");
  }
  if (current.syncState === "CONFLICT") {
    if (JSON.stringify(current.conflictResponse) !== JSON.stringify(safeConflict)) {
      tx.abort();
      throw new Error("CONFLICT_ALREADY_FINAL");
    }
    await transactionDone(tx);
    return;
  }
  if (current.syncState !== "READY") {
    tx.abort();
    throw new Error("COMMAND_NOT_READY");
  }
  store.put({ ...current, syncState: "CONFLICT", conflictResponse: safeConflict });
  await transactionDone(tx);
}

export async function reconcileConflict(db, oldCommandId, packet) {
  const tx = db.transaction(["commands", "evidence"], "readwrite");
  const commands = tx.objectStore("commands");
  const evidenceStore = tx.objectStore("evidence");
  const oldCommand = await requestResult(commands.get(oldCommandId));
  if (!oldCommand || oldCommand.syncState !== "CONFLICT") {
    tx.abort();
    throw new Error("CONFLICT_COMMAND_NOT_FOUND");
  }
  if (packet.commandId === oldCommandId || packet.ticketId !== oldCommand.ticketId) {
    tx.abort();
    throw new Error("INVALID_RECONCILIATION_IDENTITY");
  }
  if (!Number.isInteger(packet.expectedVersion) || packet.expectedVersion <= oldCommand.expectedVersion) {
    tx.abort();
    throw new Error("REFRESHED_VERSION_REQUIRED");
  }
  for (const evidenceId of oldCommand.evidenceIds) {
    const evidence = await requestResult(evidenceStore.get(evidenceId));
    if (!evidence || evidence.ticketId !== oldCommand.ticketId) {
      tx.abort();
      throw new Error("CONFLICT_EVIDENCE_MISSING");
    }
  }
  commands.add({
    commandId: packet.commandId,
    ticketId: oldCommand.ticketId,
    commandType: packet.commandType,
    expectedVersion: packet.expectedVersion,
    payloadSha256: packet.payloadSha256,
    payload: packet.payload,
    evidenceIds: [...oldCommand.evidenceIds],
    createdAt: packet.createdAt,
    syncState: "READY",
    conflictResponse: null,
    supersedesCommandId: oldCommandId
  });
  await transactionDone(tx);
}

export async function acknowledgeAcceptedCommand(db, commandId, serverResponse) {
  const safeResponse = minimalAcceptedResponse(serverResponse);
  const tx = db.transaction(["commands", "evidence"], "readwrite");
  const commands = tx.objectStore("commands");
  const evidenceStore = tx.objectStore("evidence");
  const current = await requestResult(commands.get(commandId));
  if (!current) {
    tx.abort();
    throw new Error("COMMAND_NOT_FOUND");
  }
  if (current.syncState !== "READY") {
    tx.abort();
    throw new Error("COMMAND_NOT_READY");
  }
  commands.delete(commandId);
  for (const evidenceId of current.evidenceIds) {
    const item = await requestResult(evidenceStore.get(evidenceId));
    if (!item) {
      tx.abort();
      throw new Error("COMMAND_EVIDENCE_MISSING");
    }
    evidenceStore.put({ ...item, commandAcked: true, commandResponse: safeResponse });
  }
  await transactionDone(tx);
}


function validEncryptedResponse(envelope) {
  if (envelope?.algorithm !== "AES-GCM" || envelope?.version !== 1 ||
      !(envelope.iv instanceof Uint8Array) || envelope.iv.length !== 12 ||
      !(envelope.ciphertext instanceof Uint8Array) || envelope.ciphertext.length < 16) {
    throw new Error("INVALID_ENCRYPTED_RESPONSE_ENVELOPE");
  }
}

export async function markCommandConflictEnvelope(db, commandId, envelope) {
  validEncryptedResponse(envelope);
  const stored = { encrypted: true, envelope };
  const tx = db.transaction("commands", "readwrite");
  const store = tx.objectStore("commands");
  const current = await requestResult(store.get(commandId));
  if (!current) {
    tx.abort();
    throw new Error("COMMAND_NOT_FOUND");
  }
  if (current.syncState === "CONFLICT") {
    if (JSON.stringify(current.conflictResponse) !== JSON.stringify(stored)) {
      tx.abort();
      throw new Error("CONFLICT_ALREADY_FINAL");
    }
    await transactionDone(tx);
    return;
  }
  if (current.syncState !== "READY") {
    tx.abort();
    throw new Error("COMMAND_NOT_READY");
  }
  store.put({ ...current, syncState: "CONFLICT", conflictResponse: stored });
  await transactionDone(tx);
}

export async function markCommandRejectedEnvelope(db, commandId, envelope) {
  validEncryptedResponse(envelope);
  const stored = { encrypted: true, envelope };
  const tx = db.transaction("commands", "readwrite");
  const store = tx.objectStore("commands");
  const current = await requestResult(store.get(commandId));
  if (!current) {
    tx.abort();
    throw new Error("COMMAND_NOT_FOUND");
  }
  if (current.syncState === "REJECTED") {
    if (JSON.stringify(current.rejectionResponse) !== JSON.stringify(stored)) {
      tx.abort();
      throw new Error("REJECTION_ALREADY_FINAL");
    }
    await transactionDone(tx);
    return;
  }
  if (current.syncState !== "READY") {
    tx.abort();
    throw new Error("COMMAND_NOT_READY");
  }
  store.put({ ...current, syncState: "REJECTED", rejectionResponse: stored });
  await transactionDone(tx);
}

export async function acknowledgeAcceptedCommandEnvelope(db, commandId, envelope) {
  validEncryptedResponse(envelope);
  const tx = db.transaction(["commands", "evidence"], "readwrite");
  const commands = tx.objectStore("commands");
  const evidenceStore = tx.objectStore("evidence");
  const current = await requestResult(commands.get(commandId));
  if (!current) {
    tx.abort();
    throw new Error("COMMAND_NOT_FOUND");
  }
  if (current.syncState !== "READY") {
    tx.abort();
    throw new Error("COMMAND_NOT_READY");
  }
  commands.delete(commandId);
  for (const evidenceId of current.evidenceIds) {
    const item = await requestResult(evidenceStore.get(evidenceId));
    if (!item) {
      tx.abort();
      throw new Error("COMMAND_EVIDENCE_MISSING");
    }
    evidenceStore.put({
      ...item,
      commandAcked: true,
      commandResponse: { encrypted: true, envelope }
    });
  }
  await transactionDone(tx);
}

export async function markEvidenceVerified(db, localId, { objectKey, serverSha256 }) {
  const tx = db.transaction("evidence", "readwrite");
  const store = tx.objectStore("evidence");
  const current = await requestResult(store.get(localId));
  if (!current) {
    tx.abort();
    throw new Error("EVIDENCE_NOT_FOUND");
  }
  if (!current.commandAcked) {
    tx.abort();
    throw new Error("COMMAND_NOT_ACKNOWLEDGED");
  }
  if (!objectKey || serverSha256 !== current.sha256) {
    tx.abort();
    throw new Error("EVIDENCE_INTEGRITY_MISMATCH");
  }
  store.put({ ...current, uploadState: "VERIFIED", objectKey, serverSha256 });
  await transactionDone(tx);
}

export async function purgeVerifiedEvidence(db, localId) {
  const tx = db.transaction("evidence", "readwrite");
  const store = tx.objectStore("evidence");
  const current = await requestResult(store.get(localId));
  if (!current) {
    tx.abort();
    return false;
  }
  if (current.uploadState !== "VERIFIED" || current.serverSha256 !== current.sha256) {
    tx.abort();
    throw new Error("EVIDENCE_NOT_VERIFIED");
  }
  store.delete(localId);
  await transactionDone(tx);
  return true;
}

export function closeOfflineStore(db) {
  db.close();
}
