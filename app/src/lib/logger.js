/**
 * Structured diagnostic logger.
 * Never pass request bodies, passwords, session cookies, tokens, or full personal data.
 * Values under sensitive field names are replaced before serialization.
 */

const SENSITIVE_KEY_PATTERN = /(password|passwd|secret|token|authorization|cookie|session|credential|key)/i;
const MAX_LOG_STRING = 500;

export function sanitizeLogValue(value, depth = 0, key = "") {
  if (typeof value === "string") {
    if (SENSITIVE_KEY_PATTERN.test(key)) return "[REDACTED]";
    return value.length > MAX_LOG_STRING ? `${value.slice(0, MAX_LOG_STRING)}…` : value;
  }
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (depth >= 3) return "[TRUNCATED]";
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeLogValue(item, depth + 1, key));
  }
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeLogValue(v, depth + 1, k);
      }
    }
    return out;
  }
  return String(value);
}

export function buildLogRecord(level, event, fields = {}, now = new Date()) {
  const base = {
    timestamp: now instanceof Date ? now.toISOString() : new Date(now).toISOString(),
    level,
    event
  };
  const safeFields = sanitizeLogValue(fields);
  return { ...base, ...(safeFields && typeof safeFields === "object" ? safeFields : {}) };
}

export function logEvent(level, event, fields = {}, now = new Date()) {
  const record = buildLogRecord(level, event, fields, now);
  const line = JSON.stringify(record);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
  return record;
}

export function routeGroupForLog(pathname) {
  if (pathname.startsWith("/api/v1/auth/")) return "/api/v1/auth/*";
  if (pathname.startsWith("/api/v1/admin/backups")) return "/api/v1/admin/backups/*";
  if (pathname.startsWith("/api/v1/admin/integrity")) return "/api/v1/admin/integrity";
  if (pathname.startsWith("/api/v1/admin/users")) return "/api/v1/admin/users/*";
  if (pathname.startsWith("/api/v1/attachments")) return "/api/v1/attachments/*";
  if (pathname.startsWith("/api/v1/sync/")) return "/api/v1/sync/*";
  if (pathname.startsWith("/api/v1/mobilization-batches")) return "/api/v1/mobilization-batches/*";
  if (pathname.startsWith("/api/v1/tickets")) return "/api/v1/tickets/*";
  if (pathname.startsWith("/api/v1/customers")) return "/api/v1/customers/*";
  if (pathname.startsWith("/api/v1/locations")) return "/api/v1/locations/*";
  return pathname;
}

export function diagnosticEventForError({ status, code, pathname }) {
  if (status === 401) return "auth_failure";
  if (status === 403) return "unauthorized_access";
  if (pathname.includes("/restore")) return "restore_failure";
  if (pathname.startsWith("/api/v1/admin/backups")) return "backup_failure";
  if (pathname.startsWith("/api/v1/admin/integrity")) return "data_integrity_violation";
  if (pathname.startsWith("/api/v1/attachments") || String(code).startsWith("ATTACHMENT_") || String(code).startsWith("EVIDENCE_")) {
    return "evidence_upload_failure";
  }
  if (pathname.startsWith("/api/v1/sync/") || String(code).includes("OFFLINE_") || String(code) === "IDEMPOTENCY_KEY_REUSED") {
    return "sync_error";
  }
  if (pathname.startsWith("/api/v1/tickets")) return "ticket_transition_failure";
  return "api_error";
}
