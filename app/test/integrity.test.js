import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { runIntegrityCheck } from "../src/db/integrity-repository.js";
import { insertUser, login, uniqueName } from "./auth-helpers.js";
import {
  USERS,
  apiRequest,
  claim,
  createCustomerWithLocation,
  createOperationalTicket,
  start,
  uploadEvidence
} from "./ticket-helpers.js";

function devEnv() {
  return { ...env, ENVIRONMENT: "development", ALLOW_DEV_AUTH_ADAPTER: "true" };
}

describe("Task 06 Data Integrity Checking", () => {
  it("is read-only, Superuser-only, and classifies missing, orphaned, mismatched and inactive-access findings", async () => {
    // Clean baseline before injecting integrity faults.
    const clean = await runIntegrityCheck(env, { now: Date.now() });
    expect(clean.readOnly).toBe(true);
    expect(clean.autoRepairPerformed).toBe(false);
    expect(clean.summary.byClassification.confirmed_corruption).toBe(0);
    expect(clean.summary.byClassification.recoverable_inconsistency).toBe(0);

    const unauth = await apiRequest("/api/v1/admin/integrity", { headers: {}, runtimeEnv: devEnv() });
    expect(unauth.status).toBe(401);
    for (const actor of [USERS.tech1, USERS.supervisor1, USERS.manager]) {
      const res = await apiRequest("/api/v1/admin/integrity", { actor, runtimeEnv: devEnv() });
      expect(res.status).toBe(403);
    }
    const allowed = await apiRequest("/api/v1/admin/integrity", { actor: USERS.superuser, runtimeEnv: devEnv() });
    expect(allowed.status).toBe(200);
    expect(allowed.data.data.summary.byClassification.confirmed_corruption).toBe(0);

    const { customer, location } = await createCustomerWithLocation("INT");
    const created = await createOperationalTicket(USERS.tech1, {}, { customer, location });
    await claim(created.ticketId, USERS.tech1);
    await start(created.ticketId, USERS.tech1);
    const evidence = await uploadEvidence({
      ticketId: created.ticketId,
      actor: USERS.tech1,
      runtimeEnv: devEnv(),
      workflowStage: "PREPARE",
      category: "PREPARATION_CONTEXT"
    });
    const objectKey = `evidence/${created.ticketId}/prepare/${evidence.attachmentId}`;
    const original = await env.ATTACHMENTS.get(objectKey);
    const originalBytes = new Uint8Array(await original.arrayBuffer());

    // Missing evidence object -> recoverable inconsistency.
    await env.ATTACHMENTS.delete(objectKey);
    const missingScan = await runIntegrityCheck(env, { now: Date.now() });
    const missing = missingScan.findings.find((f) => f.code === "ATTACHMENT_OBJECT_MISSING");
    expect(missing?.classification).toBe("recoverable_inconsistency");
    expect(missingScan.summary.byClassification.recoverable_inconsistency).toBeGreaterThanOrEqual(1);
    const attachmentCountBefore = (await env.DB.prepare("SELECT COUNT(*) AS n FROM attachments").first()).n;
    expect(attachmentCountBefore).toBeGreaterThanOrEqual(1);
    expect((await env.DB.prepare("SELECT upload_state FROM attachments WHERE attachment_id = ?").bind(evidence.attachmentId).first()).upload_state).toBe("VERIFIED");

    // Orphaned R2 object -> warning requiring manual review, never auto-deleted.
    const orphanKey = "evidence/orphan/task06-synthetic";
    await env.ATTACHMENTS.put(orphanKey, new Uint8Array([1, 2, 3]));
    const orphanScan = await runIntegrityCheck(env, { now: Date.now() });
    const orphan = orphanScan.findings.find((f) => f.code === "ORPHANED_EVIDENCE_OBJECT");
    expect(orphan?.classification).toBe("warning_manual_review");
    expect(orphan?.entityId).toBe(orphanKey);
    expect(await env.ATTACHMENTS.get(orphanKey)).not.toBeNull();
    await env.ATTACHMENTS.delete(orphanKey);

    // Object hash mismatch -> confirmed corruption.
    const tampered = originalBytes.slice();
    tampered[0] ^= 0xff;
    await env.ATTACHMENTS.put(objectKey, tampered, { httpMetadata: original.httpMetadata });
    const mismatchScan = await runIntegrityCheck(env, { now: Date.now() });
    const mismatch = mismatchScan.findings.find((f) => f.code === "ATTACHMENT_OBJECT_HASH_MISMATCH");
    expect(mismatch?.classification).toBe("confirmed_corruption");
    expect(mismatchScan.summary.integrityOk).toBe(false);
    await env.ATTACHMENTS.put(objectKey, originalBytes, {
      httpMetadata: original.httpMetadata,
      customMetadata: original.customMetadata
    });

    // Incomplete upload still within normal window -> expected historical state.
    const intentRes = await apiRequest("/api/v1/attachments/upload-intents", {
      method: "POST",
      actor: USERS.tech1,
      runtimeEnv: devEnv(),
      body: {
        clientAttachmentId: `local-int-${crypto.randomUUID()}`,
        entityType: "TICKET",
        entityId: created.ticketId,
        workflowStage: "PREPARE",
        category: "PREPARATION_CONTEXT",
        mediaType: "image/jpeg",
        byteSize: 100,
        sha256: "a".repeat(64),
        capturedAt: Date.now(),
        source: "CAMERA",
        fileName: "intent-only.jpg"
      }
    });
    expect(intentRes.status).toBe(201);
    const intentScan = await runIntegrityCheck(env, { now: Date.now() });
    const pending = intentScan.findings.find((f) => f.code === "ATTACHMENT_UPLOAD_INCOMPLETE");
    expect(pending?.classification).toBe("expected_historical_state");

    // Inactive account that keeps an active session -> confirmed corruption.
    const username = uniqueName("integrity");
    const inactive = await insertUser({ username, role: "TECHNICIAN", status: "ACTIVE", password: "Synthetic#Pass1234", locationIds: [location.workLocationId] });
    const loginRes = await login(username, "Synthetic#Pass1234", { runtimeEnv: devEnv() });
    expect(loginRes.status).toBe(200);
    const now = Date.now();
    await env.DB.prepare("UPDATE users SET status = 'INACTIVE', updated_at = ? WHERE user_id = ?")
      .bind(now, inactive.userId)
      .run();
    const inactiveScan = await runIntegrityCheck(env, { now });
    const inactiveFinding = inactiveScan.findings.find(
      (f) => f.code === "INACTIVE_USER_ACTIVE_SESSION" && f.entityId === inactive.userId
    );
    expect(inactiveFinding?.classification).toBe("confirmed_corruption");

    // Inactive user with active location scope -> warning manual review.
    const inactiveWithScope = await insertUser({
      username: uniqueName("scope"),
      role: "TECHNICIAN",
      status: "INACTIVE",
      locationIds: [location.workLocationId]
    });
    const scopeScan = await runIntegrityCheck(env, { now });
    const scopeFinding = scopeScan.findings.find(
      (f) => f.code === "USER_LOCATION_SCOPE_INVALID" && f.details?.userId === inactiveWithScope.userId
    );
    expect(scopeFinding?.classification).toBe("warning_manual_review");

    // The scan does not delete or rewrite records or objects.
    const attachmentCountAfter = (await env.DB.prepare("SELECT COUNT(*) AS n FROM attachments").first()).n;
    expect(attachmentCountAfter).toBeGreaterThanOrEqual(attachmentCountBefore);
    expect((await env.DB.prepare("SELECT status FROM users WHERE user_id = ?").bind(inactive.userId).first()).status).toBe("INACTIVE");
  }, 60000);
});
