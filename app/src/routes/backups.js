import { requireAuthenticated, ROLES } from "../auth/authorization.js";
import {
  createBackup,
  listBackups,
  restoreBackup,
  verifyBackup
} from "../db/backup-repository.js";
import { runIntegrityCheck } from "../db/integrity-repository.js";
import { ApiError, ERROR_CODES } from "../lib/errors.js";
import { logEvent } from "../lib/logger.js";
import { jsonResponse, readJsonBody } from "../lib/response.js";

async function requireSuperuser(request, env, authAdapter) {
  const actor = await requireAuthenticated(request, env, authAdapter);
  if (actor.role !== ROLES.SUPERUSER) {
    throw new ApiError(403, ERROR_CODES.FORBIDDEN, "Only a Superuser can manage backups or run integrity checks.");
  }
  return actor;
}

export async function handleListBackups(request, env, correlationId, authAdapter) {
  await requireSuperuser(request, env, authAdapter);
  const items = await listBackups(env);
  return jsonResponse({ items, access: "PRIVATE_SUPERUSER_ONLY" }, 200, correlationId);
}

export async function handleCreateBackup(request, env, correlationId, authAdapter) {
  const actor = await requireSuperuser(request, env, authAdapter);
  const body = await readJsonBody(request);
  const extra = Object.keys(body).filter((key) => key !== "label");
  if (extra.length > 0) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, `Unsupported backup field(s): ${extra.join(", ")}.`);
  }
  const backup = await createBackup(env, { actor, correlationId, now: Date.now() });
  return jsonResponse({ data: backup }, 201, correlationId);
}

export async function handleVerifyBackup(request, env, backupId, correlationId, authAdapter) {
  await requireSuperuser(request, env, authAdapter);
  const result = await verifyBackup(env, backupId);
  return jsonResponse({ data: result }, 200, correlationId);
}

export async function handleRestoreBackup(request, env, backupId, correlationId, authAdapter) {
  const actor = await requireSuperuser(request, env, authAdapter);
  const body = await readJsonBody(request);
  const extra = Object.keys(body).filter((key) => key !== "confirmBackupId");
  if (extra.length > 0) {
    throw new ApiError(400, ERROR_CODES.VALIDATION_ERROR, `Unsupported restore field(s): ${extra.join(", ")}.`);
  }
  const result = await restoreBackup(env, backupId, {
    actor,
    confirmBackupId: body.confirmBackupId ?? null,
    correlationId,
    now: Date.now()
  });
  return jsonResponse({ data: result }, 200, correlationId);
}

export async function handleIntegrityCheck(request, env, correlationId, authAdapter) {
  await requireSuperuser(request, env, authAdapter);
  const result = await runIntegrityCheck(env, { now: Date.now() });
  if (result.summary.byClassification.confirmed_corruption > 0) {
    logEvent("error", "data_integrity_violation", {
      correlationId,
      confirmedCorruption: result.summary.byClassification.confirmed_corruption,
      recoverable: result.summary.byClassification.recoverable_inconsistency
    });
  }
  return jsonResponse({ data: result }, 200, correlationId);
}
