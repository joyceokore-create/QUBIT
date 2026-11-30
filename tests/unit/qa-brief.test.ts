// QA plan B4 — the Daily Brief's QA lines: one for each of the PM's projects waiting on their
// answer, one summary line (with the projects inline) for the Head and Head of QA.
import { describe, expect, it } from "vitest";
import { qaConflictItems, type BriefInput } from "@/lib/daily-brief";

const input = (qaConflicts: BriefInput["extras"]["qaConflicts"]) => ({ role: "ProjectManager", viewerId: "u", now: new Date(), timeZone: "UTC", projects: [], extras: { qaConflicts } }) as unknown as BriefInput;

describe("qaConflictItems", () => {
  it("asks the PM to answer QA, per project", () => {
    const items = qaConflictItems(input({ mine: true, projects: [{ id: "p1", name: "Alpha", count: 2, detail: "QA rates the project Red; the PM said Green." }] }));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ group: "now", emphasis: "QA's report differs from yours on Alpha.", action: { label: "Answer QA", href: "/projects/p1?tab=Delivery" } });
  });
  it("gives the Heads one line with the projects inline", () => {
    const [item] = qaConflictItems(input({ mine: false, projects: [{ id: "p1", name: "Alpha", count: 2, detail: "" }, { id: "p2", name: "Bravo", count: 1, detail: "" }] }));
    expect(item).toMatchObject({ id: "qa-conflicts", group: "wait", emphasis: "QA disagrees with the PM on 2 projects." });
    expect(item!.inline?.projects.map((p) => p.note)).toEqual(["2 differences", "1 difference"]);
  });
  it("says nothing when there is nothing", () => {
    expect(qaConflictItems(input(undefined))).toEqual([]);
    expect(qaConflictItems(input({ mine: true, projects: [] }))).toEqual([]);
  });
});
