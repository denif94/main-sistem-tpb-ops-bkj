import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../src/auth/password.js";
import {
  DEV_ENV,
  PROD_ENV,
  apiRequest,
  headersFor,
  insertUser,
  login,
  loginOk,
  uniqueName
} from "./auth-helpers.js";

describe("Task 04 Authentication & Session Security", () => {
  it("logs in with valid credentials, sets an HttpOnly SameSite cookie, and returns own profile", async () => {
    const username = uniqueName("auth-ok");
    const user = await insertUser({
      username,
      role: "TECHNICIAN",
      password: "Password123",
      displayName: "Synthetic Technician",
      employeeNumber: "SYN-EMP-001",
      positionTitle: "Field Technician",
      joinDate: "2026-01-15",
      profilePhotoRef: "photo-ref-1"
    });
    const res = await login(username, "Password123");
    expect(res.status).toBe(200);
    expect(res.data.authenticated).toBe(true);
    expect(res.data.user.userId).toBe(user.userId);
    expect(res.data.user.username).toBe(username);
    expect(res.data.user.employeeNumber).toBe("SYN-EMP-001");
    const setCookie = res.headers.get("Set-Cookie");
    expect(setCookie).toContain("pttpb_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    expect(setCookie).not.toContain("Password123");

    const me = await apiRequest("/api/v1/me", { cookie: res.cookie });
    expect(me.status).toBe(200);
    expect(me.data.authenticated).toBe(true);
    expect(me.data.user.username).toBe(username);
    expect(me.data.user.profilePhotoRef).toBe("photo-ref-1");
    expect(me.data.user.positionTitle).toBe("Field Technician");
    expect(me.data.user.joinDate).toBe("2026-01-15");
    expect(me.data.canManageUsers).toBe(false);

    // Password hash is stored, never plaintext.
    const cred = await env.DB.prepare(`SELECT password_hash, password_salt FROM user_credentials WHERE user_id = ?`)
      .bind(user.userId)
      .first();
    expect(cred.password_hash).not.toContain("Password123");
    expect(cred.password_hash.length).toBe(64);
    expect(cred.password_salt.length).toBeGreaterThan(10);
  });

  it("rejects invalid credentials, missing credentials, and inactive accounts", async () => {
    const username = uniqueName("auth-bad");
    await insertUser({ username, password: "Password123" });

    const wrong = await login(username, "WrongPassword9");
    expect(wrong.status).toBe(401);
    expect(wrong.data.error.code).toBe("INVALID_CREDENTIALS");
    expect(wrong.cookie).toBeNull();

    const missing = await apiRequest("/api/v1/auth/login", {
      method: "POST",
      body: { username: "" }
    });
    expect(missing.status).toBe(400);

    const inactiveName = uniqueName("auth-inactive");
    const inactive = await insertUser({ username: inactiveName, password: "Password123", status: "INACTIVE" });
    const rejected = await login(inactiveName, "Password123");
    expect(rejected.status).toBe(403);
    expect(rejected.data.error.code).toBe("ACCOUNT_INACTIVE");
    expect(rejected.cookie).toBeNull();

    // Direct DB deactivation blocks an existing session from using protected APIs.
    const activeName = uniqueName("auth-deact");
    const active = await insertUser({ username: activeName, password: "Password123" });
    const ok = await loginOk(activeName, "Password123");
    await env.DB.prepare(`UPDATE users SET status = 'INACTIVE' WHERE user_id = ?`).bind(active.userId).run();
    const me = await apiRequest("/api/v1/me", { cookie: ok.cookie });
    expect(me.status).toBe(401);
    const list = await apiRequest("/api/v1/customers", { cookie: ok.cookie });
    expect(list.status).toBe(403);
    expect(list.data.error.code).toBe("ACCOUNT_INACTIVE");
    void inactive;
  });

  it("expires sessions, invalidates sessions on logout, and rejects revoked tokens", async () => {
    const username = uniqueName("auth-session");
    const user = await insertUser({ username, password: "Password123" });
    const session = await loginOk(username, "Password123");

    // Logout revokes the session and clears the cookie.
    const logout = await apiRequest("/api/v1/auth/logout", { method: "POST", cookie: session.cookie, body: {} });
    expect(logout.status).toBe(200);
    expect(logout.headers.get("Set-Cookie")).toContain("Max-Age=0");
    const afterLogout = await apiRequest("/api/v1/me", { cookie: session.cookie });
    expect(afterLogout.status).toBe(401);
    const row = await env.DB.prepare(`SELECT revoked_at, revoke_reason FROM user_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`)
      .bind(user.userId)
      .first();
    expect(row.revoked_at).not.toBeNull();
    expect(row.revoke_reason).toBe("LOGOUT");

    // Absolute expiry rejects the token.
    const expiredToken = `expired-token-${uniqueName("t")}`;
    const expiredHash = await sha256Hex(expiredToken);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO user_sessions (
         session_id, user_id, token_hash, created_at, last_seen_at, expires_at, idle_expires_at,
         revoked_at, revoke_reason
       ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)`
    )
      .bind(`sess-exp-${uniqueName("s")}`, user.userId, expiredHash, now - 100000, now - 100000, now - 1000, now + 100000)
      .run();
    const expired = await apiRequest("/api/v1/me", { cookie: expiredToken });
    expect(expired.status).toBe(401);

    // Idle expiry rejects the token too.
    const session3 = await loginOk(username, "Password123");
    const tokenHash3 = await sha256Hex(session3.cookie);
    await env.DB.prepare(`UPDATE user_sessions SET idle_expires_at = created_at WHERE token_hash = ?`).bind(tokenHash3).run();
    const idle = await apiRequest("/api/v1/me", { cookie: session3.cookie });
    expect(idle.status).toBe(401);

    // A random token is rejected.
    const bogus = await apiRequest("/api/v1/me", { cookie: "not-a-real-token" });
    expect(bogus.status).toBe(401);
  });

  it("makes production fail closed and refuses the development identity adapter", async () => {
    const spoofHeaders = headersFor({ userId: "attacker", role: "SUPERUSER", displayName: "Spoof" });
    const customers = await apiRequest("/api/v1/customers", {
      headers: spoofHeaders,
      runtimeEnv: PROD_ENV()
    });
    expect(customers.status).toBe(401);
    expect(customers.data.error.code).toBe("UNAUTHENTICATED");

    const me = await apiRequest("/api/v1/me", { headers: spoofHeaders, runtimeEnv: PROD_ENV() });
    expect(me.status).toBe(401);
    expect(me.data.authenticated).toBe(false);

    // Unsafe combination (dev adapter enabled in production) is rejected explicitly.
    const unsafeEnv = { ...env, ENVIRONMENT: "production", ALLOW_DEV_AUTH_ADAPTER: "true" };
    const unsafe = await apiRequest("/api/v1/customers", {
      headers: spoofHeaders,
      runtimeEnv: unsafeEnv
    });
    expect(unsafe.status).toBe(500);
    expect(unsafe.data.error.code).toBe("AUTH_CONFIG_INVALID");

    // Auth-mode metadata stays honest.
    const mode = await apiRequest("/api/v1/auth-mode", { runtimeEnv: PROD_ENV() });
    expect(mode.status).toBe(200);
    expect(mode.data.devAdapterEnabled).toBe(false);
    expect(mode.data.localCredentialAuth).toBe(true);
    expect(mode.data.productionSecurityApproved).toBe(false);

    // Local bootstrap endpoint is development-only.
    const bootstrapProd = await apiRequest("/api/v1/auth/bootstrap-superuser", {
      method: "POST",
      body: { username: uniqueName("boot"), password: "Password123" },
      runtimeEnv: PROD_ENV()
    });
    expect(bootstrapProd.status).toBe(403);
  });

  it("issues single-use 24-hour activation codes and forces user-set passwords", async () => {
    const superName = uniqueName("auth-su");
    await insertUser({ username: superName, role: "SUPERUSER", password: "SuperPass123" });
    const superSession = await loginOk(superName, "SuperPass123");

    const targetName = uniqueName("auth-act");
    const target = await insertUser({ username: targetName, role: "TECHNICIAN", password: null });

    const beforeActivation = await login(targetName, "Password123");
    expect(beforeActivation.status).toBe(403);
    expect(beforeActivation.data.error.code).toBe("ACCOUNT_NOT_ACTIVATED");

    const issue = await apiRequest(`/api/v1/admin/users/${target.userId}/activation-code`, {
      method: "POST",
      cookie: superSession.cookie,
      body: {}
    });
    expect(issue.status).toBe(200);
    const code = issue.data.data.activationCode;
    expect(code).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){4}$/);
    expect(issue.data.data.expiresAt).toBeGreaterThan(Date.now() + 23 * 60 * 60 * 1000);

    // Code is stored only as a hash.
    const codeRow = await env.DB.prepare(`SELECT code_hash FROM user_activation_codes WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`)
      .bind(target.userId)
      .first();
    expect(codeRow.code_hash).not.toBe(code);
    expect(codeRow.code_hash.length).toBe(64);

    // Weak password is rejected.
    const weak = await apiRequest("/api/v1/auth/activate", {
      method: "POST",
      body: { username: targetName, activationCode: code, newPassword: "short" }
    });
    expect(weak.status).toBe(400);

    const activate = await apiRequest("/api/v1/auth/activate", {
      method: "POST",
      body: { username: targetName, activationCode: code, newPassword: "NewPassword123" }
    });
    expect(activate.status).toBe(200);
    expect(activate.data.data.userId).toBe(target.userId);

    const loginAfter = await login(targetName, "NewPassword123");
    expect(loginAfter.status).toBe(200);

    // Reuse is rejected.
    const reuse = await apiRequest("/api/v1/auth/activate", {
      method: "POST",
      body: { username: targetName, activationCode: code, newPassword: "AnotherPass123" }
    });
    expect(reuse.status).toBe(400);
    expect(reuse.data.error.code).toBe("ACTIVATION_CODE_INVALID");

    // Expired code is rejected.
    const target2Name = uniqueName("auth-exp");
    const target2 = await insertUser({ username: target2Name, role: "TECHNICIAN", password: null });
    const code2 = `EEEE-${uniqueName("x").toUpperCase().replace(/[^0-9A-F]/g, "0").slice(0, 4)}-0000-0000-0000`;
    const code2Hash = await sha256Hex(code2);
    const now2 = Date.now();
    await env.DB.prepare(
      `INSERT INTO user_activation_codes (code_id, user_id, code_hash, expires_at, used_at, created_by, created_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?)`
    )
      .bind(`act-exp-${uniqueName("a")}`, target2.userId, code2Hash, now2 - 1000, target2.userId, now2 - 100000)
      .run();
    const expired = await apiRequest("/api/v1/auth/activate", {
      method: "POST",
      body: { username: target2Name, activationCode: code2, newPassword: "NewPassword123" }
    });
    expect(expired.status).toBe(400);
    expect(expired.data.error.code).toBe("ACTIVATION_CODE_EXPIRED");
  });

  it("rate-limits repeated failed logins for an account", async () => {
    const username = uniqueName("auth-rate");
    await insertUser({ username, password: "Password123" });
    for (let i = 0; i < 5; i += 1) {
      const res = await login(username, "WrongPassword9");
      expect(res.status).toBe(401);
    }
    const locked = await login(username, "Password123");
    expect(locked.status).toBe(429);
    expect(locked.data.error.code).toBe("TOO_MANY_ATTEMPTS");
  });

  it("changes own password and revokes other sessions", async () => {
    const username = uniqueName("auth-pw");
    await insertUser({ username, password: "Password123" });
    const session1 = await loginOk(username, "Password123");
    const session2 = await loginOk(username, "Password123");

    const badCurrent = await apiRequest("/api/v1/auth/change-password", {
      method: "POST",
      cookie: session1.cookie,
      body: { currentPassword: "WrongPass123", newPassword: "NewPassword456" }
    });
    expect(badCurrent.status).toBe(400);
    expect(badCurrent.data.error.code).toBe("CURRENT_PASSWORD_INVALID");

    const changed = await apiRequest("/api/v1/auth/change-password", {
      method: "POST",
      cookie: session1.cookie,
      body: { currentPassword: "Password123", newPassword: "NewPassword456" }
    });
    expect(changed.status).toBe(200);

    const oldLogin = await login(username, "Password123");
    expect(oldLogin.status).toBe(401);
    const newLogin = await login(username, "NewPassword456");
    expect(newLogin.status).toBe(200);

    const otherSession = await apiRequest("/api/v1/me", { cookie: session2.cookie });
    expect(otherSession.status).toBe(401);
    const currentSession = await apiRequest("/api/v1/me", { cookie: session1.cookie });
    expect(currentSession.status).toBe(200);
  });

  it("supports the explicit development adapter only in development mode", async () => {
    const res = await apiRequest("/api/v1/me", {
      headers: headersFor({ userId: "dev-technician-1", role: "TECHNICIAN", displayName: "Dev Tech" }),
      runtimeEnv: DEV_ENV()
    });
    expect(res.status).toBe(200);
    expect(res.data.authenticated).toBe(true);
    expect(res.data.authSource).toBe("DEV_ADAPTER_NON_PRODUCTION");

    const mode = await apiRequest("/api/v1/auth-mode", { runtimeEnv: DEV_ENV() });
    expect(mode.data.devAdapterEnabled).toBe(true);
  });
});
