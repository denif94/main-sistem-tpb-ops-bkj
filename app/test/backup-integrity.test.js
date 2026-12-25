import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  USERS,
  apiRequest,
  claim,
  createCustomerWithLocation,
  createOperationalTicket,
  headersFor,
  start,
  uploadEvidence
} from "./ticket-helpers.js";

function devEnv() {
  return { ...env, ENVIRONMENT: "development", ALLOW_DEV_AUTH_ADAPTER: "true" };
}

async function backupRequest(path, { method = "GET", actor = USERS.superuser, body } = {}) {
  return apiRequest(path, { method, actor, body, runtimeEnv: devEnv() });
}

describe("Task 06 Backup, Restore Guardrails & Failure Handling", () => {
  it("creates a private Superuser-only backup with complete operational metadata and verifies integrity", async () => {
    const { customer, location } = await createCustomerWithLocation("BKP");
    const created = await createOperationalTicket(USERS.tech1, {}, { customer, location });
    expect((await claim(created.ticketId, USERS.tech1)).status).toBe(200);
    expect((await start(created.ticketId, USERS.tech1)).status).toBe(200);
    const evidence = await uploadEvidence({
      ticketId: created.ticketId,
      actor: USERS.tech1,
      runtimeEnv: devEnv(),
      workflowStage: "PREPARE",
      category: "PREPARATION_CONTEXT"
    });

    const unauth = await apiRequest("/api/v1/admin/backups", { headers: {}, runtimeEnv: devEnv() });
    expect(unauth.status).toBe(401);
    for (const actor of [USERS.tech1, USERS.supervisor1, USERS.manager]) {
      const forbidden = await backupRequest("/api/v1/admin/backups", { actor });
      expect(forbidden.status).toBe(403);
      expect(forbidden.data.error.code).toBe("FORBIDDEN");
    }

    const createRes = await backupRequest("/api/v1/admin/backups", { method: "POST", body: {} });
    expect(createRes.status).toBe(201);
    const backup = createRes.data.data;
    expect(backup.backupId).toMatch(/^bkp_/);
    expect(backup.database.schema.migrationFiles).toHaveLength(5);
    expect(backup.database.schema.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(backup.database.rowCounts.customers).toBeGreaterThanOrEqual(1);
    expect(backup.database.rowCounts.work_locations).toBeGreaterThanOrEqual(1);
    expect(backup.database.rowCounts.users).toBeGreaterThanOrEqual(0);
    expect(backup.database.rowCounts.tickets).toBeGreaterThanOrEqual(1);
    expect(backup.database.rowCounts.ticket_events).toBeGreaterThanOrEqual(1);
    expect(backup.database.rowCounts.attachments).toBeGreaterThanOrEqual(1);
    expect(backup.database.rowCounts.mobilization_batches).toBeGreaterThanOrEqual(0);
    expect(backup.database.rowCounts.command_receipts).toBeGreaterThanOrEqual(1);
    expect(backup.objects).toBeGreaterThanOrEqual(1);
    expect(backup.database.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(backup.manifestSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(backup)).not.toMatch(/"password|"token|"cookie|Bearer /i);

    const listRes = await backupRequest("/api/v1/admin/backups");
    expect(listRes.status).toBe(200);
    expect(listRes.data.access).toBe("PRIVATE_SUPERUSER_ONLY");
    expect(listRes.data.items.some((item) => item.backupId === backup.backupId)).toBe(true);

    const verifyRes = await backupRequest(`/api/v1/admin/backups/${backup.backupId}`);
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.data.data.valid).toBe(true);
    expect(verifyRes.data.data.status).toBe("VERIFIED");
    expect(verifyRes.data.data.checkedObjects).toBe(backup.objects);
    expect(verifyRes.data.data.checkedRows).toBe(backup.database.totalRows);

    // The current database is non-empty, so the restore endpoint must refuse without changing data.
    const missingConfirm = await backupRequest(`/api/v1/admin/backups/${backup.backupId}/restore`, {
      method: "POST",
      body: {}
    });
    expect(missingConfirm.status).toBe(400);
    expect(missingConfirm.data.error.code).toBe("RESTORE_CONFIRMATION_REQUIRED");

    const evidenceBefore = await env.ATTACHMENTS.get(
      `evidence/${created.ticketId}/prepare/${evidence.attachmentId}`
    );
    const beforeBytes = new Uint8Array(await evidenceBefore.arrayBuffer());
    const nonEmptyRestore = await backupRequest(`/api/v1/admin/backups/${backup.backupId}/restore`, {
      method: "POST",
      body: { confirmBackupId: backup.backupId }
    });
    expect(nonEmptyRestore.status).toBe(409);
    expect(nonEmptyRestore.data.error.code).toBe("RESTORE_TARGET_NOT_EMPTY");
    const ticketAfter = await apiRequest(`/api/v1/tickets/${created.ticketId}`, { actor: USERS.tech1, runtimeEnv: devEnv() });
    expect(ticketAfter.status).toBe(200);
    const evidenceAfter = await env.ATTACHMENTS.get(
      `evidence/${created.ticketId}/prepare/${evidence.attachmentId}`
    );
    expect(await evidenceAfter.arrayBuffer()).toEqual(beforeBytes.buffer);

    // Private archive path is not served by the public/static route.
    const publicPath = await apiRequest(`/backups/${backup.backupId}/manifest.json`, {
      headers: { "Content-Type": "application/json" },
      runtimeEnv: devEnv()
    });
    // Unknown GET paths fall back to the SPA shell (or 404); they must never return backup artifacts.
    expect([200, 404]).toContain(publicPath.status);
    expect(publicPath.text).not.toContain(backup.backupId);
    expect(publicPath.text).not.toContain(backup.database.sha256);
    expect(publicPath.text).not.toContain("manifestSha256");

    // Restore confirmation and backup ID validation.
    const badId = await backupRequest("/api/v1/admin/backups/not-a-backup-id");
    expect(badId.status).toBe(400);
    const notFound = await backupRequest("/api/v1/admin/backups/bkp_missing_00000000");
    expect(notFound.status).toBe(404);
    expect(notFound.data.error.code).toBe("BACKUP_NOT_FOUND");

    // Corrupted backup artifact: verification must detect the hash mismatch, restore must not start.
    const archiveObjects = await env.ATTACHMENTS.list({ prefix: `backups/${backup.backupId}/objects/`, limit: 1000 });
    expect(archiveObjects.objects.length).toBeGreaterThanOrEqual(1);
    const evidenceArchiveKey = archiveObjects.objects[0].key;
    const originalArchive = await env.ATTACHMENTS.get(evidenceArchiveKey);
    const originalArchiveBytes = new Uint8Array(await originalArchive.arrayBuffer());
    const tampered = originalArchiveBytes.slice();
    tampered[0] ^= 0xff;
    await env.ATTACHMENTS.put(evidenceArchiveKey, tampered, {
      httpMetadata: originalArchive.httpMetadata,
      customMetadata: originalArchive.customMetadata
    });
    const corruptedVerify = await backupRequest(`/api/v1/admin/backups/${backup.backupId}`);
    expect(corruptedVerify.status).toBe(200);
    expect(corruptedVerify.data.data.valid).toBe(false);
    expect(corruptedVerify.data.data.status).toBe("INVALID");
    expect(corruptedVerify.data.data.errors.some((e) => e.code === "BACKUP_INVALID")).toBe(true);
    const corruptedRestore = await backupRequest(`/api/v1/admin/backups/${backup.backupId}/restore`, {
      method: "POST",
      body: { confirmBackupId: backup.backupId }
    });
    expect(corruptedRestore.status).toBe(409);
    expect(corruptedRestore.data.error.code).toBe("BACKUP_INVALID");
    await env.ATTACHMENTS.put(evidenceArchiveKey, originalArchiveBytes, {
      httpMetadata: originalArchive.httpMetadata,
      customMetadata: originalArchive.customMetadata
    });
    expect((await backupRequest(`/api/v1/admin/backups/${backup.backupId}`)).data.data.valid).toBe(true);

    // Missing artifact: backup is incomplete, not valid.
    const manifestKey = `backups/${backup.backupId}/manifest.json`;
    const originalManifest = await env.ATTACHMENTS.get(manifestKey);
    const originalManifestBytes = new Uint8Array(await originalManifest.arrayBuffer());
    await env.ATTACHMENTS.delete(evidenceArchiveKey);
    const incompleteVerify = await backupRequest(`/api/v1/admin/backups/${backup.backupId}`);
    expect(incompleteVerify.data.data.valid).toBe(false);
    expect(incompleteVerify.data.data.status).toBe("INCOMPLETE");
    const incompleteRestore = await backupRequest(`/api/v1/admin/backups/${backup.backupId}/restore`, {
      method: "POST",
      body: { confirmBackupId: backup.backupId }
    });
    expect(incompleteRestore.status).toBe(409);
    expect(incompleteRestore.data.error.code).toBe("BACKUP_INCOMPLETE");
    await env.ATTACHMENTS.put(evidenceArchiveKey, originalArchiveBytes, {
      httpMetadata: originalArchive.httpMetadata,
      customMetadata: originalArchive.customMetadata
    });

    // Corrupted manifest checksum must be invalid.
    const parsedManifest = JSON.parse(new TextDecoder().decode(originalManifestBytes));
    parsedManifest.manifestSha256 = "0".repeat(64);
    await env.ATTACHMENTS.put(manifestKey, JSON.stringify(parsedManifest), {
      httpMetadata: { contentType: "application/json" },
      customMetadata: { backupId: backup.backupId, artifactType: "backup-manifest" }
    });
    const badManifest = await backupRequest(`/api/v1/admin/backups/${backup.backupId}`);
    expect(badManifest.data.data.valid).toBe(false);
    expect(badManifest.data.data.status).toBe("INVALID");

    // Missing manifest (interrupted backup) is detected as incomplete in list and verify.
    await env.ATTACHMENTS.delete(manifestKey);
    const interruptedId = backup.backupId;
    const interruptedList = await backupRequest("/api/v1/admin/backups");
    expect(
      interruptedList.data.items.find((item) => item.backupId === interruptedId)?.status
    ).toBe("INCOMPLETE");
    const interruptedVerify = await backupRequest(`/api/v1/admin/backups/${interruptedId}`);
    expect(interruptedVerify.data.data.valid).toBe(false);
    expect(interruptedVerify.data.data.status).toBe("INCOMPLETE");
    await env.ATTACHMENTS.put(manifestKey, originalManifestBytes, {
      httpMetadata: originalManifest.httpMetadata,
      customMetadata: originalManifest.customMetadata
    });
  }, 60000);
});
