import {
  SYNC_STATES,
  UPLOAD_STATES,
  countUnsyncedOperations,
  getLocalEvidence,
  getOperation,
  listOperationsForOwner,
  markEvidenceUploaded,
  markOperationAccepted,
  markOperationFailed,
  markOperationNeedsReview,
  updateLocalEvidence,
  updateOperation,
  verifyLocalEvidenceFile
} from "./offline-store.js";

const SYNC_BATCH_LIMIT = 10;
const RETRY_BASE_MS = 5000;
const RETRY_MAX_MS = 5 * 60 * 1000;
const CONFLICT_CODES = new Set(["STALE_VERSION", "IDEMPOTENCY_KEY_REUSED", "INVALID_STATE_TRANSITION", "TICKET_NOT_ACTIONABLE"]);

const PERMANENT_LOCAL_CODES = new Set([
  "OFFLINE_EVIDENCE_MISSING",
  "OFFLINE_EVIDENCE_CORRUPTED",
  "OFFLINE_EVIDENCE_NOT_FOUND",
  "OFFLINE_EVIDENCE_INTEGRITY_MISMATCH",
  "OFFLINE_INVALID_OPERATION",
  "OFFLINE_INVALID_EVIDENCE",
  "OFFLINE_STORAGE_UNAVAILABLE",
  "OFFLINE_STORAGE_QUOTA_EXCEEDED"
]);

export function isRetryableSyncError(error) {
  if (!error) return true;
  if (error.code && PERMANENT_LOCAL_CODES.has(error.code)) return false;
  if (error.code === "NETWORK_ERROR" || error.code === "UNAUTHENTICATED" || error.code === "INTERNAL_ERROR") return true;
  if (typeof error.status === "number") return error.status >= 500 || error.status === 429;
  return true;
}

export function retryDelayMs(attempt, now = Date.now()) {
  const exp = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(Math.max(attempt, 0), 6));
  return now + exp;
}

function isApiClientError(error) {
  return error && typeof error.status === "number" && typeof error.code === "string";
}

function collectLocalEvidenceIds(payload) {
  const ids = new Set();
  const add = (value) => {
    if (typeof value === "string" && value.startsWith("lev_")) ids.add(value);
  };
  const p = payload ?? {};
  if (Array.isArray(p.evidenceAttachmentIds)) p.evidenceAttachmentIds.forEach(add);
  if (Array.isArray(p.attachmentIds)) p.attachmentIds.forEach(add);
  if (p.finalOutputAttachmentId) add(p.finalOutputAttachmentId);
  if (Array.isArray(p.identityChanges)) {
    for (const change of p.identityChanges) {
      add(change?.oldEvidenceAttachmentId);
      add(change?.newEvidenceAttachmentId);
    }
  }
  return [...ids];
}

function resolveEvidencePayload(payload, evidenceMap) {
  const mapId = (id) => {
    if (typeof id !== "string") return id;
    if (!id.startsWith("lev_")) return id;
    const ev = evidenceMap.get(id);
    if (!ev?.serverAttachmentId) {
      const err = new Error("Local evidence has not been uploaded successfully.");
      err.code = "OFFLINE_EVIDENCE_MISSING";
      err.status = 400;
      throw err;
    }
    return ev.serverAttachmentId;
  };
  const copy = JSON.parse(JSON.stringify(payload ?? {}));
  if (Array.isArray(copy.evidenceAttachmentIds)) {
    copy.evidenceAttachmentIds = copy.evidenceAttachmentIds.map(mapId);
  }
  if (Array.isArray(copy.attachmentIds)) {
    copy.attachmentIds = copy.attachmentIds.map(mapId);
  }
  if (copy.finalOutputAttachmentId) {
    copy.finalOutputAttachmentId = mapId(copy.finalOutputAttachmentId);
  }
  if (Array.isArray(copy.identityChanges)) {
    copy.identityChanges = copy.identityChanges.map((change) => ({
      ...change,
      oldEvidenceAttachmentId: mapId(change.oldEvidenceAttachmentId),
      newEvidenceAttachmentId: mapId(change.newEvidenceAttachmentId)
    }));
  }
  return copy;
}

async function uploadOneEvidence({ db, api, evidence, now }) {
  if (evidence.uploadState === UPLOAD_STATES.UPLOADED_VERIFIED && evidence.serverAttachmentId) {
    return evidence;
  }
  await verifyLocalEvidenceFile(evidence);
  const bytes = new Uint8Array(await evidence.blob.arrayBuffer());
  await updateLocalEvidence(db, evidence.localEvidenceId, {
    uploadAttempts: Number(evidence.uploadAttempts ?? 0) + 1,
    updatedAt: now
  });

  const intent = await api.createAttachmentUploadIntent({
    clientAttachmentId: evidence.localEvidenceId,
    entityType: "TICKET",
    entityId: evidence.ticketId,
    workflowStage: evidence.workflowStage,
    category: evidence.category,
    ...(evidence.otherDescription ? { otherDescription: evidence.otherDescription } : {}),
    mediaType: evidence.mediaType,
    byteSize: evidence.byteSize,
    sha256: evidence.sha256,
    capturedAt: evidence.capturedAt,
    source: evidence.source,
    fileName: evidence.fileName
  });
  const attachment = intent.data;
  if (!attachment?.attachmentId) {
    throw Object.assign(new Error("Upload intent response did not contain an attachment ID."), {
      code: "INVALID_UPLOAD_RESPONSE",
      status: 502
    });
  }
  if (attachment.uploadState === "VERIFIED") {
    return markEvidenceUploaded(db, evidence.localEvidenceId, {
      attachmentId: attachment.attachmentId,
      serverSha256: evidence.sha256,
      now
    });
  }
  await api.uploadAttachmentContent(attachment.attachmentId, bytes, {
    uploadToken: intent.uploadToken ?? null,
    contentType: evidence.mediaType
  });
  const confirmed = await api.confirmAttachment(attachment.attachmentId);
  if (confirmed?.data?.uploadState !== "VERIFIED") {
    throw Object.assign(new Error("Attachment was not verified by the server."), {
      code: "ATTACHMENT_INTEGRITY_FAILED",
      status: 409
    });
  }
  return markEvidenceUploaded(db, evidence.localEvidenceId, {
    attachmentId: attachment.attachmentId,
    serverSha256: evidence.sha256,
    now
  });
}

function sortOperations(ops) {
  return [...ops].sort((a, b) => a.createdAt - b.createdAt || a.operationId.localeCompare(b.operationId));
}

function ticketOrderReady(operations, candidate) {
  const sameTicket = sortOperations(operations.filter((op) => op.ticketId === candidate.ticketId));
  const index = sameTicket.findIndex((op) => op.operationId === candidate.operationId);
  for (let i = 0; i < index; i++) {
    const prior = sameTicket[i];
    if (prior.syncState === SYNC_STATES.SYNCED) continue;
    // A review operation that was explicitly superseded by a requeued operation
    // no longer blocks the new operation (the old record and its evidence are preserved).
    const successor = sameTicket.find((op) => op.supersedesOperationId === prior.operationId);
    if (prior.syncState === SYNC_STATES.REVIEW && successor) continue;
    return false;
  }
  return true;
}

/**
 * Synchronizes due local operations for one user.
 * - Evidence uploads happen before their workflow command.
 * - At most 10 commands are submitted per sync request.
 * - A command is marked SYNCED only after server ACCEPTED confirmation.
 * - Conflicts and permanent failures move to REQUIRES_REVIEW and preserve evidence.
 * - Network failures leave FAILED operations retryable with the same operationId.
 */
export async function synchronizeQueue({
  db,
  api,
  ownerUserId,
  online = true,
  now = () => Date.now(),
  eventSink = null
}) {
  const summary = {
    offline: false,
    processed: 0,
    accepted: 0,
    conflicts: 0,
    failed: 0,
    needsReview: 0,
    skipped: 0,
    authRequired: false
  };
  if (!online) {
    summary.offline = true;
    return summary;
  }
  const emit = (event) => {
    if (typeof eventSink === "function") eventSink(event);
  };

  let operations = await listOperationsForOwner(db, ownerUserId);
  const nowMs = now();
  // Recover from a previous interrupted sync: the same operationId will be retried.
  for (const op of operations) {
    if (op.syncState === SYNC_STATES.SYNCING) {
      await markOperationFailed(
        db,
        op.operationId,
        { code: "SYNC_INTERRUPTED", message: "Previous synchronization was interrupted. Retrying with the same operation ID.", retryable: true },
        { attempts: Number(op.attempts ?? 0), nextRetryAt: nowMs, now: nowMs }
      );
    }
  }
  operations = await listOperationsForOwner(db, ownerUserId);
  const eligible = sortOperations(operations).filter((op) => {
    if (op.syncState === SYNC_STATES.WAITING) return true;
    if (op.syncState === SYNC_STATES.FAILED && op.lastError?.retryable !== false) {
      return !op.nextRetryAt || op.nextRetryAt <= nowMs;
    }
    return false;
  });

  const blockedTickets = new Set();
  const chunk = [];
  for (const op of eligible) {
    if (blockedTickets.has(op.ticketId)) {
      summary.skipped += 1;
      continue;
    }
    if (!ticketOrderReady(operations, op)) {
      summary.skipped += 1;
      continue;
    }
    chunk.push(op);
    if (chunk.length >= SYNC_BATCH_LIMIT) break;
  }
  if (chunk.length === 0) return summary;

  const readyCommands = [];
  const uploadedEvidence = new Map();

  for (const op of chunk) {
    if (blockedTickets.has(op.ticketId)) {
      summary.skipped += 1;
      continue;
    }
    const currentNow = now();
    await updateOperation(db, op.operationId, {
      syncState: SYNC_STATES.SYNCING,
      updatedAt: currentNow
    });
    try {
      const neededEvidenceIds = new Set([...(op.evidenceIds ?? []), ...collectLocalEvidenceIds(op.payload)]);
      for (const evidenceId of neededEvidenceIds) {
        let evidence = uploadedEvidence.get(evidenceId) ?? (await getLocalEvidence(db, evidenceId));
        if (!evidence) {
          throw Object.assign(new Error("Local evidence record is missing."), {
            code: "OFFLINE_EVIDENCE_MISSING",
            status: 400
          });
        }
        evidence = await uploadOneEvidence({ db, api, evidence, now: currentNow });
        uploadedEvidence.set(evidenceId, evidence);
      }
      const resolvedPayload = resolveEvidencePayload(op.payload, uploadedEvidence);
      readyCommands.push({
        operationId: op.operationId,
        command: {
          commandId: op.operationId,
          schemaVersion: 1,
          ticketId: op.ticketId,
          commandType: op.commandType,
          expectedVersion: op.expectedVersion,
          payload: resolvedPayload
        }
      });
    } catch (error) {
      blockedTickets.add(op.ticketId);
      summary.processed += 1;
      const apiError = isApiClientError(error) ? error : null;
      const retryable = apiError ? isRetryableSyncError(apiError) : isRetryableSyncError(error);
      if (apiError && apiError.status === 401) summary.authRequired = true;
      if (retryable && !apiError) {
        const attempts = Number(op.attempts ?? 0) + 1;
        await markOperationFailed(
          db,
          op.operationId,
          { code: error.code || "NETWORK_ERROR", message: error.message, retryable: true },
          { attempts, nextRetryAt: retryDelayMs(attempts, currentNow), now: currentNow }
        );
        summary.failed += 1;
      } else if (apiError && (apiError.status >= 500 || apiError.status === 429)) {
        const attempts = Number(op.attempts ?? 0) + 1;
        await markOperationFailed(
          db,
          op.operationId,
          { code: apiError.code, message: apiError.message, retryable: true, httpStatus: apiError.status },
          { attempts, nextRetryAt: retryDelayMs(attempts, currentNow), now: currentNow }
        );
        summary.failed += 1;
      } else {
        await markOperationNeedsReview(
          db,
          op.operationId,
          {
            code: apiError?.code ?? error.code ?? "OFFLINE_EVIDENCE_ERROR",
            message: apiError?.message ?? error.message,
            httpStatus: apiError?.status ?? null
          },
          { now: currentNow }
        );
        summary.needsReview += 1;
      }
      emit({ type: "operation_failed", operationId: op.operationId, code: error.code ?? null });
      if (apiError && apiError.status === 401) {
        // Authentication failure blocks this sync attempt; keep remaining queued.
        break;
      }
    }
  }

  if (readyCommands.length === 0) return summary;

  let results = null;
  try {
    const response = await api.syncCommands(readyCommands.map((item) => item.command));
    results = Array.isArray(response?.results) ? response.results : null;
    if (!results) {
      throw Object.assign(new Error("Sync response did not contain results."), {
        code: "INVALID_SYNC_RESPONSE",
        status: 502
      });
    }
  } catch (error) {
    const currentNow = now();
    const apiError = isApiClientError(error) ? error : null;
    if (apiError && apiError.status === 401) summary.authRequired = true;
    for (const item of readyCommands) {
      const op = await getOperation(db, item.operationId);
      if (!op) continue;
      summary.processed += 1;
      if (apiError && apiError.status < 500 && apiError.status !== 429) {
        await markOperationNeedsReview(
          db,
          op.operationId,
          { code: apiError.code, message: apiError.message, httpStatus: apiError.status },
          { now: currentNow }
        );
        summary.needsReview += 1;
      } else {
        const attempts = Number(op.attempts ?? 0) + 1;
        await markOperationFailed(
          db,
          op.operationId,
          {
            code: apiError?.code ?? error.code ?? "NETWORK_ERROR",
            message: apiError?.message ?? "Network connection failed while submitting synchronized work. Retry with the same operation ID.",
            retryable: true,
            httpStatus: apiError?.status ?? null
          },
          { attempts, nextRetryAt: retryDelayMs(attempts, currentNow), now: currentNow }
        );
        summary.failed += 1;
      }
    }
    return summary;
  }

  const byId = new Map();
  for (const result of results) {
    if (!result || typeof result.commandId !== "string" || byId.has(result.commandId)) continue;
    byId.set(result.commandId, result);
  }
  const currentNow = now();
  for (const item of readyCommands) {
    const result = byId.get(item.operationId);
    const op = await getOperation(db, item.operationId);
    if (!op) continue;
    summary.processed += 1;
    if (!result) {
      const attempts = Number(op.attempts ?? 0) + 1;
      await markOperationFailed(
        db,
        op.operationId,
        { code: "SYNC_RESULT_MISSING", message: "Server did not return a result for this operation. Retry with the same operation ID.", retryable: true },
        { attempts, nextRetryAt: retryDelayMs(attempts, currentNow), now: currentNow }
      );
      summary.failed += 1;
      continue;
    }
    if (result.outcome === "ACCEPTED") {
      await markOperationAccepted(
        db,
        op.operationId,
        {
          version: result.entity?.version ?? result.body?.entity?.version ?? null,
          status: result.entity?.status ?? result.body?.entity?.status ?? null,
          entity: result.entity ?? result.body?.entity ?? null,
          replayed: Boolean(result.replayed)
        },
        { now: currentNow }
      );
      summary.accepted += 1;
      emit({ type: "operation_accepted", operationId: op.operationId });
    } else if (result.outcome === "CONFLICT" || CONFLICT_CODES.has(result.errorCode)) {
      await markOperationNeedsReview(
        db,
        op.operationId,
        {
          code: result.errorCode ?? "CONFLICT",
          message: result.message ?? "The server state changed. Review the Ticket and requeue with a fresh version if needed.",
          httpStatus: result.httpStatus ?? 409,
          canonical: result.canonical ?? null
        },
        { now: currentNow }
      );
      summary.needsReview += 1;
      summary.conflicts += 1;
      emit({ type: "operation_conflict", operationId: op.operationId });
    } else if (result.outcome === "FAILED" || result.retryable === true) {
      const attempts = Number(op.attempts ?? 0) + 1;
      await markOperationFailed(
        db,
        op.operationId,
        {
          code: result.errorCode ?? "TEMP_FAILURE",
          message: result.message ?? "Temporary server failure. Retry with the same operation ID.",
          retryable: true,
          httpStatus: result.httpStatus ?? 500
        },
        { attempts, nextRetryAt: retryDelayMs(attempts, currentNow), now: currentNow }
      );
      summary.failed += 1;
    } else {
      await markOperationNeedsReview(
        db,
        op.operationId,
        {
          code: result.errorCode ?? "REJECTED",
          message: result.message ?? "This operation was rejected by the server.",
          httpStatus: result.httpStatus ?? 400,
          canonical: result.canonical ?? null
        },
        { now: currentNow }
      );
      summary.needsReview += 1;
    }
  }
  return summary;
}

export { countUnsyncedOperations, SYNC_BATCH_LIMIT };
