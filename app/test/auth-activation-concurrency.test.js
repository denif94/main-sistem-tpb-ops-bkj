import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { sha256Hex, verifyPassword } from "../src/auth/password.js";
import { apiRequest, insertUser, login, loginOk, uniqueName } from "./auth-helpers.js";

async function issueActivationCode(username, targetUserId) {
  const superSession = await loginOk(username, "SuperPass123");
  const issue = await apiRequest(`/api/v1/admin/users/${targetUserId}/activation-code`, {
    method: "POST",
    cookie: superSession.cookie,
    body: {}
  });
  expect(issue.status).toBe(200);
  return issue.data.data.activationCode;
}

async function credentialFor(userId) {
  return env.DB.prepare(`SELECT * FROM user_credentials WHERE user_id = ?`).bind(userId).first();
}

async function activationAuditCount(userId) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM audit_events WHERE action_code = 'ACCOUNT_ACTIVATED' AND entity_id = ?`
  )
    .bind(userId)
    .first();
  return Number(row.cnt);
}

describe("Task 08 Account Activation Concurrency (M-06)", () => {
  it("allows exactly one of two simultaneous activations with the same code", async () => {
    const superName = uniqueName("act-su");
    await insertUser({ username: superName, role: "SUPERUSER", password: "SuperPass123" });
    const targetName = uniqueName("act-race");
    const target = await insertUser({ username: targetName, role: "TECHNICIAN", password: null });
    const code = await issueActivationCode(superName, target.userId);

    const passwordA = "ConcurrentWinnerA1";
    const passwordB = "ConcurrentWinnerB2";
    const [resA, resB] = await Promise.all([
      apiRequest("/api/v1/auth/activate", {
        method: "POST",
        body: { username: targetName, activationCode: code, newPassword: passwordA }
      }),
      apiRequest("/api/v1/auth/activate", {
        method: "POST",
        body: { username: targetName, activationCode: code, newPassword: passwordB }
      })
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 400]);

    const winner = resA.status === 200 ? resA : resB;
    const loser = resA.status === 200 ? resB : resA;
    const winnerPassword = resA.status === 200 ? passwordA : passwordB;
    const loserPassword = resA.status === 200 ? passwordB : passwordA;

    expect(winner.data.data.userId).toBe(target.userId);
    expect(loser.data.error.code).toBe("ACTIVATION_CODE_INVALID");

    // Stored credentials match only the successful request.
    const cred = await credentialFor(target.userId);
    expect(cred).toBeTruthy();
    expect(await verifyPassword(winnerPassword, cred.password_salt, cred.password_hash, cred.password_iterations)).toBe(true);
    expect(await verifyPassword(loserPassword, cred.password_salt, cred.password_hash, cred.password_iterations)).toBe(false);

    // Exactly one audit row and one consumed code; the losing request added nothing.
    expect(await activationAuditCount(target.userId)).toBe(1);
    const consumed = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM user_activation_codes WHERE user_id = ? AND used_at IS NOT NULL`
    )
      .bind(target.userId)
      .first();
    expect(Number(consumed.cnt)).toBe(1);

    const winnerLogin = await login(targetName, winnerPassword);
    expect(winnerLogin.status).toBe(200);
    const loserLogin = await login(targetName, loserPassword);
    expect(loserLogin.status).toBe(401);
    expect(loserLogin.data.error.code).toBe("INVALID_CREDENTIALS");
  });

  it("rejects an invalid activation code without creating credentials or audit rows", async () => {
    const superName = uniqueName("act-su-invalid");
    await insertUser({ username: superName, role: "SUPERUSER", password: "SuperPass123" });
    const targetName = uniqueName("act-invalid");
    const target = await insertUser({ username: targetName, role: "TECHNICIAN", password: null });
    await issueActivationCode(superName, target.userId);

    const res = await apiRequest("/api/v1/auth/activate", {
      method: "POST",
      body: { username: targetName, activationCode: "AAAA-BBBB-CCCC-DDDD-EEEE", newPassword: "NewPassword123" }
    });
    expect(res.status).toBe(400);
    expect(res.data.error.code).toBe("ACTIVATION_CODE_INVALID");
    expect(await credentialFor(target.userId)).toBeFalsy();
    expect(await activationAuditCount(target.userId)).toBe(0);
  });

  it("rejects an already-used code without changing credentials or audit history", async () => {
    const superName = uniqueName("act-su-reuse");
    await insertUser({ username: superName, role: "SUPERUSER", password: "SuperPass123" });
    const targetName = uniqueName("act-reuse");
    const target = await insertUser({ username: targetName, role: "TECHNICIAN", password: null });
    const code = await issueActivationCode(superName, target.userId);

    const first = await apiRequest("/api/v1/auth/activate", {
      method: "POST",
      body: { username: targetName, activationCode: code, newPassword: "FirstPassword123" }
    });
    expect(first.status).toBe(200);

    const credBefore = await credentialFor(target.userId);
    expect(credBefore).toBeTruthy();
    const auditBefore = await activationAuditCount(target.userId);
    expect(auditBefore).toBe(1);

    const reuse = await apiRequest("/api/v1/auth/activate", {
      method: "POST",
      body: { username: targetName, activationCode: code, newPassword: "SecondPassword456" }
    });
    expect(reuse.status).toBe(400);
    expect(reuse.data.error.code).toBe("ACTIVATION_CODE_INVALID");

    const credAfter = await credentialFor(target.userId);
    expect(credAfter.password_hash).toBe(credBefore.password_hash);
    expect(credAfter.password_salt).toBe(credBefore.password_salt);
    expect(credAfter.password_iterations).toBe(credBefore.password_iterations);
    expect(credAfter.password_changed_at).toBe(credBefore.password_changed_at);
    expect(credAfter.updated_at).toBe(credBefore.updated_at);
    expect(await activationAuditCount(target.userId)).toBe(auditBefore);

    expect((await login(targetName, "FirstPassword123")).status).toBe(200);
    const secondLogin = await login(targetName, "SecondPassword456");
    expect(secondLogin.status).toBe(401);
  });

  it("rejects an expired code without changing credentials or audit history", async () => {
    const targetName = uniqueName("act-expired");
    const target = await insertUser({ username: targetName, role: "TECHNICIAN", password: null });
    const code = `EEEE-${uniqueName("x").toUpperCase().replace(/[^0-9A-F]/g, "0").slice(0, 4)}-0000-0000-0000`;
    const codeHash = await sha256Hex(code);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO user_activation_codes (code_id, user_id, code_hash, expires_at, used_at, created_by, created_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?)`
    )
      .bind(`act-exp-${uniqueName("a")}`, target.userId, codeHash, now - 1000, target.userId, now - 100000)
      .run();

    const res = await apiRequest("/api/v1/auth/activate", {
      method: "POST",
      body: { username: targetName, activationCode: code, newPassword: "NewPassword123" }
    });
    expect(res.status).toBe(400);
    expect(res.data.error.code).toBe("ACTIVATION_CODE_EXPIRED");
    expect(await credentialFor(target.userId)).toBeFalsy();
    expect(await activationAuditCount(target.userId)).toBe(0);
  });
});
