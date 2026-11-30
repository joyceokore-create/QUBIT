// @vitest-environment node
// QA plan B3 — confirming QA's monthly report flags where it differs from the PM's reports
// (never changing either), tells the PM, and the conflict runs its course: the PM explains or
// agrees (tells the Heads), the Head or Head of QA closes it; a re-confirmed report closes what
// no longer differs; only the project's PM answers; unanswered ones are nudged; nothing
// crosses a tenant.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { withTenant, type TenantContext } from "@/lib/tenant";
import { confirmCheckIn } from "@/server/checkins";
import { setCheckpointState } from "@/server/checkpoints";
import { confirmQaReport, type QaProjectInputT } from "@/server/qa-reports";
import { closeQaConflict, getProjectQa, listQaConflicts, QaConflictError, respondQaConflict } from "@/server/qa-conflicts";
import { getQaMonth } from "@/server/qa-reports";
import { getBriefExtras } from "@/server/daily-brief";
import { collectCandidates } from "@/server/nudger";
import { createUsers, cleanupFixtureUsers } from "./_users";

const NOW = new Date("2026-11-18T10:00:00Z"); // week 47 — in November

const view = (projectId: string, o: Partial<QaProjectInputT> = {}): QaProjectInputT => ({
  projectId,
  description: "",
  rag: "Red",
  overallRaw: "RED",
  dimensions: [{ name: "Schedule", raw: "Red", rag: "Red" }],
  environments: [],
  issues: { total: 10, raisedText: "", open: 4, openText: "2 Critical, 2 Major", severities: { critical: 2, major: 2 } },
  coverage: { label: "", pct: null, detail: "" },
  blocked: { count: null, detail: "" },
  areas: [],
  areasNote: "",
  focusNext: "",
  achievements: [],
  risks: [],
  plan: [],
  ...o,
});

describe("QA vs PM conflicts", () => {
  let rbId: string;
  let dbId: string;
  let qa: TenantContext;
  let pm: TenantContext;
  let otherPm: TenantContext;
  let head: TenantContext;
  let alpha: string;
  const users: string[] = [];

  /** A QA report row to confirm against (the file itself is B2's concern). */
  const report = () =>
    withTenant(qa, (tx) => tx.qaReport.create({ data: { tenantId: rbId, month: "2026-11", uploadedById: qa.userId, fileName: "qa.pdf", format: "pdf", sizeBytes: 1, sha256: `s${Math.random()}`, fileData: "" }, select: { id: true } })).then((r) => r.id);

  beforeAll(async () => {
    const [rb, db] = await Promise.all([prisma.tenant.findUnique({ where: { slug: "riverbank" } }), prisma.tenant.findUnique({ where: { slug: "demo-b" } })]);
    if (!rb || !db) throw new Error("Seed required.");
    rbId = rb.id;
    dbId = db.id;
    const [a, b, c, d] = await createUsers(rbId, 4, "qac");
    users.push(a.id, b.id, c.id, d.id);
    qa = { tenantId: rbId, userId: a.id, roles: ["HeadOfQA"] };
    pm = { tenantId: rbId, userId: b.id, roles: ["ProjectManager"] };
    otherPm = { tenantId: rbId, userId: c.id, roles: ["ProjectManager"] };
    head = { tenantId: rbId, userId: d.id, roles: ["HeadOfProjects"] };
    await withTenant(head, (tx) => tx.roleAssignment.createMany({ data: [{ tenantId: rbId, userId: a.id, role: "HeadOfQA" }, { tenantId: rbId, userId: d.id, role: "HeadOfProjects" }], skipDuplicates: true }));
    alpha = (await withTenant(pm, (tx) => tx.project.create({ data: { tenantId: rbId, code: "QAC-A", name: "Conflict Alpha", type: "Project", priority: "Med", status: "OnTrack", leadUserId: pm.userId }, select: { id: true } }))).id;
    // The PM reported Green in week 47 (an override of QUBIT's own status).
    await confirmCheckIn(pm, alpha, { narrative: "All good this week.", ragOverride: "Green", overrideReason: "Vendor is back on track." }, NOW);
  });

  afterAll(async () => {
    await withTenant(head, async (tx) => {
      const ids = (await tx.qaConflict.findMany({ where: { projectId: alpha }, select: { id: true } })).map((c) => c.id);
      await tx.domainEvent.deleteMany({ where: { entityId: { in: ids } } });
      await tx.qaReport.deleteMany({ where: { uploadedById: qa.userId } });
      await tx.notification.deleteMany({ where: { userId: { in: users } } });
      await tx.nudge.deleteMany({ where: { entityId: { in: ids } } }).catch(() => undefined);
      await tx.domainEvent.deleteMany({ where: { entityId: alpha } });
      await tx.checkIn.deleteMany({ where: { projectId: alpha } });
      await tx.auditLog.deleteMany({ where: { actorId: { in: users } } });
      await tx.roleAssignment.deleteMany({ where: { userId: { in: users } } });
      await tx.project.deleteMany({ where: { id: alpha } });
    });
    await cleanupFixtureUsers(rbId);
    await prisma.$disconnect();
  });

  it("confirming flags the differences and tells the PM — nothing on either side changes", async () => {
    const out = await confirmQaReport(qa, { qaReportId: await report(), projects: [view(alpha)] }, NOW);
    expect(out.conflicts).toEqual({ opened: 2, closed: 0 });
    const list = await listQaConflicts(pm, { month: "2026-11", projectId: alpha });
    expect(list.map((c) => c.kind).sort()).toEqual(["critical_issues", "rag"]);
    const rag = list.find((c) => c.kind === "rag")!;
    expect(rag).toMatchObject({ qaValue: "Red", pmValue: "Green", state: "open", canRespond: true, canClose: false });
    const note = await withTenant(pm, (tx) => tx.notification.findFirst({ where: { userId: pm.userId, kind: "attention" }, orderBy: { createdAt: "desc" }, select: { message: true, link: true } }));
    expect(note?.message).toMatch(/QA's November 2026 report differs on Conflict Alpha/);
    const checkIn = await withTenant(pm, (tx) => tx.checkIn.findFirstOrThrow({ where: { projectId: alpha }, select: { status: true, computedRag: true, ragOverride: true, narrative: true } }));
    expect(checkIn).toMatchObject({ status: "Confirmed", narrative: "All good this week." });
    expect(checkIn.ragOverride ?? checkIn.computedRag).toBe("Green");
  });

  it("only the project's PM answers; explaining needs a reason; the Heads hear of it", async () => {
    const [c] = (await listQaConflicts(head, { month: "2026-11", projectId: alpha })).filter((x) => x.kind === "rag");
    await expect(respondQaConflict(otherPm, c!.id, { action: "agree" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(respondQaConflict(pm, c!.id, { action: "explain", note: "short" })).rejects.toBeInstanceOf(QaConflictError);
    await respondQaConflict(pm, c!.id, { action: "explain", note: "QA's Red predates the vendor fix on 14 Nov." });
    const after = (await listQaConflicts(qa, { projectId: alpha })).find((x) => x.id === c!.id)!;
    expect(after).toMatchObject({ state: "explained", pmResponse: "QA's Red predates the vendor fix on 14 Nov.", canClose: true });
    const told = await withTenant(qa, (tx) => tx.notification.count({ where: { userId: { in: [qa.userId, head.userId] }, message: { contains: "explained the difference" } } }));
    expect(told).toBe(2);
  });

  it("the Head or Head of QA closes; a PM can't", async () => {
    const c = (await listQaConflicts(head, { projectId: alpha })).find((x) => x.kind === "rag")!;
    await expect(closeQaConflict(pm, c.id, { note: "x" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await closeQaConflict(qa, c.id, { note: "Agreed with the PM at the QA review." });
    await expect(closeQaConflict(head, c.id, {})).rejects.toMatchObject({ code: "CLOSED" });
    await expect(respondQaConflict(pm, c.id, { action: "agree" })).rejects.toMatchObject({ code: "CLOSED" });
  });

  it("re-confirming closes what no longer differs", async () => {
    const out = await confirmQaReport(qa, { qaReportId: await report(), projects: [view(alpha, { rag: "Green", overallRaw: "GREEN", dimensions: [{ name: "Schedule", raw: "Green", rag: "Green" }], issues: { total: 10, raisedText: "", open: 1, openText: "1 Major", severities: { major: 1 } } })] }, NOW);
    expect(out.conflicts).toEqual({ opened: 0, closed: 1 });
    const open = await listQaConflicts(head, { projectId: alpha, openOnly: true });
    expect(open).toEqual([]);
  });

  it("an unanswered conflict is nudged to the PM, then escalated to the Heads", async () => {
    await confirmQaReport(qa, { qaReportId: await report(), projects: [view(alpha)] }, NOW);
    const id = (await listQaConflicts(head, { projectId: alpha, openOnly: true })).find((c) => c.kind === "critical_issues")!.id;
    const nudges = (later: number) => withTenant(head, (tx) => collectCandidates(tx, new Date(Date.now() + later * 86_400_000)));
    expect((await nudges(0)).some((n) => n.entityId === id)).toBe(false);
    const soon = (await nudges(5)).find((n) => n.entityId === id)!;
    expect(soon).toMatchObject({ signal: "qa_conflict_open", level: 0 });
    expect(soon.recipientsByLevel[0]).toContain(pm.userId);
    const late = (await nudges(12)).find((n) => n.entityId === id)!;
    expect(late.level).toBe(2);
    expect(late.recipientsByLevel[2]).toEqual(expect.arrayContaining([qa.userId, head.userId]));
  });

  it("shows on the project, the Quality table and the Daily Brief (QA plan B4)", async () => {
    const card = (await getProjectQa(pm, alpha))!;
    expect(card.month).toBe("2026-11");
    expect(card.qa).toMatchObject({ qaRag: "Red" });
    expect(card.pm).toMatchObject({ rag: "Green", isoWeek: "2026-W47", narrative: "All good this week." });
    expect(card.conflicts.some((c) => c.state !== "closed")).toBe(true);

    const month = await getQaMonth(qa, "2026-11", NOW);
    // The status difference was closed by hand above and stays closed; the critical one reopened.
    expect(month.rows.find((r) => r.projectId === alpha)).toMatchObject({ qaRag: "Red", pmRag: "Green", openConflicts: 1 });

    const pmBrief = await getBriefExtras(pm, "ProjectManager", [{ id: alpha, pmIds: [pm.userId] }] as never, NOW);
    expect(pmBrief.qaConflicts).toMatchObject({ mine: true, projects: [{ id: alpha, name: "Conflict Alpha" }] });
    const qaBrief = await getBriefExtras(qa, "HeadOfQA", [], NOW);
    expect(qaBrief.qaConflicts?.mine).toBe(false);
    expect(qaBrief.qaConflicts?.projects.some((p) => p.id === alpha)).toBe(true);
  });

  it("follows the PM's side too: a later update opens or closes a difference, and so does a gate", async () => {
    const seed = { tenantId: rbId, userId: "seed" };
    const bravo = (await withTenant(seed, (tx) => tx.project.create({ data: { tenantId: rbId, code: "QAC-B", name: "Conflict Bravo", type: "Project", priority: "Med", status: "OnTrack", leadUserId: pm.userId }, select: { id: true } }))).id;
    try {
      // QA reports first (Amber, SIT in progress); the PM hasn't updated yet → nothing to compare.
      const qaView = view(bravo, { rag: "Amber", overallRaw: "AMBER", dimensions: [], environments: [{ name: "SIT", value: "In progress" }], issues: { total: 1, raisedText: "", open: 0, openText: "", severities: {} } });
      expect((await confirmQaReport(qa, { qaReportId: await report(), projects: [qaView] }, NOW)).conflicts.opened).toBe(0);
      // The PM then confirms Green → the status difference opens on the PM's own action.
      await confirmCheckIn(pm, bravo, { narrative: "On track.", ragOverride: "Green", overrideReason: "All milestones met." }, NOW);
      const afterGreen = await listQaConflicts(head, { projectId: bravo, openOnly: true });
      expect(afterGreen.map((c) => c.kind)).toEqual(["rag"]);
      // …and re-confirming Amber closes it again.
      await confirmCheckIn(pm, bravo, { narrative: "At risk now.", ragOverride: "Amber", overrideReason: "Vendor slipped a week." }, NOW);
      expect((await listQaConflicts(head, { projectId: bravo, openOnly: true })).filter((c) => c.kind === "rag")).toEqual([]);
      // A testing gate marked Done while QA says SIT is in progress → a stage difference.
      const tpl = await withTenant(seed, (tx) => tx.checkpointTemplate.create({ data: { tenantId: rbId, name: "QAC template", checkpoints: { create: [{ tenantId: rbId, name: "SIT", orderIndex: 1 }] } }, select: { id: true, checkpoints: { select: { id: true } } } }));
      await withTenant(seed, (tx) => tx.project.update({ where: { id: bravo }, data: { checkpointTemplateId: tpl.id } }));
      await setCheckpointState(head, bravo, { checkpointId: tpl.checkpoints[0]!.id, state: "Done", overrideReason: "Signed off in the steering meeting." } as never);
      const stage = (await listQaConflicts(head, { projectId: bravo, openOnly: true })).find((c) => c.kind === "environment");
      expect(stage).toMatchObject({ qaValue: "SIT: In progress", pmValue: "SIT: Done" });
      await withTenant(seed, async (tx) => {
        await tx.project.update({ where: { id: bravo }, data: { checkpointTemplateId: null } });
        await tx.checkpointTemplate.delete({ where: { id: tpl.id } });
      });
    } finally {
      await withTenant(seed, async (tx) => {
        const ids = (await tx.qaConflict.findMany({ where: { projectId: bravo }, select: { id: true } })).map((c) => c.id);
        await tx.domainEvent.deleteMany({ where: { entityId: { in: [...ids, bravo] } } });
        await tx.checkIn.deleteMany({ where: { projectId: bravo } });
        await tx.project.delete({ where: { id: bravo } });
      });
    }
  });

  it("another tenant sees no conflicts", async () => {
    const other = { tenantId: dbId, userId: "seed", roles: ["HeadOfProjects"] };
    expect(await listQaConflicts(other, { projectId: alpha })).toEqual([]);
    expect(await getProjectQa(other, alpha)).toBeNull();
  });
});
