import "server-only";
import type { Prisma } from "@prisma/client";
import { audit } from "@/lib/audit";
import { businessDaysBetween } from "@/lib/board-lens";
import { isoWeekId, isoWeekMonday } from "@/lib/iso-week";
import { isoWeeksOfMonth, isValidMonth, monthId, shiftMonth } from "@/lib/iso-month";
import { bandOf, formatKpi, KPI_AREAS, KPI_BY_CODE, KPIS, validTarget, type KpiArea, type KpiBand, type KpiDef, type KpiScope } from "@/lib/kpi-catalogue";
import { PM_SELECT, pmIdsOf } from "@/lib/ownership";
import { can } from "@/lib/rbac";
import { withTenant, type TenantContext } from "@/lib/tenant";

/**
 * QA plan C — KPIs from what people submit, for Heads and Executives only (kpi:read). The
 * nightly job computes the current month (and finalises the previous one on days 1–3, after
 * which it is frozen); a Head can also "Recompute now" (kpi:manage). Values are written per
 * scope (person, project, portfolio, tenant) into kpi_value; nothing else is changed.
 */

export class KpiError extends Error {
  constructor(
    message: string,
    public code: "FORBIDDEN" | "BAD_MONTH" | "VALIDATION",
  ) {
    super(message);
    this.name = "KpiError";
  }
}

type Row = { kpi: string; scopeType: KpiScope; scopeId: string; label: string; value: number | null; detail: string };
const RANK: Record<string, number> = { Green: 0, Amber: 1, Red: 2 };
const DAY = 86_400_000;
const pct = (n: number, d: number) => (d > 0 ? (n / d) * 100 : null);
const weekEnd = (isoWeek: string) => new Date(isoWeekMonday(isoWeek).getTime() + 7 * DAY);
const monthWindow = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) };
};

/** Every KPI for one month, from the tenant's data, as rows to store. Exported for tests. */
export async function computeKpiRows(tx: Prisma.TransactionClient, month: string, now = new Date()): Promise<Row[]> {
  const rows: Row[] = [];
  const push = (kpi: string, scopeType: KpiScope, scopeId: string, label: string, value: number | null, detail: string) => {
    if (value !== null && Number.isFinite(value)) rows.push({ kpi, scopeType, scopeId, label, value, detail });
  };
  const { start, end } = monthWindow(month);
  const until = now < end ? now : end;
  const weeks = isoWeeksOfMonth(month);
  const ended = weeks.filter((w) => weekEnd(w) <= now);
  const prevWeek = (w: string) => isoWeekId(new Date(isoWeekMonday(w).getTime() - 7 * DAY));

  const projects = await tx.project.findMany({
    where: { status: { not: "Cancelled" }, createdAt: { lt: end } },
    select: { id: true, code: true, name: true, status: true, createdAt: true, portfolioId: true, portfolio: { select: { name: true } }, ...PM_SELECT },
  });
  const projectIds = projects.map((p) => p.id);
  const live = projects.filter((p) => !["Completed", "Cancelled"].includes(p.status));

  // ── PM reporting ──────────────────────────────────────────────────────────────────────
  const allWeeks = [...new Set([...weeks, ...weeks.map(prevWeek)])];
  const [checkIns, conflicts] = await Promise.all([
    tx.checkIn.findMany({ where: { projectId: { in: projectIds }, isoWeek: { in: allWeeks } }, select: { projectId: true, isoWeek: true, status: true, computedRag: true, ragOverride: true, submittedToHeadAt: true } }),
    tx.qaConflict.findMany({ where: { month }, select: { projectId: true, createdAt: true, respondedAt: true } }),
  ]);
  const ciOf = new Map(checkIns.map((c) => [`${c.projectId}:${c.isoWeek}`, c]));
  const reported = (c: (typeof checkIns)[number]) => c.ragOverride ?? c.computedRag;
  const pmIds = [...new Set(live.flatMap((p) => pmIdsOf(p)))];
  const people = new Map((await tx.user.findMany({ where: { id: { in: pmIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name ?? "Unnamed"]));
  for (const pm of pmIds) {
    const mine = live.filter((p) => pmIdsOf(p).includes(pm));
    let due = 0, onTime = 0, confirmed = 0, above = 0, surprises = 0;
    for (const p of mine) {
      for (const w of ended) {
        if (p.createdAt >= weekEnd(w)) continue;
        due++;
        const c = ciOf.get(`${p.id}:${w}`);
        if (c?.status === "Confirmed" && c.submittedToHeadAt && c.submittedToHeadAt <= weekEnd(w)) onTime++;
      }
      for (const w of weeks) {
        const c = ciOf.get(`${p.id}:${w}`);
        if (c?.status !== "Confirmed") continue;
        confirmed++;
        if (c.ragOverride && RANK[c.ragOverride]! < RANK[c.computedRag]!) above++;
        const prev = ciOf.get(`${p.id}:${prevWeek(w)}`);
        if (prev?.status === "Confirmed" && reported(prev) === "Green" && reported(c) === "Red") surprises++;
      }
    }
    const label = people.get(pm) ?? "Unnamed";
    push("pm_on_time_pct", "person", pm, label, pct(onTime, due), `${onTime} of ${due} weekly updates`);
    push("pm_optimism_pct", "person", pm, label, pct(above, confirmed), `${above} of ${confirmed} confirmed updates`);
    if (confirmed > 0 || due > 0) push("pm_late_surprises", "person", pm, label, surprises, surprises ? `${surprises} Green → Red` : "None");
    const theirs = conflicts.filter((c) => mine.some((p) => p.id === c.projectId));
    push("pm_qa_differences", "person", pm, label, theirs.length, `${theirs.length} this month`);
    const answered = theirs.filter((c) => c.respondedAt);
    if (answered.length) push("pm_qa_answer_days", "person", pm, label, answered.reduce((s, c) => s + businessDaysBetween(c.createdAt, c.respondedAt!), 0) / answered.length, `${answered.length} answered`);
  }

  // ── Delivery ──────────────────────────────────────────────────────────────────────────
  const [snaps, milestones] = await Promise.all([
    tx.projectSnapshot.findMany({ where: { projectId: { in: projectIds }, day: { gte: start, lt: until } }, select: { projectId: true, day: true, rag: true, tasksOverdue: true, stage: true }, orderBy: { day: "asc" } }),
    tx.projectMilestone.findMany({ where: { projectId: { in: projectIds }, dueDate: { gte: start, lt: until } }, select: { projectId: true, status: true } }),
  ]);
  type Agg = { days: number; green: number; overdue: number; due: number; done: number };
  const blank = (): Agg => ({ days: 0, green: 0, overdue: 0, due: 0, done: 0 });
  const byProject = new Map<string, Agg>();
  for (const s of snaps) {
    const a = byProject.get(s.projectId) ?? blank();
    a.days++;
    if (s.rag === "Green") a.green++;
    a.overdue += s.tasksOverdue;
    byProject.set(s.projectId, a);
  }
  for (const m of milestones) {
    const a = byProject.get(m.projectId) ?? blank();
    a.due++;
    if (m.status === "Done") a.done++;
    byProject.set(m.projectId, a);
  }
  const deliveryRows = (scopeType: KpiScope, scopeId: string, label: string, a: Agg) => {
    push("delivery_on_track_pct", scopeType, scopeId, label, pct(a.green, a.days), `${a.green} of ${a.days} days Green`);
    push("milestone_hit_pct", scopeType, scopeId, label, pct(a.done, a.due), `${a.done} of ${a.due} due`);
    if (a.days) push("overdue_tasks_avg", scopeType, scopeId, label, a.overdue / a.days, "per day");
  };
  const portfolios = new Map<string, { name: string; agg: Agg }>();
  const tenantAgg = blank();
  for (const p of projects) {
    const a = byProject.get(p.id);
    if (!a) continue;
    deliveryRows("project", p.id, `${p.code} ${p.name}`, a);
    const key = p.portfolioId ?? "none";
    const pf = portfolios.get(key) ?? { name: p.portfolio?.name ?? "Unassigned", agg: blank() };
    for (const k of Object.keys(a) as (keyof Agg)[]) {
      pf.agg[k] += a[k];
      tenantAgg[k] += a[k];
    }
    portfolios.set(key, pf);
  }
  for (const [id, pf] of portfolios) deliveryRows("portfolio", id, pf.name, pf.agg);
  deliveryRows("tenant", "tenant", "All projects", tenantAgg);
  // Days in the current stage at the month's last snapshot.
  const lastSnap = new Map<string, (typeof snaps)[number]>();
  for (const s of snaps) lastSnap.set(s.projectId, s);
  for (const [projectId, s] of lastSnap) {
    if (!s.stage) continue;
    const before = await tx.projectSnapshot.findFirst({ where: { projectId, day: { lt: s.day }, NOT: { stage: s.stage } }, orderBy: { day: "desc" }, select: { day: true } });
    const first = before ? null : await tx.projectSnapshot.findFirst({ where: { projectId }, orderBy: { day: "asc" }, select: { day: true } });
    const since = before ? new Date(before.day.getTime() + DAY) : (first?.day ?? s.day);
    const p = projects.find((x) => x.id === projectId)!;
    push("days_in_stage", "project", projectId, `${p.code} ${p.name}`, Math.round((s.day.getTime() - since.getTime()) / DAY) + 1, s.stage);
  }

  // ── Quality (QA's monthly report) ─────────────────────────────────────────────────────
  const qa = await tx.qaProjectReport.findMany({ where: { month }, select: { projectId: true, qaRag: true, coverage: true, issues: true, blocked: true } });
  const differing = new Set(conflicts.map((c) => c.projectId));
  let covSum = 0, covN = 0, critical = 0, blocked = 0;
  const agreement = new Map<string, { name: string; n: number; ok: number }>();
  for (const r of qa) {
    const p = projects.find((x) => x.id === r.projectId);
    if (!p) continue;
    const label = `${p.code} ${p.name}`;
    if (r.qaRag) push("qa_status", "project", p.id, label, RANK[r.qaRag]!, r.qaRag);
    const cov = (r.coverage as { pct?: number | null }).pct;
    if (typeof cov === "number") {
      push("qa_coverage_pct", "project", p.id, label, cov, "");
      covSum += cov;
      covN++;
    }
    const crit = (r.issues as { severities?: Record<string, number> }).severities?.critical;
    if (typeof crit === "number") {
      push("qa_critical_open", "project", p.id, label, crit, "");
      critical += crit;
    }
    const b = (r.blocked as { count?: number | null }).count;
    if (typeof b === "number") {
      push("qa_blocked", "project", p.id, label, b, (r.blocked as { detail?: string }).detail ?? "");
      blocked += b;
    }
    const key = p.portfolioId ?? "none";
    const ag = agreement.get(key) ?? { name: p.portfolio?.name ?? "Unassigned", n: 0, ok: 0 };
    ag.n++;
    if (!differing.has(p.id)) ag.ok++;
    agreement.set(key, ag);
  }
  if (qa.length) {
    push("qa_coverage_pct", "tenant", "tenant", "All projects", covN ? covSum / covN : null, `average of ${covN}`);
    push("qa_critical_open", "tenant", "tenant", "All projects", critical, "");
    push("qa_blocked", "tenant", "tenant", "All projects", blocked, "");
    const n = [...agreement.values()].reduce((s, a) => s + a.n, 0);
    const ok = [...agreement.values()].reduce((s, a) => s + a.ok, 0);
    push("qa_agreement_pct", "tenant", "tenant", "All projects", pct(ok, n), `${ok} of ${n} projects`);
    for (const [id, a] of agreement) push("qa_agreement_pct", "portfolio", id, a.name, pct(a.ok, a.n), `${a.ok} of ${a.n} projects`);
  }

  // ── Governance ────────────────────────────────────────────────────────────────────────
  const [rollups, overdueDecisions] = await Promise.all([
    tx.portfolioReport.findMany({ where: { isoWeek: { in: ended } }, select: { isoWeek: true, status: true, approvedAt: true } }),
    tx.decisionRequest.count({ where: { status: "waiting", dueDate: { lt: until } } }),
  ]);
  const onTimeRollups = rollups.filter((r) => r.status === "Approved" && r.approvedAt && r.approvedAt <= weekEnd(r.isoWeek)).length;
  push("rollup_on_time_pct", "tenant", "tenant", "Roll-ups", pct(onTimeRollups, ended.length), `${onTimeRollups} of ${ended.length} weeks`);
  push("decisions_overdue", "tenant", "tenant", "Decisions", overdueDecisions, "");
  return rows;
}

/** Replace a month's stored KPI values with a fresh computation. */
export async function storeKpis(tx: Prisma.TransactionClient, tenantId: string, month: string, now = new Date()): Promise<number> {
  const rows = await computeKpiRows(tx, month, now);
  await tx.kpiValue.deleteMany({ where: { month } });
  if (rows.length) await tx.kpiValue.createMany({ data: rows.map((r) => ({ ...r, tenantId, month, computedAt: now })) });
  return rows.length;
}

/** The months the nightly job (re)computes: this month, and last month on days 1–3. */
export function monthsToCompute(now: Date): string[] {
  const current = monthId(now);
  return now.getUTCDate() <= 3 ? [shiftMonth(current, -1), current] : [current];
}

// ── reading ─────────────────────────────────────────────────────────────────────────────
export interface KpiCell {
  value: number | null;
  display: string;
  band: KpiBand | null;
  detail: string;
  /** Change from last month (same scope), when both exist. */
  delta: number | null;
}
export interface KpiScorecardRow {
  scopeType: KpiScope;
  scopeId: string;
  label: string;
  cells: Record<string, KpiCell>;
}
export interface KpiScorecard {
  month: string;
  months: string[];
  computedAt: Date | null;
  canManage: boolean;
  areas: { area: KpiArea; label: string; kpis: KpiDef[]; rows: KpiScorecardRow[] }[];
  targets: Record<string, { green: number; amber: number }>;
}

function assertReader(ctx: TenantContext) {
  if (!can(ctx, "kpi:read")) throw new KpiError("KPIs are for Heads and Executives.", "FORBIDDEN");
}

const SCOPE_ORDER: Record<KpiScope, number> = { tenant: 0, portfolio: 1, person: 2, project: 3 };

export async function getKpiScorecard(ctx: TenantContext, month?: string | null, now = new Date()): Promise<KpiScorecard> {
  assertReader(ctx);
  const current = monthId(now);
  const m = month || current;
  if (!isValidMonth(m) || m > current) throw new KpiError("Pick this month or an earlier one.", "BAD_MONTH");
  return withTenant(ctx, async (tx) => {
    const [values, previous, targets, months] = await Promise.all([
      tx.kpiValue.findMany({ where: { month: m } }),
      tx.kpiValue.findMany({ where: { month: shiftMonth(m, -1) }, select: { kpi: true, scopeType: true, scopeId: true, value: true } }),
      tx.kpiTarget.findMany({ select: { kpi: true, green: true, amber: true } }),
      tx.kpiValue.groupBy({ by: ["month"], orderBy: { month: "desc" }, take: 24 }),
    ]);
    const target = Object.fromEntries(targets.map((t) => [t.kpi, { green: t.green, amber: t.amber }]));
    const prev = new Map(previous.map((p) => [`${p.kpi}:${p.scopeType}:${p.scopeId}`, p.value]));
    const areas = KPI_AREAS.map(({ key, label }) => {
      const kpis = KPIS.filter((k) => k.area === key);
      const rows = new Map<string, KpiScorecardRow>();
      for (const v of values) {
        const def = KPI_BY_CODE.get(v.kpi);
        if (!def || def.area !== key) continue;
        const id = `${v.scopeType}:${v.scopeId}`;
        const row = rows.get(id) ?? { scopeType: v.scopeType as KpiScope, scopeId: v.scopeId, label: v.label, cells: {} };
        const before = prev.get(`${v.kpi}:${v.scopeType}:${v.scopeId}`);
        row.cells[v.kpi] = { value: v.value, display: formatKpi(def, v.value), band: bandOf(def, v.value, target[v.kpi]), detail: v.detail, delta: v.value !== null && before !== undefined && before !== null ? v.value - before : null };
        rows.set(id, row);
      }
      return { area: key, label, kpis, rows: [...rows.values()].sort((a, b) => SCOPE_ORDER[a.scopeType] - SCOPE_ORDER[b.scopeType] || a.label.localeCompare(b.label)) };
    });
    return {
      month: m,
      months: [...new Set([current, ...months.map((x) => x.month)])].sort().reverse(),
      computedAt: values.reduce<Date | null>((latest, v) => (!latest || v.computedAt > latest ? v.computedAt : latest), null),
      canManage: can(ctx, "kpi:manage"),
      areas,
      targets: target,
    };
  });
}

/** Recompute this month (and last month while it isn't frozen) now. kpi:manage. */
export async function recomputeKpis(ctx: TenantContext, now = new Date()): Promise<{ months: string[]; values: number }> {
  if (!can(ctx, "kpi:manage")) throw new KpiError("Only a Head recomputes KPIs.", "FORBIDDEN");
  const months = monthsToCompute(now);
  return withTenant(ctx, async (tx) => {
    let values = 0;
    for (const m of months) values += await storeKpis(tx, ctx.tenantId, m, now);
    await audit(tx, ctx, { action: "update", entityType: "kpi_value", entityId: months.join(","), after: { recomputed: values } });
    return { months, values };
  });
}

/** Set (or clear, with null) the tenant's band for a KPI. kpi:manage. */
export async function setKpiTarget(ctx: TenantContext, kpi: string, target: { green: number; amber: number } | null): Promise<void> {
  if (!can(ctx, "kpi:manage")) throw new KpiError("Only a Head sets KPI targets.", "FORBIDDEN");
  const def = KPI_BY_CODE.get(kpi);
  if (!def || def.unit === "rag") throw new KpiError("That KPI has no target to set.", "VALIDATION");
  if (target) {
    const problem = validTarget(def, target.green, target.amber);
    if (problem) throw new KpiError(problem, "VALIDATION");
  }
  await withTenant(ctx, async (tx) => {
    const before = await tx.kpiTarget.findUnique({ where: { tenantId_kpi: { tenantId: ctx.tenantId, kpi } }, select: { green: true, amber: true } });
    if (target) await tx.kpiTarget.upsert({ where: { tenantId_kpi: { tenantId: ctx.tenantId, kpi } }, create: { tenantId: ctx.tenantId, kpi, ...target }, update: target });
    else await tx.kpiTarget.deleteMany({ where: { kpi } });
    await audit(tx, ctx, { action: "update", entityType: "kpi_target", entityId: kpi, before: before ?? undefined, after: target ?? { cleared: true } });
  });
}

const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** The scorecard as CSV: one line per scope and KPI. */
export function scorecardCsv(card: KpiScorecard): string {
  const lines = [["Month", "Area", "Scope", "Name", "KPI", "Value", "Band", "Detail", "Change vs last month"].join(",")];
  for (const a of card.areas)
    for (const r of a.rows)
      for (const k of a.kpis) {
        const c = r.cells[k.code];
        if (!c) continue;
        lines.push([card.month, a.label, r.scopeType, r.label, k.label, c.display, c.band ?? "", c.detail, c.delta === null ? "" : String(Math.round(c.delta * 10) / 10)].map(csvCell).join(","));
      }
  return lines.join("\n") + "\n";
}
