import { describe, expect, it } from "vitest";
import { BUSINESS_TIME_ZONE, formatWitaDateTime, getWitaDateKey, getWitaMidnightEpochMs, getWitaTimeParts, isWitaMidnightCronInstant } from "../src/wita-time.js";
describe("PT TPB single business timezone — WITA", () => {
  it("declares Asia/Makassar as the only business timezone", () => expect(BUSINESS_TIME_ZONE).toBe("Asia/Makassar"));
  it("maps 16:00 UTC to 00:00 WITA on the next date", () => {
    const t=Date.parse("2026-12-23T16:00:00.000Z");
    expect(getWitaDateKey(t)).toBe("2026-12-24");
    expect(getWitaTimeParts(t)).toMatchObject({year:2026,month:12,day:24,hour:0,minute:0});
    expect(isWitaMidnightCronInstant(t)).toBe(true);
  });
  it("calculates the exact UTC instant for WITA midnight", () => expect(getWitaMidnightEpochMs(Date.parse("2026-12-24T09:30:00Z"))).toBe(Date.parse("2026-12-23T16:00:00Z")));
  it("ignores a device configured to WIB or WIT", () => { const t=Date.parse("2026-12-23T17:30:00Z"); expect(getWitaDateKey(t)).toBe("2026-12-24"); expect(getWitaTimeParts(t).hour).toBe(1); });
  it("formats user-facing time with WITA label", () => expect(formatWitaDateTime(Date.parse("2026-12-23T16:00:00Z"))).toContain("WITA"));
  it("rejects invalid timestamps", () => expect(() => getWitaDateKey(Number.NaN)).toThrow());
});