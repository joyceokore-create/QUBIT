// @vitest-environment node
// QA plan C — KPIs from what people submitted, for one fictional month (March 2025, weeks
// 10–13): PM reporting (on time, rated above QUBIT, late surprises, QA differences and answer
// time), delivery (days on track, milestones, overdue tasks, days in stage), quality (from QA's
// report) and governance (roll-ups on time, overdue decisions). Heads and Executives only;
// targets and "Recompute now" are kpi:manage; nothing crosses a tenant.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { withTenant, type TenantContext } from "@/lib/tenant";
import { computeKpiRows, getKpiScorecard, KpiError, monthsToCompute, recomputeKpis, scorecardCsv, setKpiTarget, storeKpis } from "@/server/kpis";
import { createUsers, cleanupFixtureUsers } from "./_users";
import { GET as kpisGet } from "@/app/api/kpis/route";
import { POST as recomputePost } from "@/app/api/kpis/recompute/route";
import { POST as targetsPost } from "@/app/api/kpis/targets/route";

const MONTH = "2025-03";
const NOW = new Date("2025-04-10T10:00:00Z");
const at = (iso: string) => new Date(`${iso}T10:00:00Z`);

describe("KPIs", () => {
  let rbId: string;
  let dbId: string;
  let pm: TenantContext;
  let head: TenantContext;
  let exec: TenantContext;
  let alpha: string;
  let bravo: string;
  const users: string[] = [];

  beforeAll(async () => {
    const [rb, db] = await Promise.all([prisma.tenant.findUnique({ where: { slug: "riverbank" } }), prisma.tenant.findUnique({ where: { slug: "demo-b" } })]);
    if (!rb || !db) throw new Error("Seed required.");
    rbId = rb.id;
    dbId = db.id;
    const [a, b, c] = await createUsers(rbId, 3, "kpi");
    users.push(a.id, b.id, c.id);
    pm = { tenantId: rbId, userId: a.id, roles: ["ProjectManager"] };
    head = { tenantId: rbId, userId: b.id, roles: ["HeadOfProjects"] };
    exec = { tenantId: rbId, userId: c.id, roles: ["Executive"] };
    const seed = { tenantId: rbId, userId: "seed" };
    await withTenant(seed, async (tx) => {
      const mk = (code: string, name: string) => tx.project.create({ data: { tenantId: rbId, code, name, type: "Project", priority: "Med", status: "OnTrack", leadUserId: pm.userId, createdAt: at("2025-01-01") }, select: { id: true } }).then((p) => p.id);
      alpha = await mk("KPI-A", "KPI Alpha");
      bravo = await mk("KPI-B", "KPI Bravo");
      const ci = (week: string, o: { status?: string; computedRag: string; ragOverride?: string; sent?: string }) =>
        tx.checkIn.create({ data: { tenantId: rbId, projectId: alpha, isoWeek: week, status: o.status ?? "Confirmed", computedRag: o.computedRag, ragOverride: o.ragOverride ?? null, submittedToHeadAt: o.sent ? at(o.sent) : null } });
      await ci("2025-W09", { computedRag: "Green", sent: "2025-02-27" }); // the week before the month: Green
      await ci("2025-W10", { computedRag: "Red", sent: "2025-03-06" }); // on time; Green → Red = a late surprise
      await ci("2025-W11", { computedRag: "Amber", sent: "2025-03-20" }); // sent after its week ended
      await ci("2025-W13", { computedRag: "Amber", ragOverride: "Green", sent: "2025-03-27" }); // on time, rated above QUBIT
      for (let d = 1; d <= 10; d++) {
        await tx.projectSnapshot.create({ data: { tenantId: rbId, projectId: alpha, day: new Date(Date.UTC(2025, 2, d)), status: "OnTrack", rag: d <= 7 ? "Green" : "Amber", progress: 50, tasksOpen: 3, tasksCompleted: 1, tasksOverdue: 1, blockersOpen: 0, risksOpen: 0, stage: "Build" } });
      }
      await tx.projectSnapshot.create({ data: { tenantId: rbId, projectId: alpha, day: new Date(Date.UTC(2025, 1, 20)), status: "OnTrack", rag: "Green", progress: 40, tasksOpen: 3, tasksCompleted: 0, tasksOverdue: 0, blockersOpen: 0, risksOpen: 0, stage: "Design" } });
      await tx.projectMilestone.createMany({ data: [{ tenantId: rbId, projectId: alpha, name: "M1", dueDate: at("2025-03-15"), status: "Done" }, { tenantId: rbId, projectId: alpha, name: "M2", dueDate: at("2025-03-25"), status: "Pending" }] });
      const qaReport = await tx.qaReport.create({ data: { tenantId: rbId, month: MONTH, uploadedById: head.userId, fileName: "qa.pdf", format: "pdf", sizeBytes: 1, sha256: "kpi", fileData: "", status: "confirmed" }, select: { id: true } });
      const qpr = await tx.qaProjectReport.create({ data: { tenantId: rbId, qaReportId: qaReport.id, projectId: alpha, month: MONTH, qaRag: "Amber", coverage: { label: "Tests covered", pct: 75, detail: "" }, issues: { severities: { critical: 2 } }, blocked: { count: 1, detail: "Test data" } }, select: { id: true } });
      await tx.qaConflict.create({ data: { tenantId: rbId, qaProjectReportId: qpr.id, projectId: alpha, month: MONTH, kind: "rag", qaValue: "Red", pmValue: "Green", createdAt: at("2025-03-10"), respondedAt: at("2025-03-12"), state: "explained" } });
      await tx.portfolioReport.create({ data: { tenantId: rbId, isoWeek: "2025-W10", status: "Approved", approvedAt: at("2025-03-07") } });
      await tx.portfolioReport.create({ data: { tenantId: rbId, isoWeek: "2025-W11", status: "Approved", approvedAt: at("2025-03-19") } });
      await tx.portfolioReport.create({ data: { tenantId: rbId, isoWeek: "2025-W13", status: "Draft" } });
      await tx.decisionRequest.create({ data: { tenantId: rbId, title: "KPI fixture decision", raisedById: head.userId, dueDate: at("2025-03-20"), status: "waiting" } });
    });
  });

  afterAll(async () => {
    await withTenant({ tenantId: rbId, userId: "seed" }, async (tx) => {
      await tx.kpiValue.deleteMany({ where: { month: { in: [MONTH, "2025-04"] } } });
      await tx.kpiTarget.deleteMany({ where: { kpi: "pm_on_time_pct" } });
      await tx.decisionRequest.deleteMany({ where: { title: "KPI fixture decision" } });
      await tx.portfolioReport.deleteMany({ where: { isoWeek: { in: ["2025-W10", "2025-W11", "2025-W13"] } } });
      await tx.qaReport.deleteMany({ where: { sha256: "kpi" } });
      await tx.projectMilestone.deleteMany({ where: { projectId: { in: [alpha, bravo] } } });
      await tx.projectSnapshot.deleteMany({ where: { projectId: { in: [alpha, bravo] } } });
      await tx.checkIn.deleteMany({ where: { projectId: { in: [alpha, bravo] } } });
      await tx.auditLog.deleteMany({ where: { actorId: { in: users } } });
      await tx.project.deleteMany({ where: { id: { in: [alpha, bravo] } } });
    });
    await cleanupFixtureUsers(rbId);
    await prisma.$disconnect();
  });

  const value = (rows: Awaited<ReturnType<typeof computeKpiRows>>, kpi: string, scopeId: string) => rows.find((r) => r.kpi === kpi && r.scopeId === scopeId);

  it("computes PM reporting from the check-ins and QA's differences", async () => {
    const rows = await withTenant(head, (tx) => computeKpiRows(tx, MONTH, NOW));
    // Two projects × four weeks due; on time: Alpha weeks 10 and 13 → 2 of 8.
    expect(value(rows, "pm_on_time_pct", pm.userId)).toMatchObject({ value: 25, detail: "2 of 8 weekly updates" });
    expect(value(rows, "pm_optimism_pct", pm.userId)?.value).toBeCloseTo(100 / 3);
    expect(value(rows, "pm_late_surprises", pm.userId)?.value).toBe(1);
    expect(value(rows, "pm_qa_differences", pm.userId)?.value).toBe(1);
    expect(value(rows, "pm_qa_answer_days", pm.userId)?.value).toBe(2);
  });

  it("computes delivery, quality and governance", async () => {
    const rows = await withTenant(head, (tx) => computeKpiRows(tx, MONTH, NOW));
    expect(value(rows, "delivery_on_track_pct", alpha)).toMatchObject({ value: 70, detail: "7 of 10 days Green" });
    expect(value(rows, "milestone_hit_pct", alpha)?.value).toBe(50);
    expect(value(rows, "overdue_tasks_avg", alpha)?.value).toBe(1);
    expect(value(rows, "days_in_stage", alpha)).toMatchObject({ value: 18, detail: "Build" }); // 21 Feb … 10 Mar
    expect(value(rows, "qa_status", alpha)).toMatchObject({ value: 1, detail: "Amber" });
    expect(value(rows, "qa_coverage_pct", alpha)?.value).toBe(75);
    expect(value(rows, "qa_critical_open", alpha)?.value).toBe(2);
    expect(value(rows, "qa_blocked", alpha)?.value).toBe(1);
    expect(value(rows, "rollup_on_time_pct", "tenant")).toMatchObject({ value: 25, detail: "1 of 4 weeks" });
    expect(value(rows, "decisions_overdue", "tenant")?.value).toBeGreaterThanOrEqual(1);
    expect(value(rows, "delivery_on_track_pct", bravo)).toBeUndefined(); // no snapshots → no value, not 0
  });

  it("only Heads and Executives read the scorecard; bands follow the tenant's targets", async () => {
    await withTenant(head, (tx) => storeKpis(tx, rbId, MONTH, NOW));
    await expect(getKpiScorecard(pm, MONTH, NOW)).rejects.toBeInstanceOf(KpiError);
    const card = await getKpiScorecard(exec, MONTH, NOW);
    expect(card.canManage).toBe(false);
    const pmRow = card.areas.find((a) => a.area === "pm")!.rows.find((r) => r.scopeId === pm.userId)!;
    expect(pmRow.cells.pm_on_time_pct).toMatchObject({ display: "25%", band: "Red" });

    await expect(setKpiTarget(exec, "pm_on_time_pct", { green: 20, amber: 10 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(setKpiTarget(head, "pm_on_time_pct", { green: 10, amber: 20 })).rejects.toMatchObject({ code: "VALIDATION" });
    await setKpiTarget(head, "pm_on_time_pct", { green: 20, amber: 10 });
    const after = await getKpiScorecard(head, MONTH, NOW);
    expect(after.canManage).toBe(true);
    expect(after.areas.find((a) => a.area === "pm")!.rows.find((r) => r.scopeId === pm.userId)!.cells.pm_on_time_pct!.band).toBe("Green");
    expect(scorecardCsv(after)).toMatch(/2025-03,PM Reporting,person,.*,On time,25%,Green,2 of 8 weekly updates,/);
  });

  it("recomputing needs kpi:manage; the nightly window finalises last month on days 1–3 only", async () => {
    await expect(recomputeKpis(exec, NOW)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(monthsToCompute(new Date("2025-04-02T01:00:00Z"))).toEqual(["2025-03", "2025-04"]);
    expect(monthsToCompute(new Date("2025-04-10T01:00:00Z"))).toEqual(["2025-04"]);
    const out = await recomputeKpis(head, new Date("2025-04-02T01:00:00Z"));
    expect(out.months).toEqual(["2025-03", "2025-04"]);
  });

  it("another tenant sees none of it", async () => {
    const other = { tenantId: dbId, userId: "seed", roles: ["HeadOfProjects"] };
    const card = await getKpiScorecard(other, MONTH, NOW);
    expect(card.areas.flatMap((a) => a.rows).some((r) => r.scopeId === alpha || r.scopeId === pm.userId)).toBe(false);
  });

  it("the routes refuse without a session", async () => {
    expect((await kpisGet(new Request("http://x/api/kpis?format=csv"))).status).toBe(401);
    expect((await recomputePost()).status).toBe(401);
    expect((await targetsPost(new Request("http://x/api/kpis/targets", { method: "POST", body: "{}" }))).status).toBe(401);
  });
});
