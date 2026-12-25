import { ApiError, ERROR_CODES } from "./errors.js";
import { sha256Hex } from "../auth/password.js";

/**
 * Bounded per-client API rate limit stored in D1. Keys are SHA-256 hashes so raw
 * client IP addresses are not persisted. Throws 429 when the window budget is spent.
 */
export async function enforceRateLimit(db, scope, request, maxRequests, windowMs) {
  if (!db) return;
  const rawIp = request.headers.get("CF-Connecting-IP")?.trim() || "unknown";
  const key = `api:${scope}:${await sha256Hex(rawIp)}`;
  const now = Date.now();
  const row = await db
    .prepare(`SELECT window_started_at, count FROM api_rate_limits WHERE limit_key = ?`)
    .bind(key)
    .first();
  if (!row || now - Number(row.window_started_at) >= windowMs) {
    await db
      .prepare(
        `INSERT INTO api_rate_limits (limit_key, window_started_at, count, updated_at)
         VALUES (?, ?, 1, ?)
         ON CONFLICT(limit_key) DO UPDATE SET
           window_started_at = excluded.window_started_at,
           count = 1,
           updated_at = excluded.updated_at`
      )
      .bind(key, now, now)
      .run();
    return;
  }
  if (Number(row.count) >= maxRequests) {
    throw new ApiError(429, ERROR_CODES.TOO_MANY_ATTEMPTS, "Too many requests. Try again later.");
  }
  await db
    .prepare(`UPDATE api_rate_limits SET count = count + 1, updated_at = ? WHERE limit_key = ?`)
    .bind(now, key)
    .run();
}

export function assertSameOriginMutation(request, method) {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(method)) return;
  const requestOrigin = new URL(request.url).origin;
  const origin = request.headers.get("Origin");
  if (origin) {
    let parsed = null;
    try {
      parsed = new URL(origin).origin;
    } catch {
      parsed = null;
    }
    if (!parsed || parsed !== requestOrigin) {
      throw new ApiError(403, ERROR_CODES.CSRF_ORIGIN_REJECTED, "Cross-origin state-changing request rejected.");
    }
  }
  const referer = request.headers.get("Referer");
  if (!origin && referer) {
    let parsed = null;
    try {
      parsed = new URL(referer).origin;
    } catch {
      parsed = null;
    }
    if (!parsed || parsed !== requestOrigin) {
      throw new ApiError(403, ERROR_CODES.CSRF_ORIGIN_REJECTED, "Cross-origin state-changing request rejected.");
    }
  }
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (fetchSite && fetchSite === "cross-site") {
    throw new ApiError(403, ERROR_CODES.CSRF_ORIGIN_REJECTED, "Cross-site state-changing request rejected.");
  }
}
