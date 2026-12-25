import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildLogRecord,
  diagnosticEventForError,
  logEvent,
  routeGroupForLog,
  sanitizeLogValue
} from "../src/lib/logger.js";
import { apiRequest } from "./ticket-helpers.js";

function devEnv() {
  return { ...env, ENVIRONMENT: "development", ALLOW_DEV_AUTH_ADAPTER: "true" };
}

describe("Task 06 Diagnostic Logging & Secret Exclusion", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("builds timestamped structured records and redacts sensitive fields", () => {
    const record = buildLogRecord(
      "warn",
      "test_event",
      {
        correlationId: "corr-123",
        password: "plain-password",
        nested: { token: "secret-token", authorization: "Bearer abc", safe: "visible" },
        cookie: "pttpb_session=abc",
        note: "x".repeat(700)
      },
      "2026-12-25T00:00:00.000Z"
    );
    expect(record.timestamp).toBe("2026-12-25T00:00:00.000Z");
    expect(record.level).toBe("warn");
    expect(record.event).toBe("test_event");
    expect(record.correlationId).toBe("corr-123");
    expect(record.password).toBe("[REDACTED]");
    expect(record.cookie).toBe("[REDACTED]");
    expect(record.nested.token).toBe("[REDACTED]");
    expect(record.nested.authorization).toBe("[REDACTED]");
    expect(record.nested.safe).toBe("visible");
    expect(record.note.length).toBeLessThanOrEqual(501);
    const serialized = JSON.stringify(record);
    expect(serialized).not.toContain("plain-password");
    expect(serialized).not.toContain("secret-token");
    expect(serialized).not.toContain("Bearer abc");
    expect(serialized).not.toContain("pttpb_session=abc");
  });

  it("sanitizes nested arrays and maps API errors to diagnostic events", () => {
    const sanitized = sanitizeLogValue({ items: [{ secret: "a" }, { ok: "b" }] });
    expect(sanitized.items[0].secret).toBe("[REDACTED]");
    expect(sanitized.items[1].ok).toBe("b");
    expect(diagnosticEventForError({ status: 401, code: "UNAUTHENTICATED", pathname: "/api/v1/tickets" })).toBe("auth_failure");
    expect(diagnosticEventForError({ status: 403, code: "FORBIDDEN", pathname: "/api/v1/tickets" })).toBe("unauthorized_access");
    expect(diagnosticEventForError({ status: 500, code: "BACKUP_CREATE_FAILED", pathname: "/api/v1/admin/backups" })).toBe("backup_failure");
    expect(diagnosticEventForError({ status: 409, code: "RESTORE_FAILED", pathname: "/api/v1/admin/backups/bkp_x/restore" })).toBe("restore_failure");
    expect(diagnosticEventForError({ status: 409, code: "INTEGRITY", pathname: "/api/v1/admin/integrity" })).toBe("data_integrity_violation");
    expect(diagnosticEventForError({ status: 400, code: "ATTACHMENT_POLICY_REJECTED", pathname: "/api/v1/attachments/upload-intents" })).toBe("evidence_upload_failure");
    expect(diagnosticEventForError({ status: 409, code: "STALE_VERSION", pathname: "/api/v1/sync/commands" })).toBe("sync_error");
    expect(diagnosticEventForError({ status: 409, code: "STALE_VERSION", pathname: "/api/v1/tickets/t1/claim" })).toBe("ticket_transition_failure");
    expect(routeGroupForLog("/api/v1/admin/backups/bkp_1/restore")).toBe("/api/v1/admin/backups/*");
    expect(routeGroupForLog("/api/v1/unknown")).toBe("/api/v1/unknown");
  });

  it("emits sanitized diagnostic logs for failed login and unauthorized access without request secrets", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const syntheticPassword = "Wrong-Synthetic-Pass-98765";

    const loginRes = await apiRequest("/api/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: { username: "nobody.task06", password: syntheticPassword },
      runtimeEnv: devEnv()
    });
    expect(loginRes.status).toBe(401);

    const unauthRes = await apiRequest("/api/v1/admin/backups", {
      headers: {},
      runtimeEnv: devEnv()
    });
    expect(unauthRes.status).toBe(401);

    const lines = [...warnSpy.mock.calls, ...logSpy.mock.calls].map((args) => String(args[0]));
    const authLine = lines.find((line) => line.includes("\"event\":\"auth_failure\""));
    expect(authLine).toBeTruthy();
    const parsed = JSON.parse(authLine);
    expect(parsed.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(parsed.correlationId).toBeTruthy();
    expect(parsed.status).toBe(401);
    expect(parsed.route).toBe("/api/v1/auth/*");
    for (const line of lines) {
      expect(line).not.toContain(syntheticPassword);
      expect(line).not.toContain("nobody.task06");
    }

    const record = logEvent("info", "unit_log_check", { correlationId: "c1", session: "secret" });
    expect(record.session).toBe("[REDACTED]");
  });
});
