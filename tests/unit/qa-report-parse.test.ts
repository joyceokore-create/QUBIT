// @vitest-environment node
// QA plan B2 — the monthly QA report's project page, read by position. A synthetic page in the
// QA team's layout (made-up project): title, environments, overall and dimension ratings,
// tiles, coverage by area, focus next month and the three bullet columns.
import { describe, expect, it } from "vitest";
import { coverOf, projectFromPage, severitiesOf, type PageItem } from "@/server/qa-report/parse";

const at = (str: string, x: number, y: number, size = 12): PageItem => ({ str, x, y, size });

const PAGE: PageItem[] = [
  at("Harbour Gateway", 36, 492, 30),
  at("Monthly QA Report | Payments gateway (Example Bank) | November 2026", 36, 470),
  at("Bank environment", 36, 449),
  at("SIT: Complete", 150, 449),
  at("UAT: In progress", 237, 449),
  at("PROD: Pending", 322, 449),
  at("OVERALL STATUS: RED", 656, 498, 14),
  at("Scope", 574, 467), at("Green", 574, 453),
  at("Schedule", 662, 467), at("Red", 670, 453),
  at("Quality", 763, 467), at("Amber", 765, 453),
  at("Stakeholders", 844, 467), at("Amber", 861, 453),
  at("120", 68, 400, 28), at("Total issues", 48, 380, 13), at("12 raised this month", 48, 362),
  at("81%", 293, 400, 28), at("Tests covered", 273, 380, 13), at("34 of 42 cases passed", 273, 362),
  at("15", 518, 400, 28), at("Open issues", 498, 380, 13), at("2 Critical, 5 Major, 8 Minor", 498, 362),
  at("3", 743, 400, 28), at("Blocked", 723, 380, 13), at("Test data, VPN, certificates", 723, 362),
  at("TEST COVERAGE BY AREA: LAST MONTH VS THIS MONTH", 36, 326, 14),
  at("Last month", 293, 302), at("This month", 463, 302),
  at("Payments", 36, 277, 13), at("60%", 294, 278), at("85%", 482, 278),
  at("Refunds", 36, 253, 13), at("Not tracked", 294, 254), at("Not run", 473, 254),
  at("Regression last run 20 Nov", 36, 158),
  at("COVERAGE: LAST MONTH VS THIS MONTH", 606, 314, 14), at("85%", 633, 251),
  at("Focus next month:", 606, 153), at("close the 2 Critical defects;", 706, 153), at("start UAT cycle 2.", 606, 137),
  at("KEY ACHIEVEMENTS", 36, 97, 13), at("• SIT exit signed off", 46, 79), at("• 34 cases passed", 46, 63),
  at("RISKS AND ISSUES", 340, 97, 13), at("• UAT blocked by missing", 350, 79), at("certificates", 358, 63), at("• 2 Critical defects open", 350, 48),
  at("PLAN FOR NEXT MONTH", 644, 97, 13), at("• Start UAT cycle 2", 654, 79),
];

describe("projectFromPage", () => {
  const p = projectFromPage(PAGE, 3)!;

  it("reads the header, environments and ratings", () => {
    expect(p).toMatchObject({ page: 3, project: "Harbour Gateway", description: "Payments gateway (Example Bank)", overallRaw: "RED", rag: "Red", warnings: [] });
    expect(p.environments).toEqual([
      { name: "SIT", value: "Complete" },
      { name: "UAT", value: "In progress" },
      { name: "PROD", value: "Pending" },
    ]);
    expect(p.dimensions.map((d) => `${d.name}:${d.rag}`)).toEqual(["Scope:Green", "Schedule:Red", "Quality:Amber", "Stakeholders:Amber"]);
  });

  it("reads the four tiles", () => {
    expect(p.issues).toEqual({ total: 120, raisedText: "12 raised this month", open: 15, openText: "2 Critical, 5 Major, 8 Minor", severities: { critical: 2, major: 5, minor: 8 } });
    expect(p.coverage).toEqual({ label: "Tests covered", pct: 81, detail: "34 of 42 cases passed" });
    expect(p.blocked).toEqual({ count: 3, detail: "Test data, VPN, certificates" });
  });

  it("reads coverage by area, the focus line and the bullet columns (wrapped bullets joined)", () => {
    expect(p.areas).toEqual([
      { area: "Payments", lastMonth: "60%", thisMonth: "85%" },
      { area: "Refunds", lastMonth: "Not tracked", thisMonth: "Not run" },
    ]);
    expect(p.areasNote).toBe("Regression last run 20 Nov");
    expect(p.focusNext).toBe("close the 2 Critical defects; start UAT cycle 2.");
    expect(p.achievements).toEqual(["SIT exit signed off", "34 cases passed"]);
    expect(p.risks).toEqual(["UAT blocked by missing certificates", "2 Critical defects open"]);
    expect(p.plan).toEqual(["Start UAT cycle 2"]);
  });

  it("keeps an unrated page, with a warning", () => {
    const tbc = projectFromPage(PAGE.map((i) => (i.str === "OVERALL STATUS: RED" ? { ...i, str: "OVERALL STATUS: [TBC]" } : i)), 1)!;
    expect(tbc.rag).toBeNull();
    expect(tbc.overallRaw).toBe("[TBC]");
    expect(tbc.warnings[0]).toMatch(/isn't Green, Amber or Red/);
  });

  it("skips a page that isn't a project page", () => {
    expect(projectFromPage([at("Monthly QA Report", 36, 400, 30), at("Prepared by Q A Lead, QA Engineer · As at 27 November 2026", 36, 300)], 1)).toBeNull();
  });
});

describe("severitiesOf and coverOf", () => {
  it("reads severity counts in either vocabulary", () => {
    expect(severitiesOf("9 Critical, 14 Major")).toEqual({ critical: 9, major: 14 });
    expect(severitiesOf("3 High, 3 Medium, 4 Low")).toEqual({ high: 3, medium: 3, low: 4 });
    expect(severitiesOf("Bugs: 3 Major; crash to log")).toEqual({ major: 3 });
    expect(severitiesOf("25 Fixed, awaiting retest")).toEqual({});
  });
  it("reads the cover's prepared-by and date", () => {
    expect(coverOf([at("Prepared by Q A Lead, QA Engineer · As at 27 November 2026", 36, 300)])).toEqual({ preparedBy: "Q A Lead", asAt: "27 November 2026" });
  });
});
