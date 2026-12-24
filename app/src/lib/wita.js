const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;
const WITA_TIME_ZONE = "Asia/Makassar";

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
