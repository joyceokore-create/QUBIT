import { describe, expect, it } from "vitest";
import { findConflicts, stageDone, stageKeyOf, type PmSide, type QaSide } from "@/lib/qa-conflicts";

const qa = (o: Partial<QaSide> = {}): QaSide => ({ rag: "Amber", schedule: "Amber", environments: [], criticalOpen: 0, openText: "", ...o });
const pm = (o: Partial<PmSide> = {}): PmSide => ({ rag: "Amber", isoWeek: "2026-W47", gates: [], qubitCriticalOpen: 0, ...o });

describe("stage words", () => {
  it("maps environment names to gates", () => {
    expect(stageKeyOf("SIT")).toBe("sit");
    expect(stageKeyOf("UAT")).toBe("uat");
    expect(stageKeyOf("PROD")).toBe("golive");
    expect(stageKeyOf("Go-Live")).toBe("golive");
    expect(stageKeyOf("Pre-prod")).toBeNull();
    expect(stageKeyOf("Pilot")).toBeNull();
  });
  it("reads QA's words as done / not done / unclear", () => {
    expect(stageDone("Complete")).toBe(true);
    expect(stageDone("5 live")).toBe(true);
    expect(stageDone("In progress")).toBe(false);
    expect(stageDone("Pending")).toBe(false);
    expect(stageDone("No cluster")).toBe(false);
    expect(stageDone("Swipe X")).toBeNull();
  });
});

describe("findConflicts", () => {
  it("is quiet when QA and the PM agree, or QA is better", () => {
    expect(findConflicts(qa(), pm())).toEqual([]);
    expect(findConflicts(qa({ rag: "Green", schedule: "Green" }), pm({ rag: "Red" }))).toEqual([]);
  });

  it("flags QA's overall status worse than the PM's", () => {
    const [c] = findConflicts(qa({ rag: "Red" }), pm({ rag: "Green" }));
    expect(c).toMatchObject({ kind: "rag", qaValue: "Red", pmValue: "Green" });
    expect(c!.detail).toMatch(/week 47/);
  });

  it("flags a worse Schedule only when the overall didn't already differ", () => {
    expect(findConflicts(qa({ rag: "Amber", schedule: "Red" }), pm({ rag: "Amber" })).map((c) => c.kind)).toEqual(["schedule"]);
    expect(findConflicts(qa({ rag: "Red", schedule: "Red" }), pm({ rag: "Green" })).map((c) => c.kind)).toEqual(["rag"]);
  });

  it("flags a stage QA hasn't finished where the gate is Done", () => {
    const c = findConflicts(
      qa({ environments: [{ name: "SIT", value: "In progress" }, { name: "UAT", value: "Pending" }, { name: "PROD", value: "5 live" }] }),
      pm({ gates: [{ name: "SIT", state: "Done" }, { name: "UAT", state: "InProgress" }, { name: "Go-Live", state: "Done" }] }),
    );
    expect(c).toEqual([{ kind: "environment", qaValue: "SIT: In progress", pmValue: "SIT: Done", detail: expect.any(String) }]);
  });

  it("flags open Critical issues against a Green PM, noting when QUBIT's log has none", () => {
    const [c] = findConflicts(qa({ rag: "Green", schedule: "Green", criticalOpen: 4, openText: "4 Critical, 22 Major" }), pm({ rag: "Green" }));
    expect(c).toMatchObject({ kind: "critical_issues", qaValue: "4 Critical open", pmValue: "Green" });
    expect(c!.detail).toMatch(/4 Critical, 22 Major.*log them/);
    expect(findConflicts(qa({ criticalOpen: 4 }), pm({ rag: "Amber" }))).toEqual([]);
  });

  it("needs both sides: no PM update or an unrated QA page raises nothing on status", () => {
    expect(findConflicts(qa({ rag: "Red", schedule: "Red", criticalOpen: 3 }), pm({ rag: null, isoWeek: null }))).toEqual([]);
    expect(findConflicts(qa({ rag: null, schedule: null }), pm({ rag: "Green" }))).toEqual([]);
  });
});
