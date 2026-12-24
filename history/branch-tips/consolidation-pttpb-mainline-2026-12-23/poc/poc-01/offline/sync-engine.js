import { listReadyCommands } from "./outbox-store.js";
import {
  decryptOfflineCommand,
  acknowledgeEncryptedAcceptedCommand,
  markEncryptedCommandConflict,
  markEncryptedCommandRejected
} from "./secure-outbox.js";

function validateOutcome(response, command) {
  if (!response || response.commandId !== command.commandId ||
      response.ticketId !== command.ticketId ||
      !["ACCEPTED", "CONFLICT", "REJECTED"].includes(response.outcome)) {
    throw new Error("SYNC_RESPONSE_MISMATCH");
  }
  if (response.outcome === "ACCEPTED" &&
      (!Number.isSafeInteger(response.version) || response.version < 0)) {
    throw new Error("INVALID_SYNC_ACCEPTED_RESPONSE");
  }
  if (response.outcome !== "ACCEPTED" &&
      (typeof response.code !== "string" || !response.code.trim())) {
    throw new Error("INVALID_SYNC_ERROR_RESPONSE");
  }
}

export async function syncReadyCommands({ db, key, transport, batchSize }) {
  if (!db || !key || typeof transport?.submitCommands !== "function") {
    throw new Error("SYNC_DATABASE_KEY_AND_TRANSPORT_REQUIRED");
  }
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) {
    throw new Error("SYNC_BATCH_SIZE_MUST_BE_1_TO_100");
  }

  const page = await listReadyCommands(db, { limit: batchSize });
  if (page.items.length === 0) {
    return { submitted: 0, hasMore: false, outcomes: [] };
  }

  const commands = [];
  for (const record of page.items) {
    const payload = await decryptOfflineCommand(record, key);
    commands.push({
      commandId: record.commandId,
      ticketId: record.ticketId,
      commandType: record.commandType,
      expectedVersion: record.expectedVersion,
      payloadSha256: record.payloadSha256,
      payload,
      evidenceIds: [...record.evidenceIds],
      createdAt: record.createdAt
    });
  }

  // A transport error means the acknowledgement may have been lost. Leave every
  // local command READY and retry with the same immutable command IDs.
  const responses = await transport.submitCommands(commands);
  if (!Array.isArray(responses)) throw new Error("INVALID_SYNC_RESPONSE_BATCH");

  const commandById = new Map(commands.map(command => [command.commandId, command]));
  const responseById = new Map();
  for (const response of responses) {
    const command = commandById.get(response?.commandId);
    if (!command || responseById.has(response.commandId)) {
      throw new Error("SYNC_RESPONSE_MISMATCH");
    }
    validateOutcome(response, command);
    responseById.set(response.commandId, response);
  }

  const outcomes = [];
  for (const command of commands) {
    const response = responseById.get(command.commandId);
    if (!response) {
      outcomes.push({ commandId: command.commandId, outcome: "NO_RESULT_RETRY" });
      continue;
    }

    if (response.outcome === "ACCEPTED") {
      await acknowledgeEncryptedAcceptedCommand(db, command.commandId, {
        ok: true,
        ticketId: response.ticketId,
        version: response.version,
        status: response.status
      }, key);
    } else if (response.outcome === "CONFLICT") {
      await markEncryptedCommandConflict(db, command.commandId, {
        ok: false,
        code: response.code,
        currentVersion: response.currentVersion,
        currentStatus: response.currentStatus,
        reasonCode: response.reasonCode
      }, key);
    } else {
      await markEncryptedCommandRejected(db, command.commandId, {
        ok: false,
        code: response.code,
        reasonCode: response.reasonCode
      }, key);
    }
    outcomes.push({ commandId: command.commandId, outcome: response.outcome });
  }

  return {
    submitted: commands.length,
    hasMore: page.hasMore,
    outcomes
  };
}
