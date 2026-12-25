const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;
const WITA_TIME_ZONE = "Asia/Makassar";

/**
 * Daily Cron Triggers can be delivered a few seconds after 00:00 WITA.
 * The guard accepts only the first five minutes of the WITA business date.
 * Normal working hours (06:00-18:00 WITA) can never pass this guard.
 */
export const WITA_BOUNDARY_GRACE_MS = 5 * 60 * 1000;

const dateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: WITA_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

/**
 * Returns the WITA (Asia/Makassar) calendar date as YYYY-MM-DD.
 * WITA has a fixed UTC+08:00 offset and no daylight saving time.
 */
export function getWitaBusinessDate(utcMs) {
  const parts = dateFormatter.formatToParts(new Date(utcMs));
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

export function getWitaYear(utcMs) {
  return getWitaBusinessDate(utcMs).slice(0, 4);
}

/**
 * Converts a WITA calendar date (YYYY-MM-DD) at 00:00 WITA to UTC epoch milliseconds.
 */
export function witaDayStartUtcMs(witaDate) {
  const [year, month, day] = witaDate.split("-").map(Number);
  return Date.UTC(year, month - 1, day) - WITA_OFFSET_MS;
}

/**
 * Strict WITA business date validation (YYYY-MM-DD and a real calendar date).
 */
export function isValidWitaDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

/**
 * Validates that a UTC epoch millisecond timestamp is the intended 00:00 WITA business-date
 * boundary (or within a small delivery grace window after it).
 *
 * Returns:
 *   ok: true only for 00:00:00.000 WITA through 00:05:00.000 WITA.
 *   businessDate: the WITA calendar date derived from the timestamp itself.
 *   boundaryUtcMs: the exact 00:00 WITA instant in UTC epoch milliseconds.
 *   offsetMs: timestamp - boundaryUtcMs (negative means before the boundary).
 *   reason: null when ok, otherwise INVALID_TIMESTAMP | BEFORE_BOUNDARY | NOT_BOUNDARY_WINDOW.
 */
export function evaluateWitaBoundaryTime(utcMs, { toleranceMs = WITA_BOUNDARY_GRACE_MS } = {}) {
  const numeric = Number(utcMs);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return {
      ok: false,
      businessDate: null,
      boundaryUtcMs: null,
      offsetMs: null,
      toleranceMs,
      reason: "INVALID_TIMESTAMP"
    };
  }
  const businessDate = getWitaBusinessDate(numeric);
  const boundaryUtcMs = witaDayStartUtcMs(businessDate);
  const offsetMs = numeric - boundaryUtcMs;
  const ok = offsetMs >= 0 && offsetMs <= toleranceMs;
  let reason = null;
  if (!ok) reason = offsetMs < 0 ? "BEFORE_BOUNDARY" : "NOT_BOUNDARY_WINDOW";
  return { ok, businessDate, boundaryUtcMs, offsetMs, toleranceMs, reason };
}

/**
 * True only when the timestamp is within the 00:00 WITA boundary delivery window.
 */
export function isWitaMidnightBoundary(utcMs, options = {}) {
  return evaluateWitaBoundaryTime(utcMs, options).ok;
}

/**
 * Formats a UTC epoch millisecond timestamp for WITA display.
 */
export function formatWitaDateTime(utcMs) {
  if (utcMs === null || utcMs === undefined) return null;
  const date = new Date(Number(utcMs));
  if (Number.isNaN(date.getTime())) return null;
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: WITA_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
  return `${formatter.format(date)} WITA`;
}
