export const BUSINESS_TIME_ZONE = "Asia/Makassar";
const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;
function validEpoch(epochMs) { if (!Number.isFinite(epochMs)) throw new TypeError("epochMs must be finite"); return new Date(epochMs); }
export function getWitaTimeParts(epochMs) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: BUSINESS_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(validEpoch(epochMs));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return { year: Number(values.year), month: Number(values.month), day: Number(values.day), hour: Number(values.hour), minute: Number(values.minute), second: Number(values.second) };
}
export function getWitaDateKey(epochMs) { const p = getWitaTimeParts(epochMs); return p.year + "-" + String(p.month).padStart(2,"0") + "-" + String(p.day).padStart(2,"0"); }
export function getWitaMidnightEpochMs(epochMs) { const p = getWitaTimeParts(epochMs); return Date.UTC(p.year,p.month-1,p.day) - WITA_OFFSET_MS; }
export function formatWitaDateTime(epochMs) { return new Intl.DateTimeFormat("id-ID", { timeZone: BUSINESS_TIME_ZONE, dateStyle: "medium", timeStyle: "medium", hourCycle: "h23" }).format(validEpoch(epochMs)) + " WITA"; }
export function isWitaMidnightCronInstant(epochMs) { const p = getWitaTimeParts(epochMs); return p.hour === 0 && p.minute === 0; }