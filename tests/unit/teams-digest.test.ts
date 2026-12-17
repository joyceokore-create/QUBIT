import { describe, expect, it } from "vitest";
import { flagDigestCard, groupFlags, type DigestFlag } from "@/lib/teams-digest";

const f = (signal: string, project: string | null, level = 0): DigestFlag => ({ signal, project, level });

describe("Teams midday flag digest", () => {
  it("groups flags by kind, projects with the most flags first", () => {
    const d = groupFlags([f("task_due", "Curis"), f("task_due", "Curis"), f("task_due", "Sotri"), f("checkin_unsent", "Mandra"), f("checkin_unconfirmed", "Keza", 2), f("blocker_open", "Curis", 2)]);
    expect(d).toMatchObject({ total: 6, projects: 4, atHead: 2 });
    expect(d.groups.map((g) => g.label)).toEqual(["Check-ins not sent", "Tasks due or overdue", "Blockers open too long"]);
    expect(d.groups[1]).toEqual({ label: "Tasks due or overdue", count: 3, projects: ["Curis (2)", "Sotri"], more: 0 });
  });

  it("caps each kind at eight projects and ignores signals it doesn't report", () => {
    const many = Array.from({ length: 11 }, (_, i) => f("task_stale", `P${String(i).padStart(2, "0")}`));
    const d = groupFlags([...many, f("member_report_unsent", "X")]);
    expect(d.total).toBe(11);
    expect(d.groups[0]!.projects).toHaveLength(8);
    expect(d.groups[0]!.more).toBe(3);
  });

  it("says so when nothing is flagged, and always links back", () => {
    const card = flagDigestCard({ tenantName: "Riverbank", dateLabel: "Thu 17 Dec", flags: [], link: "https://q.example.invalid/" });
    const text = JSON.stringify(card);
    expect(text).toContain("Riverbank flags · Thu 17 Dec");
    expect(text).toContain("Nothing flagged at midday.");
    expect(text).toContain("https://q.example.invalid/");
  });
});
