import { describe, expect, it } from "vitest";
import { isoWeeksOfMonth, isValidMonth, monthId, monthLabel, shiftMonth } from "@/lib/iso-month";

describe("iso-month", () => {
  it("validates YYYY-MM", () => {
    expect(isValidMonth("2026-11")).toBe(true);
    expect(isValidMonth("2026-13")).toBe(false);
    expect(isValidMonth("2026-1")).toBe(false);
  });
  it("names a date's month in the tenant's zone", () => {
    expect(monthId(new Date("2026-11-30T22:30:00Z"), "UTC")).toBe("2026-11");
    expect(monthId(new Date("2026-11-30T22:30:00Z"), "Africa/Nairobi")).toBe("2026-12");
  });
  it("shifts across years and labels", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-11", 2)).toBe("2027-01");
    expect(monthLabel("2026-11")).toBe("November 2026");
  });
  it("gives each ISO week to exactly one month (by its Thursday)", () => {
    expect(isoWeeksOfMonth("2026-11")).toEqual(["2026-W45", "2026-W46", "2026-W47", "2026-W48"]);
    expect(isoWeeksOfMonth("2026-10")).toEqual(["2026-W40", "2026-W41", "2026-W42", "2026-W43", "2026-W44"]);
    const all = Array.from({ length: 12 }, (_, i) => isoWeeksOfMonth(`2026-${String(i + 1).padStart(2, "0")}`)).flat();
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(53);
  });
});

describe("monthOfIsoWeek", () => {
  it("is the month of the week's Thursday — the inverse of isoWeeksOfMonth", async () => {
    const { monthOfIsoWeek } = await import("@/lib/iso-month");
    expect(monthOfIsoWeek("2026-W48")).toBe("2026-11");
    expect(monthOfIsoWeek("2026-W49")).toBe("2026-12");
    expect(monthOfIsoWeek("2026-W01")).toBe("2026-01");
    expect(monthOfIsoWeek("2027-W53")).toBe("2028-01");
    for (const m of ["2026-01", "2026-06", "2026-11", "2026-12"]) for (const w of isoWeeksOfMonth(m)) expect(monthOfIsoWeek(w)).toBe(m);
  });
});
