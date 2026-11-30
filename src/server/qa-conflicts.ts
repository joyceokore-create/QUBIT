import "server-only";
import type { Prisma } from "@prisma/client";
import { audit } from "@/lib/audit";
import { canWriteProject } from "@/lib/access";
import { isoWeeksOfMonth, monthLabel } from "@/lib/iso-month";
import { PM_SELECT, pmIdsOf } from "@/lib/ownership";
import { can, isHeadOfProjects } from "@/lib/rbac";
import { findConflicts, type Rag } from "@/lib/qa-conflicts";
import { withTenant, type TenantContext } from "@/lib/tenant";
import { emitDomainEvent } from "@/server/events";

/**
 * QA plan B3 — conflicts between QA's monthly report and the PMs' weekly reports. Worked out
 * when QA confirms a report (reconcileQaConflicts), answered by the project's PM (explain, or
 * agree with QA), closed by the Head or Head of QA. Nobody's data is overwritten; every step
 * is audited and the people concerned are notified through domain events.
 */

export class QaConflictError extends Error {
  constructor(
    message: string,
    public code: "FORBIDDEN" | "NOT_FOUND" | "VALIDATION" | "CLOSED",
  ) {
    super(message);
    this.name = "QaConflictError";
  }
}

const isQaLead = (ctx: TenantContext) => ctx.roles.includes("HeadOfQA") || can(ctx, "qa_report:write");
const canClose = (ctx: TenantContext) => isQaLead(ctx) || isHeadOfProjects(ctx);

/** The PM side for a project and month: their last confirmed status, the gate track, QUBIT's open Critical issues. */
async function pmSide(tx: Prisma.TransactionClient, projectId: string, month: string) {
  const [checkIn, gates, critical] = await Promise.all([
    tx.checkIn.findFirst({ where: { projectId, isoWeek: { in: isoWeeksOfMonth(month) }, status: "Confirmed" }, orderBy: { isoWeek: "desc" }, select: { isoWeek: true, computedRag: true, ragOverride: true } }),
    tx.checkpointStatus.findMany({ where: { projectId, orgUnitId: null, moduleId: null }, select: { state: true, checkpoint: { select: { name: true } } } }),
    tx.issue.count({ where: { projectId, severity: "Critical", status: { notIn: ["Resolved", "Closed"] } } }),
  ]);
  return {
    rag: checkIn ? ((checkIn.ragOverride ?? checkIn.computedRag) as Rag) : null,
    isoWeek: checkIn?.isoWeek ?? null,
    gates: gates.map((g) => ({ name: g.checkpoint.name, state: g.state })),
    qubitCriticalOpen: critical,
  };
}

/**
 * Compare QA's view of a project for a month with what its PM reported, and bring the
 * conflict rows in line: a new difference opens (and tells the PM), one that still holds is
 * refreshed (an auto-closed one reopens), one that no longer holds closes itself.
 */
export async function reconcileQaConflicts(tx: Prisma.TransactionClient, ctx: TenantContext, qaProjectReportId: string): Promise<{ opened: number; closed: number }> {
  const qa = await tx.qaProjectReport.findUniqueOrThrow({
    where: { id: qaProjectReportId },
    select: { id: true, projectId: true, month: true, qaRag: true, dimensions: true, environments: true, issues: true, project: { select: { name: true, ...PM_SELECT } } },
  });
  const issues = qa.issues as { open?: number | null; openText?: string; severities?: Record<string, number> };
  const schedule = (qa.dimensions as { name: string; rag: Rag | null }[]).find((d) => d.name === "Schedule")?.rag ?? null;
  const found = findConflicts(
    { rag: qa.qaRag as Rag | null, schedule, environments: qa.environments as { name: string; value: string }[], criticalOpen: issues.severities?.critical ?? null, openText: issues.openText ?? "" },
    await pmSide(tx, qa.projectId, qa.month),
  );
  const existing = await tx.qaConflict.findMany({ where: { qaProjectReportId: qa.id } });
  const pms = pmIdsOf(qa.project);
  const link = `/projects/${qa.projectId}?tab=Delivery`;
  let opened = 0;
  let closed = 0;
  for (const c of found) {
    const prior = existing.find((e) => e.kind === c.kind);
    if (prior) {
      const reopen = prior.state === "closed" && prior.closeNote === "No longer differs";
      await tx.qaConflict.update({ where: { id: prior.id }, data: { qaValue: c.qaValue, pmValue: c.pmValue, detail: c.detail, ...(reopen ? { state: "open", closedAt: null, closedById: null, closeNote: null } : {}) } });
      continue;
    }
    const row = await tx.qaConflict.create({ data: { tenantId: ctx.tenantId, qaProjectReportId: qa.id, projectId: qa.projectId, month: qa.month, kind: c.kind, qaValue: c.qaValue, pmValue: c.pmValue, detail: c.detail } });
    await audit(tx, ctx, { action: "create", entityType: "qa_conflict", entityId: row.id, after: { projectId: qa.projectId, month: qa.month, kind: c.kind } });
    await emitDomainEvent(tx, ctx, {
      type: "qa_conflict.opened",
      entityType: "qa_conflict",
      entityId: row.id,
      payload: { projectId: qa.projectId, month: qa.month, kind: c.kind },
      notify: pms.map((userId) => ({ userId, kind: "attention", message: `QA's ${monthLabel(qa.month)} report differs on ${qa.project.name}: ${c.detail} Explain, or agree with QA.`, link })),
    });
    opened++;
  }
  for (const e of existing) {
    if (found.some((c) => c.kind === e.kind) || e.state === "closed") continue;
    await tx.qaConflict.update({ where: { id: e.id }, data: { state: "closed", closedAt: new Date(), closedById: ctx.userId, closeNote: "No longer differs" } });
    await audit(tx, ctx, { action: "update", entityType: "qa_conflict", entityId: e.id, after: { state: "closed", reason: "no longer differs" } });
    closed++;
  }
  return { opened, closed };
}

/**
 * A PM confirmed an update, or a gate on the project's own track changed: compare QA's view
 * again so the differences follow the PM's side too (not only QA's confirm). `month` is the
 * month the update belongs to; a gate change uses QA's latest month for the project. Runs in
 * its own transaction after the PM's change and never fails it.
 */
export async function refreshQaConflicts(ctx: TenantContext, projectId: string, month?: string | null): Promise<void> {
  try {
    await withTenant(ctx, async (tx) => {
      const qa = await tx.qaProjectReport.findFirst({ where: { projectId, ...(month ? { month } : {}) }, orderBy: { month: "desc" }, select: { id: true } });
      if (qa) await reconcileQaConflicts(tx, ctx, qa.id);
    });
  } catch (e) {
    console.error("[qa-conflicts] refresh failed", e instanceof Error ? e.message : e);
  }
}

export interface QaConflictView {
  id: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  month: string;
  kind: string;
  qaValue: string;
  pmValue: string;
  detail: string;
  state: "open" | "explained" | "agreed" | "closed";
  pmResponse: string | null;
  respondedAt: Date | null;
  closeNote: string | null;
  closedAt: Date | null;
  createdAt: Date;
  /** What the viewer may do. */
  canRespond: boolean;
  canClose: boolean;
}

/** Conflicts for a month and/or a project (newest first). Report readers see all; others, projects they run. */
export async function listQaConflicts(ctx: TenantContext, filter: { month?: string | null; projectId?: string | null; openOnly?: boolean }): Promise<QaConflictView[]> {
  const rows = await withTenant(ctx, (tx) =>
    tx.qaConflict.findMany({
      where: { ...(filter.month ? { month: filter.month } : {}), ...(filter.projectId ? { projectId: filter.projectId } : {}), ...(filter.openOnly ? { state: { not: "closed" } } : {}) },
      include: { project: { select: { code: true, name: true } } },
      orderBy: [{ month: "desc" }, { createdAt: "desc" }],
      take: 200,
    }),
  );
  const out: QaConflictView[] = [];
  const writable = new Map<string, boolean>();
  for (const r of rows) {
    if (!writable.has(r.projectId)) writable.set(r.projectId, await canWriteProject(ctx, r.projectId));
    const mine = writable.get(r.projectId)!;
    if (!can(ctx, "reports:read") && !mine) continue;
    out.push({
      id: r.id,
      projectId: r.projectId,
      projectCode: r.project.code,
      projectName: r.project.name,
      month: r.month,
      kind: r.kind,
      qaValue: r.qaValue,
      pmValue: r.pmValue,
      detail: r.detail,
      state: r.state as QaConflictView["state"],
      pmResponse: r.pmResponse,
      respondedAt: r.respondedAt,
      closeNote: r.closeNote,
      closedAt: r.closedAt,
      createdAt: r.createdAt,
      canRespond: mine && r.state !== "closed",
      canClose: canClose(ctx) && r.state !== "closed",
    });
  }
  return out;
}

export const RESPONSE_MIN = 10;

/** The project's PM explains the difference, or agrees with QA. Tells the Head of QA and the Heads. */
export async function respondQaConflict(ctx: TenantContext, id: string, input: { action: "explain" | "agree"; note?: string | null }): Promise<void> {
  const note = (input.note ?? "").replace(/\s+/g, " ").trim().slice(0, 1000);
  if (input.action === "explain" && note.length < RESPONSE_MIN) throw new QaConflictError(`Say why, in at least ${RESPONSE_MIN} characters.`, "VALIDATION");
  const conflict = await withTenant(ctx, (tx) => tx.qaConflict.findUnique({ where: { id }, select: { id: true, projectId: true, state: true, month: true, project: { select: { name: true } } } }));
  if (!conflict) throw new QaConflictError("That conflict wasn't found.", "NOT_FOUND");
  if (!(await canWriteProject(ctx, conflict.projectId))) throw new QaConflictError("Only the project's PM answers QA's report.", "FORBIDDEN");
  if (conflict.state === "closed") throw new QaConflictError("This conflict is closed.", "CLOSED");
  await withTenant(ctx, async (tx) => {
    const state = input.action === "agree" ? "agreed" : "explained";
    await tx.qaConflict.update({ where: { id }, data: { state, pmResponse: note || null, respondedById: ctx.userId, respondedAt: new Date() } });
    await audit(tx, ctx, { action: "update", entityType: "qa_conflict", entityId: id, before: { state: conflict.state }, after: { state } });
    const heads = await tx.roleAssignment.findMany({ where: { role: { in: ["HeadOfQA", "HeadOfProjects"] } }, select: { userId: true } });
    await emitDomainEvent(tx, ctx, {
      type: "qa_conflict.answered",
      entityType: "qa_conflict",
      entityId: id,
      payload: { projectId: conflict.projectId, month: conflict.month, state },
      notify: [...new Set(heads.map((h) => h.userId))]
        .filter((u) => u !== ctx.userId)
        .map((userId) => ({ userId, kind: "attention", message: `${conflict.project.name}: the PM ${state === "agreed" ? "agrees with QA" : "explained the difference with QA"}${note ? ` — “${note.slice(0, 140)}”` : ""}.`, link: `/projects/${conflict.projectId}?tab=Delivery` })),
    });
  });
}

/** The Head or Head of QA closes a conflict, with a note. Tells the project's PM. */
export async function closeQaConflict(ctx: TenantContext, id: string, input: { note?: string | null }): Promise<void> {
  if (!canClose(ctx)) throw new QaConflictError("Only the Head or the Head of QA closes a conflict.", "FORBIDDEN");
  const note = (input.note ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
  await withTenant(ctx, async (tx) => {
    const conflict = await tx.qaConflict.findUnique({ where: { id }, select: { id: true, state: true, projectId: true, month: true, project: { select: { name: true, ...PM_SELECT } } } });
    if (!conflict) throw new QaConflictError("That conflict wasn't found.", "NOT_FOUND");
    if (conflict.state === "closed") throw new QaConflictError("This conflict is already closed.", "CLOSED");
    await tx.qaConflict.update({ where: { id }, data: { state: "closed", closedById: ctx.userId, closedAt: new Date(), closeNote: note || "Closed" } });
    await audit(tx, ctx, { action: "update", entityType: "qa_conflict", entityId: id, before: { state: conflict.state }, after: { state: "closed" } });
    await emitDomainEvent(tx, ctx, {
      type: "qa_conflict.closed",
      entityType: "qa_conflict",
      entityId: id,
      payload: { projectId: conflict.projectId, month: conflict.month },
      notify: pmIdsOf(conflict.project)
        .filter((u) => u !== ctx.userId)
        .map((userId) => ({ userId, kind: "attention", message: `The QA difference on ${conflict.project.name} was closed${note ? `: “${note.slice(0, 140)}”` : "."}`, link: `/projects/${conflict.projectId}?tab=Delivery` })),
    });
  });
}

// ── the project's QA card (QA plan B4) ───────────────────────────────────────────────────
export interface ProjectQaView {
  month: string;
  /** Months with a confirmed QA view of this project, newest first. */
  months: string[];
  qa: {
    qaRag: string | null;
    qaRagRaw: string;
    description: string;
    dimensions: { name: string; raw: string; rag: string | null }[];
    environments: { name: string; value: string }[];
    issues: { total: number | null; raisedText: string; open: number | null; openText: string };
    coverage: { label: string; pct: number | null; detail: string };
    blocked: { count: number | null; detail: string };
    areas: { area: string; lastMonth: string | null; thisMonth: string }[];
    focusNext: string;
    risks: string[];
    plan: string[];
  } | null;
  pm: { rag: string | null; isoWeek: string | null; narrative: string | null; gates: { name: string; state: string }[] };
  conflicts: QaConflictView[];
}

/**
 * QA's view of one project for a month next to what its PM reported, with the differences.
 * Anyone who can see the project reads it (RLS); `month` defaults to the latest QA month.
 * null when QA has never reported on the project.
 */
export async function getProjectQa(ctx: TenantContext, projectId: string, month?: string | null): Promise<ProjectQaView | null> {
  const data = await withTenant(ctx, async (tx) => {
    const months = (await tx.qaProjectReport.findMany({ where: { projectId }, select: { month: true }, orderBy: { month: "desc" } })).map((r) => r.month);
    if (!months.length) return null;
    const m = month && months.includes(month) ? month : months[0]!;
    const qa = await tx.qaProjectReport.findUnique({ where: { tenantId_projectId_month: { tenantId: ctx.tenantId, projectId, month: m } } });
    const side = await pmSide(tx, projectId, m);
    const checkIn = side.isoWeek ? await tx.checkIn.findFirst({ where: { projectId, isoWeek: side.isoWeek }, select: { narrative: true } }) : null;
    return { months, m, qa, side, narrative: checkIn?.narrative ?? null };
  });
  if (!data) return null;
  const { months, m, qa, side, narrative } = data;
  return {
    month: m,
    months,
    qa: qa
      ? {
          qaRag: qa.qaRag,
          qaRagRaw: qa.qaRagRaw,
          description: qa.description,
          dimensions: qa.dimensions as { name: string; raw: string; rag: string | null }[],
          environments: qa.environments as { name: string; value: string }[],
          issues: qa.issues as { total: number | null; raisedText: string; open: number | null; openText: string },
          coverage: qa.coverage as { label: string; pct: number | null; detail: string },
          blocked: qa.blocked as { count: number | null; detail: string },
          areas: qa.areas as { area: string; lastMonth: string | null; thisMonth: string }[],
          focusNext: qa.focusNext,
          risks: qa.risks as string[],
          plan: qa.plan as string[],
        }
      : null,
    pm: { rag: side.rag, isoWeek: side.isoWeek, narrative, gates: side.gates },
    conflicts: await listQaConflicts(ctx, { projectId, month: m }),
  };
}
