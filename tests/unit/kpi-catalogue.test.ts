import { describe, expect, it } from "vitest";
import { bandOf, formatKpi, KPI_BY_CODE, KPIS, validTarget } from "@/lib/kpi-catalogue";

describe("KPI catalogue", () => {
  it("has unique codes and sensible defaults in every KPI's direction", () => {
    expect(new Set(KPIS.map((k) => k.code)).size).toBe(KPIS.length);
    for (const k of KPIS) expect(k.better === "higher" ? k.green >= k.amber : k.green <= k.amber).toBe(true);
  });

  it("bands a value by direction, with the tenant's thresholds overriding the defaults", () => {
    const onTime = KPI_BY_CODE.get("pm_on_time_pct")!;
    expect(bandOf(onTime, 95)).toBe("Green");
    expect(bandOf(onTime, 75)).toBe("Amber");
    expect(bandOf(onTime, 25)).toBe("Red");
    expect(bandOf(onTime, 25, { green: 20, amber: 10 })).toBe("Green");
    const critical = KPI_BY_CODE.get("qa_critical_open")!;
    expect(bandOf(critical, 0)).toBe("Green");
    expect(bandOf(critical, 2)).toBe("Amber");
    expect(bandOf(critical, 3)).toBe("Red");
    expect(bandOf(critical, null)).toBeNull();
  });

  it("formats each unit", () => {
    expect(formatKpi({ unit: "pct" }, 33.33)).toBe("33%");
    expect(formatKpi({ unit: "rag" }, 1)).toBe("Amber");
    expect(formatKpi({ unit: "days" }, 2)).toBe("2 days");
    expect(formatKpi({ unit: "days" }, 1)).toBe("1 day");
    expect(formatKpi({ unit: "count" }, 1.25)).toBe("1.3");
    expect(formatKpi({ unit: "count" }, null)).toBe("—");
  });

  it("checks targets", () => {
    expect(validTarget({ better: "higher", unit: "pct" }, 90, 70)).toBeNull();
    expect(validTarget({ better: "higher", unit: "pct" }, 70, 90)).toMatch(/at least Amber/);
    expect(validTarget({ better: "lower", unit: "count" }, 3, 1)).toMatch(/at most Amber/);
    expect(validTarget({ better: "higher", unit: "pct" }, 120, 70)).toMatch(/at most 100/);
    expect(validTarget({ better: "lower", unit: "count" }, -1, 1)).toMatch(/zero or more/);
  });
});
