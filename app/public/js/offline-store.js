/**
 * Browser-local offline evidence and operation outbox for previously authorized Tickets.
 * IndexedDB stores structured operations and photo/PDF Blobs. localStorage is not used
 * for evidence bytes. Local records are isolated by ownerUserId and survive reload/restart.
 */

export const OFFLINE_DB_NAME = "pttpb-offline-v1";
export const OFFLINE_DB_VERSION = 1;

export const SYNC_STATES = Object.freeze({
  WAITING: "WAITING_TO_SYNC",
  SYNCING: "SYNCING",
  SYNCED: "SYNCED",
  FAILED: "FAILED",
  REVIEW: "REQUIRES_REVIEW"
});

export const UPLOAD_STATES = Object.freeze({
  LOCAL_ONLY: "LOCAL_ONLY",
  UPLOADED_VERIFIED: "UPLOADED_VERIFIED"
});

export function createOfflineError(code, message, cause = null) {
  const err = new Error(message);
  err.name = "OfflineStorageError";
  err.code = code;
  if (cause) err.cause = cause;
  return err;
}

function normalizeStorageError(error) {
  const candidate = error?.target?.error || error?.error || error;
  if (candidate?.name === "QuotaExceededError") {
    return createOfflineError(
      "OFFLINE_STORAGE_QUOTA_EXCEEDED",
      "Local storage is full. Free device space or export what you can. Unsynced evidence is not deleted."
    );
  }
  if (candidate?.name === "AbortError") {
    return createOfflineError(
      "OFFLINE_STORAGE_TRANSACTION_ABORTED",
      "Local save was interrupted. Nothing was saved for this action. Check device storage and try again."
    );
  }
  if (candidate?.code && String(candidate.code).startsWith("OFFLINE_")) {
    return candidate;
  }
  return createOfflineError(
    "OFFLINE_STORAGE_FAILED",
    "Local offline storage failed. Check browser storage permission and available space, then try again.",
    candidate instanceof Error ? candidate : null
  );
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(normalizeStorageError(request.error));
  });
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(normalizeStorageError(tx.error || new Error("IndexedDB transaction aborted")));
    tx.onerror = () => reject(normalizeStorageError(tx.error || new Error("IndexedDB transaction failed")));
  });
}

export function openOfflineDatabase({ name = OFFLINE_DB_NAME, indexedDBFactory = globalThis.indexedDB } = {}) {
  if (!indexedDBFactory) {
    return Promise.reject(
      createOfflineError(
        "OFFLINE_STORAGE_UNAVAILABLE",
        "This browser does not provide IndexedDB. Offline mode is disabled. Use an online browser or supported device."
      )
    );
  }
  return new Promise((resolve, reject) => {
    let request;
    try {
      request = indexedDBFactory.open(name, OFFLINE_DB_VERSION);
    } catch (error) {
      reject(normalizeStorageError(error));
      return;
    }
    request.onupgradeneeded = () => {
      const database = request.result;
      const operations = database.objectStoreNames.contains("operations")
        ? request.transaction.objectStore("operations")
        : database.createObjectStore("operations", { keyPath: "operationId" });
      if (!operations.indexNames.contains("byOwner")) {
        operations.createIndex("byOwner", "ownerUserId", { unique: false });
      }
      if (!operations.indexNames.contains("byTicket")) {
        operations.createIndex("byTicket", "ticketId", { unique: false });
      }
      const evidence = database.objectStoreNames.contains("evidence")
        ? request.transaction.objectStore("evidence")
        : database.createObjectStore("evidence", { keyPath: "localEvidenceId" });
      if (!evidence.indexNames.contains("byOwner")) {
        evidence.createIndex("byOwner", "ownerUserId", { unique: false });
      }
      if (!evidence.indexNames.contains("byTicket")) {
        evidence.createIndex("byTicket", "ticketId", { unique: false });
      }
      if (!database.objectStoreNames.contains("tickets")) {
        const tickets = database.createObjectStore("tickets", { keyPath: "cacheKey" });
        tickets.createIndex("byOwner", "ownerUserId", { unique: false });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(normalizeStorageError(request.error));
    request.onblocked = () =>
      reject(
        createOfflineError(
          "OFFLINE_STORAGE_BLOCKED",
          "Offline storage upgrade is blocked by another open tab. Close other app tabs and reload."
        )
      );
  });
}

export function closeOfflineDatabase(database) {
  try {
    database?.close();
  } catch {
    // ignore close errors
  }
}

export function bytesToHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256HexBytes(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return bytesToHex(digest);
}

export async function computeBlobSha256(blob) {
  if (!(blob instanceof Blob)) {
    throw createOfflineError("OFFLINE_EVIDENCE_MISSING", "The local evidence file is missing.");
  }
  return sha256HexBytes(await blob.arrayBuffer());
}

export async function cacheTicket(database, ownerUserId, ticket, now = Date.now()) {
  if (!ownerUserId || !ticket?.ticketId) return null;
  const record = {
    cacheKey: `${ownerUserId}:${ticket.ticketId}`,
    ownerUserId,
    ticketId: ticket.ticketId,
    ticket,
    cachedAt: now
  };
  const tx = database.transaction("tickets", "readwrite");
  const completion = transactionDone(tx);
  try {
    tx.objectStore("tickets").put(record);
    await completion;
    return record;
  } catch (error) {
    await completion.catch(() => {});
    throw normalizeStorageError(error);
  }
}

export async function getCachedTicket(database, ownerUserId, ticketId) {
  if (!ownerUserId || !ticketId) return null;
  const record = await requestResult(
    database.transaction("tickets").objectStore("tickets").get(`${ownerUserId}:${ticketId}`)
  );
  return record ?? null;
}

export async function getOperation(database, operationId) {
  return requestResult(database.transaction("operations").objectStore("operations").get(operationId));
}

export async function getLocalEvidence(database, localEvidenceId) {
  return requestResult(database.transaction("evidence").objectStore("evidence").get(localEvidenceId));
}

export async function listOperationsForOwner(database, ownerUserId) {
  const rows = await requestResult(
    database.transaction("operations").objectStore("operations").index("byOwner").getAll(ownerUserId)
  );
  return rows.sort((a, b) => a.createdAt - b.createdAt || a.operationId.localeCompare(b.operationId));
}

export async function listEvidenceForOwner(database, ownerUserId) {
  return requestResult(
    database.transaction("evidence").objectStore("evidence").index("byOwner").getAll(ownerUserId)
  );
}

export async function listEvidenceForOperation(database, operationId) {
  const rows = await requestResult(
    database.transaction("evidence").objectStore("evidence").getAll()
  );
  return rows.filter((row) => row.operationId === operationId);
}

/**
 * Atomically stores an operation and all its evidence Blobs. If any store fails
 * (including quota exhaustion), the whole transaction rolls back.
 */
let lastEnqueueTimestamp = 0;

function nextEnqueueTimestamp(requestedNow) {
  const candidate = Number.isFinite(requestedNow) ? requestedNow : Date.now();
  lastEnqueueTimestamp = candidate > lastEnqueueTimestamp ? candidate : lastEnqueueTimestamp + 1;
  return lastEnqueueTimestamp;
}

export async function enqueueOperation(
  database,
  {
    ownerUserId,
    operationId,
    ticketId,
    ticketRef = null,
    commandType,
    expectedVersion,
    payload,
    evidenceItems = [],
    now = Date.now()
  }
) {
  const effectiveNow = nextEnqueueTimestamp(now);
  if (!ownerUserId || !operationId || !ticketId || !commandType || !payload) {
    throw createOfflineError("OFFLINE_INVALID_OPERATION", "Offline operation is missing required fields.");
  }
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    throw createOfflineError("OFFLINE_INVALID_OPERATION", "Offline operation needs a valid expected version.");
  }
  if (!Array.isArray(evidenceItems)) {
    throw createOfflineError("OFFLINE_INVALID_OPERATION", "Offline evidence list is invalid.");
  }
  const seenIds = new Set();
  for (const item of evidenceItems) {
    if (!item?.localEvidenceId || !item.blob || !(item.blob instanceof Blob) || !item.sha256) {
      throw createOfflineError("OFFLINE_INVALID_EVIDENCE", "Each local evidence item requires an ID, file bytes and SHA-256.");
    }
    if (seenIds.has(item.localEvidenceId)) {
      throw createOfflineError("OFFLINE_INVALID_EVIDENCE", "Duplicate local evidence ID.");
    }
    seenIds.add(item.localEvidenceId);
  }

  const tx = database.transaction(["operations", "evidence"], "readwrite");
  const completion = transactionDone(tx);
  const operations = tx.objectStore("operations");
  const evidenceStore = tx.objectStore("evidence");
  try {
    operations.add({
      operationId,
      ownerUserId,
      ticketId,
      ticketRef,
      commandType,
      expectedVersion,
      payload,
      evidenceIds: evidenceItems.map((item) => item.localEvidenceId),
      syncState: SYNC_STATES.WAITING,
      attempts: 0,
      nextRetryAt: null,
      lastError: null,
      conflict: null,
      serverResult: null,
      createdAt: effectiveNow,
      updatedAt: effectiveNow,
      syncedAt: null
    });
    for (const item of evidenceItems) {
      evidenceStore.add({
        localEvidenceId: item.localEvidenceId,
        operationId,
        ownerUserId,
        ticketId,
        workflowStage: item.workflowStage,
        category: item.category,
        otherDescription: item.otherDescription ?? null,
        mediaType: item.mediaType,
        byteSize: item.byteSize,
        sha256: item.sha256,
        capturedAt: item.capturedAt,
        source: item.source ?? "CAMERA",
        fileName: item.fileName ?? null,
        blob: item.blob,
        uploadState: UPLOAD_STATES.LOCAL_ONLY,
        serverAttachmentId: null,
        serverVerifiedSha256: null,
        uploadAttempts: 0,
        commandAccepted: false,
        createdAt: effectiveNow,
        updatedAt: effectiveNow
      });
    }
    await completion;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // ignore abort errors
    }
    await completion.catch(() => {});
    throw normalizeStorageError(error);
  }
}

export async function updateOperation(database, operationId, patch) {
  const tx = database.transaction("operations", "readwrite");
  const completion = transactionDone(tx);
  const store = tx.objectStore("operations");
  try {
    const current = await requestResult(store.get(operationId));
    if (!current) throw createOfflineError("OFFLINE_OPERATION_NOT_FOUND", "Local offline operation was not found.");
    const allowed = [
      "syncState",
      "attempts",
      "nextRetryAt",
      "lastError",
      "conflict",
      "serverResult",
      "updatedAt",
      "syncedAt",
      "expectedVersion",
      "payload",
      "evidenceIds",
      "supersedesOperationId"
    ];
    const next = { ...current };
    for (const key of allowed) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) next[key] = patch[key];
    }
    store.put(next);
    await completion;
    return next;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // ignore
    }
    await completion.catch(() => {});
    throw normalizeStorageError(error);
  }
}

export async function updateLocalEvidence(database, localEvidenceId, patch) {
  const tx = database.transaction("evidence", "readwrite");
  const completion = transactionDone(tx);
  const store = tx.objectStore("evidence");
  try {
    const current = await requestResult(store.get(localEvidenceId));
    if (!current) throw createOfflineError("OFFLINE_EVIDENCE_NOT_FOUND", "Local evidence record was not found.");
    const allowed = [
      "uploadState",
      "serverAttachmentId",
      "serverVerifiedSha256",
      "uploadAttempts",
      "commandAccepted",
      "commandAcceptedVersion",
      "lastUploadError",
      "updatedAt",
      "blob"
    ];
    const next = { ...current };
    for (const key of allowed) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) next[key] = patch[key];
    }
    store.put(next);
    await completion;
    return next;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // ignore
    }
    await completion.catch(() => {});
    throw normalizeStorageError(error);
  }
}

/**
 * Verifies that the local Blob still exists and matches the stored SHA-256.
 */
export async function verifyLocalEvidenceFile(evidence) {
  if (!evidence || !evidence.blob || !(evidence.blob instanceof Blob)) {
    throw createOfflineError(
      "OFFLINE_EVIDENCE_MISSING",
      "The local evidence file is missing. Keep the operation in review. Retake the photo if the Ticket still allows work."
    );
  }
  const actual = await computeBlobSha256(evidence.blob);
  if (actual !== evidence.sha256) {
    throw createOfflineError(
      "OFFLINE_EVIDENCE_CORRUPTED",
      "The local evidence file failed its integrity check (SHA-256 mismatch). Keep the operation in review and retake the photo."
    );
  }
  return actual;
}

export async function markEvidenceUploaded(database, localEvidenceId, { attachmentId, serverSha256, now = Date.now() }) {
  const current = await getLocalEvidence(database, localEvidenceId);
  if (!current) throw createOfflineError("OFFLINE_EVIDENCE_NOT_FOUND", "Local evidence record was not found.");
  if (!attachmentId || serverSha256 !== current.sha256) {
    throw createOfflineError("OFFLINE_EVIDENCE_INTEGRITY_MISMATCH", "Server evidence hash does not match local evidence.");
  }
  return updateLocalEvidence(database, localEvidenceId, {
    uploadState: UPLOAD_STATES.UPLOADED_VERIFIED,
    serverAttachmentId: attachmentId,
    serverVerifiedSha256: serverSha256,
    updatedAt: now
  });
}

export async function markOperationAccepted(database, operationId, serverResult, { now = Date.now() } = {}) {
  const op = await updateOperation(database, operationId, {
    syncState: SYNC_STATES.SYNCED,
    serverResult,
    lastError: null,
    conflict: null,
    nextRetryAt: null,
    syncedAt: now,
    updatedAt: now
  });
  for (const evidenceId of op.evidenceIds ?? []) {
    await updateLocalEvidence(database, evidenceId, {
      commandAccepted: true,
      commandAcceptedVersion: serverResult?.version ?? serverResult?.entity?.version ?? null,
      updatedAt: now
    });
  }
  return op;
}

export async function markOperationNeedsReview(database, operationId, problem, { now = Date.now() } = {}) {
  return updateOperation(database, operationId, {
    syncState: SYNC_STATES.REVIEW,
    conflict: problem?.canonical ?? null,
    lastError: {
      code: problem?.code ?? "SYNC_REVIEW_REQUIRED",
      message: problem?.message ?? "This operation needs review.",
      retryable: false,
      httpStatus: problem?.httpStatus ?? null
    },
    nextRetryAt: null,
    updatedAt: now
  });
}

export async function markOperationFailed(database, operationId, problem, { attempts = 0, nextRetryAt = null, now = Date.now() } = {}) {
  return updateOperation(database, operationId, {
    syncState: SYNC_STATES.FAILED,
    attempts,
    lastError: {
      code: problem?.code ?? "NETWORK_ERROR",
      message: problem?.message ?? "Temporary network failure. The operation will retry with the same ID.",
      retryable: problem?.retryable !== false,
      httpStatus: problem?.httpStatus ?? null
    },
    nextRetryAt,
    updatedAt: now
  });
}

/**
 * Creates a fresh operation with a new command ID and refreshed expectedVersion,
 * reusing the exact same local evidence. The old conflicted operation is preserved.
 */
export async function reconcileOperation(
  database,
  oldOperationId,
  { newOperationId, expectedVersion, now = Date.now() }
) {
  if (!newOperationId || newOperationId === oldOperationId) {
    throw createOfflineError("OFFLINE_INVALID_RECONCILE", "A new operation ID is required to resolve a conflict.");
  }
  const tx = database.transaction("operations", "readwrite");
  const completion = transactionDone(tx);
  const store = tx.objectStore("operations");
  try {
    const old = await requestResult(store.get(oldOperationId));
    if (!old) throw createOfflineError("OFFLINE_OPERATION_NOT_FOUND", "Local offline operation was not found.");
    if (old.syncState !== SYNC_STATES.REVIEW) {
      throw createOfflineError("OFFLINE_OPERATION_NOT_REVIEW", "Only an operation in review can be requeued.");
    }
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
      throw createOfflineError("OFFLINE_INVALID_RECONCILE", "A refreshed expected version is required.");
    }
    store.add({
      ...old,
      operationId: newOperationId,
      expectedVersion,
      syncState: SYNC_STATES.WAITING,
      attempts: 0,
      nextRetryAt: null,
      lastError: null,
      conflict: null,
      serverResult: null,
      createdAt: now,
      updatedAt: now,
      syncedAt: null,
      supersedesOperationId: oldOperationId
    });
    await completion;
    return getOperation(database, newOperationId);
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // ignore
    }
    await completion.catch(() => {});
    throw normalizeStorageError(error);
  }
}

/**
 * Explicit recovery path for an operation stopped by an expired session (HTTP 401).
 * The operation ID, payload, expected version and local evidence are preserved.
 * Call after the same user signs in again and connectivity is available.
 */
export async function requeueAuthReviewOperation(database, operationId, { now = Date.now() } = {}) {
  const current = await getOperation(database, operationId);
  if (!current) throw createOfflineError("OFFLINE_OPERATION_NOT_FOUND", "Local offline operation was not found.");
  if (current.syncState !== SYNC_STATES.REVIEW) {
    throw createOfflineError("OFFLINE_OPERATION_NOT_REVIEW", "Only an operation in review can be retried after sign-in.");
  }
  const isAuthProblem = current.lastError?.code === "UNAUTHENTICATED" || current.lastError?.httpStatus === 401;
  if (!isAuthProblem) {
    throw createOfflineError(
      "OFFLINE_OPERATION_NOT_AUTH_REVIEW",
      "This operation needs lifecycle or conflict review, not a sign-in retry."
    );
  }
  return updateOperation(database, operationId, {
    syncState: SYNC_STATES.WAITING,
    attempts: 0,
    nextRetryAt: null,
    lastError: null,
    conflict: null,
    updatedAt: now
  });
}

export async function countUnsyncedOperations(database, ownerUserId) {
  const rows = await listOperationsForOwner(database, ownerUserId);
  return rows.filter(
    (op) => op.syncState === SYNC_STATES.WAITING || op.syncState === SYNC_STATES.SYNCING || op.syncState === SYNC_STATES.FAILED
  ).length;
}

export async function countPendingOperationsForTicket(database, ownerUserId, ticketId) {
  const rows = await listOperationsForOwner(database, ownerUserId);
  return rows.filter(
    (op) =>
      op.ticketId === ticketId &&
      (op.syncState === SYNC_STATES.WAITING ||
        op.syncState === SYNC_STATES.SYNCING ||
        op.syncState === SYNC_STATES.FAILED)
  ).length;
}
