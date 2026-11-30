import { z } from "zod";
import { monthOfIsoWeek } from "@/lib/iso-month";
import { refreshQaConflicts } from "@/server/qa-conflicts";
import { CHECKIN_NARRATIVE_MAX, CHECKIN_REASON_MIN, CHECKIN_REASON_REQUIRED, checkInNarrative } from "@/lib/checkin-schema";
import type { Prisma } from "@prisma/client";
import { withTenant, type TenantContext } from "@/lib/tenant";
import { audit } from "@/lib/audit";
import { isoWeekId, weekWindow } from "@/lib/iso-week";
import { avgProgress } from "@/server/dashboard";
import { checkpointProgressByProject } from "@/server/checkpoints";
import { emitDomainEvent } from "@/server/events";
import { derivedRag, type Rag } from "@/server/health";
import { acknowledgedMemberLines } from "@/server/member-reports";
import { marketRagsForProject, worstRag, type MarketTrackRag } from "@/server/rollout";

/**
 * Friday check-ins (M2, docs/16-revamp-plan.md §7). The system drafts the weekly status
 * from the outbox + snapshots — the lead never types what QUBIT already knows. The lead
 * reviews, writes ONE narrative line, and confirms. A RAG override needs a reason and
 * expires after 7 days (an override that outlives its week is a stale opinion, not a
 * status). The confirmed check-in IS the project's line in the Friday report.
 */

export const RAGS = ["Green", "Amber", "Red"] as const;

export interface CheckInDraft {
  tasksCompleted: number;
  blockersOpened: number;
  blockersResolved: number;
  milestonesDone: string[];
  milestonesSlipped: string[];
  overdueTasks: number;
  progress: number;
  progressDelta: number | null;
  lines: string[];
}

/** Human bullet lines from the week's facts — pure, so the wording is unit-testable. */
export function buildDraftLines(d: Omit<CheckInDraft, "lines">): string[] {
  const lines: string[] = [];
  const n = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  if (d.tasksCompleted) lines.push(`${n(d.tasksCompleted, "task")} completed this week`);
  if (d.blockersOpened) lines.push(`${n(d.blockersOpened, "blocker")} opened`);
  if (d.blockersResolved) lines.push(`${n(d.blockersResolved, "blocker")} resolved`);
  for (const m of d.milestonesDone.slice(0, 3)) lines.push(`Milestone done: ${m}`);
  for (const m of d.milestonesSlipped.slice(0, 3)) lines.push(`Milestone slipped: ${m}`);
  if (d.overdueTasks) lines.push(`${n(d.overdueTasks, "task")} overdue right now`);
  if (d.progressDelta !== null && d.progressDelta !== 0) {
    lines.push(`Progress ${d.progressDelta > 0 ? "+" : ""}${d.progressDelta}% (now ${d.progress}%)`);
  }
  if (lines.length === 0) lines.push("A quiet week — no tracked movement.");
  return lines;
}

/** The override wins only while it is confirmed, present, and unexpired. */
export function effectiveRag(
  row: { status: string; computedRag: string; ragOverride: string | null; overrideExpiresAt: Date | null },
  now = new Date(),
): Rag {
  if (row.status === "Confirmed" && row.ragOverride && row.overrideExpiresAt && row.overrideExpiresAt > now) {
    return row.ragOverride as Rag;
  }
  return row.computedRag as Rag;
}

/** Milestone A — typed failures the routes map to 409. */
export class CheckInError extends Error {
  constructor(
    message: string,
    public code: "NOT_CONFIRMED" | "ALREADY_CONFIRMED",
  ) {
    super(message);
    this.name = "CheckInError";
  }
}

/** Compute this week's facts for a project (tx-level: callable from jobs and routes). */
export async function computeCheckInDraft(
  tx: Prisma.TransactionClient,
  projectId: string,
  now = new Date(),
): Promise<{ computedRag: Rag; draft: CheckInDraft }> {
  const { start } = weekWindow(now);
  const eventCount = (type: string) =>
    tx.domainEvent.count({
      where: { type, createdAt: { gte: start }, payload: { path: ["projectId"], equals: projectId } },
    });

  const [project, tasksCompleted, blockersOpened, blockersResolved, msDone, msSlipped, overdueTasks, prevSnapshot, openBlockers, gatesBlocked] =
    await Promise.all([
      tx.project.findUniqueOrThrow({
        where: { id: projectId },
        select: { status: true, orgStatuses: { select: { progress: true } } },
      }),
      // Count completions from ProjectTask state, not domain events: YouTrack-mirrored
      // tasks are synced (lastActivityAt = issue.updatedAt) but emit NO domain event, so
      // an event count reads 0 for tracker-driven projects. Reading task state counts
      // native AND mirrored completions this week alike.
      tx.projectTask.count({
        where: { projectId, approvalStatus: { not: "Draft" }, status: "Completed", lastActivityAt: { gte: start } },
      }),
      eventCount("blocker.opened"),
      eventCount("blocker.resolved"),
      tx.projectMilestone.findMany({
        where: { projectId, status: "Done", updatedAt: { gte: start } },
        select: { name: true },
      }),
      tx.projectMilestone.findMany({
        where: { projectId, status: { not: "Done" }, dueDate: { gte: start, lt: now } },
        select: { name: true },
      }),
      tx.projectTask.count({
        where: { projectId, approvalStatus: { not: "Draft" }, status: { not: "Completed" }, dueDate: { lt: now } },
      }),
      tx.projectSnapshot.findFirst({
        where: { projectId, day: { lt: start } },
        orderBy: { day: "desc" },
        select: { progress: true },
      }),
      // DM1.73 (Wave C, T4) — the live signals the computed RAG now derives from.
      tx.blocker.count({ where: { projectId, status: "Open" } }),
      tx.checkpointStatus.count({ where: { projectId, orgUnitId: null, moduleId: null, state: "Blocked" } }),
    ]);

  // DM1.73 (T3): % is checkpoint-derived when the project has a gate template — the
  // same rule as the pipeline table — so the check-in never disagrees with the dashboard.
  const checkpointProgress = await checkpointProgressByProject(tx, [projectId]);
  const progress = avgProgress({ id: projectId, orgStatuses: project.orgStatuses }, checkpointProgress);
  const facts = {
    tasksCompleted,
    blockersOpened,
    blockersResolved,
    milestonesDone: msDone.map((m) => m.name),
    milestonesSlipped: msSlipped.map((m) => m.name),
    overdueTasks,
    progress,
    progressDelta: prevSnapshot ? progress - prevSnapshot.progress : null,
  };
  // docs/18 §5.1.4 — member reports the PM already acknowledged roll into the check-in,
  // so the lead never re-types what their team told them. Acknowledged only: an unread
  // report is not yet the PM's word.
  const memberLines = await acknowledgedMemberLines(tx, projectId, isoWeekId(now));
  return {
    // DM1.73 (Wave C, T4): "COMPUTED" finally computes — gates, blockers, tasks and
    // slipped milestones feed the RAG; the typed status is one signal, not the verdict.
    computedRag: derivedRag({
      status: project.status,
      overdueTasks,
      openBlockers,
      milestonesSlipped: msSlipped.length,
      gatesBlocked,
    }),
    draft: { ...facts, lines: [...buildDraftLines(facts), ...memberLines] },
  };
}

export interface CheckInView {
  id: string | null; // null = ephemeral draft, not yet persisted
  isoWeek: string;
  status: "Draft" | "Confirmed";
  computedRag: Rag;
  effectiveRag: Rag;
  lines: string[];
  narrative: string | null;
  ragOverride: string | null;
  overrideReason: string | null;
  overrideExpiresAt: Date | null;
  confirmedByName: string | null;
  confirmedAt: Date | null;
  /** M-P3a — when the PM sent this confirmed check-in to the Head; null = not sent. */
  submittedToHeadAt: Date | null;
  // ── Milestone A: two tracks, one view (docs handoff §1.3) ──
  /** Build track = this check-in's effective RAG (gates + board + RAID). */
  buildRag: Rag;
  /** In-market track = worst of this week's market cells; null when the project ships nowhere. */
  marketRag: Rag | null;
  /** Worse of the two (or Build alone). */
  overallRag: Rag;
  markets: MarketTrackRag[];
}

type CheckInRow = Prisma.CheckInGetPayload<{ include: { confirmedBy: { select: { name: true } } } }>;
type BaseView = Omit<CheckInView, "buildRag" | "marketRag" | "overallRag" | "markets">;

/** The persisted row → the view model; the caller adds the dual-track fields. */
function rowToView(row: CheckInRow, lines: string[], now: Date): BaseView {
  return {
    id: row.id,
    isoWeek: row.isoWeek,
    status: row.status as "Draft" | "Confirmed",
    computedRag: row.computedRag as Rag,
    effectiveRag: effectiveRag(row, now),
    lines,
    narrative: row.narrative,
    ragOverride: row.ragOverride,
    overrideReason: row.overrideReason,
    overrideExpiresAt: row.overrideExpiresAt,
    confirmedByName: row.confirmedBy?.name ?? null,
    confirmedAt: row.confirmedAt,
    submittedToHeadAt: row.submittedToHeadAt,
  };
}

/** Milestone A — Build + In-market on one view. The market side reuses the rollout cell
 * rule (marketRagsForProject) so the workspace never disagrees with the heatmap. */
async function dualTrack(
  tx: Prisma.TransactionClient,
  projectId: string,
  isoWeek: string,
  buildRag: Rag,
): Promise<Pick<CheckInView, "buildRag" | "marketRag" | "overallRag" | "markets">> {
  const markets = await marketRagsForProject(tx, projectId, isoWeek);
  const marketRag = markets.length ? worstRag(markets.map((m) => m.rag)) : null;
  return { buildRag, marketRag, overallRag: marketRag ? worstRag([buildRag, marketRag]) : buildRag, markets };
}

/** This week's check-in — the persisted row when one exists, else a computed draft. */
export async function getCurrentCheckIn(ctx: TenantContext, projectId: string, now = new Date()): Promise<CheckInView> {
  return withTenant(ctx, async (tx) => {
    const isoWeek = isoWeekId(now);
    const row = await tx.checkIn.findUnique({
      where: { tenantId_projectId_isoWeek: { tenantId: ctx.tenantId, projectId, isoWeek } },
      include: { confirmedBy: { select: { name: true } } },
    });
    if (row) {
      const draft = row.draft as unknown as CheckInDraft;
      const base = rowToView(row, draft.lines ?? [], now);
      return { ...base, ...(await dualTrack(tx, projectId, isoWeek, base.effectiveRag)) };
    }
    const { computedRag, draft } = await computeCheckInDraft(tx, projectId, now);
    return {
      id: null,
      isoWeek,
      status: "Draft",
      computedRag,
      effectiveRag: computedRag,
      lines: draft.lines,
      narrative: null,
      ragOverride: null,
      overrideReason: null,
      overrideExpiresAt: null,
      confirmedByName: null,
      confirmedAt: null,
      submittedToHeadAt: null,
      ...(await dualTrack(tx, projectId, isoWeek, computedRag)),
    };
  });
}

export const ConfirmCheckInInput = z
  .object({
    narrative: checkInNarrative,
    ragOverride: z.enum(RAGS).optional(),
    overrideReason: z.string().trim().max(300, "The reason must be 300 characters or fewer.").optional(),
  })
  .refine((v) => !v.ragOverride || (v.overrideReason && v.overrideReason.length >= CHECKIN_REASON_MIN), {
    message: CHECKIN_REASON_REQUIRED,
    path: ["overrideReason"],
  });
export type ConfirmCheckInInputT = z.infer<typeof ConfirmCheckInInput>;

const OVERRIDE_TTL_MS = 7 * 24 * 3_600_000;

/** Confirm (tx-level): recompute the facts, upsert the Confirmed row, audit, event. The
 * stamp is reset here and re-set by submitToHeadTx — so a re-confirm is a re-send. */
async function confirmCheckInTx(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  projectId: string,
  input: ConfirmCheckInInputT,
  now: Date,
) {
  const isoWeek = isoWeekId(now);
  const { computedRag, draft } = await computeCheckInDraft(tx, projectId, now);
  const override = input.ragOverride && input.ragOverride !== computedRag ? input.ragOverride : null;
  const data = {
    status: "Confirmed",
    computedRag,
    draft: draft as unknown as Prisma.InputJsonValue,
    narrative: input.narrative,
    ragOverride: override,
    overrideReason: override ? (input.overrideReason ?? null) : null,
    overrideExpiresAt: override ? new Date(now.getTime() + OVERRIDE_TTL_MS) : null,
    confirmedById: ctx.userId,
    confirmedAt: now,
    // M-P3a: a re-confirmed (changed) report must be RE-sent to the Head.
    submittedToHeadAt: null,
  };
  const row = await tx.checkIn.upsert({
    where: { tenantId_projectId_isoWeek: { tenantId: ctx.tenantId, projectId, isoWeek } },
    create: { tenantId: ctx.tenantId, projectId, isoWeek, ...data },
    update: data,
    include: { confirmedBy: { select: { name: true } }, project: { select: { code: true } } },
  });
  await audit(tx, ctx, {
    action: "update",
    entityType: "check_in",
    entityId: row.id,
    after: { isoWeek, rag: effectiveRag(row, now), override: override ?? undefined, confirmed: true },
  });
  await emitDomainEvent(tx, ctx, {
    type: "checkin.confirmed",
    entityType: "check_in",
    entityId: row.id,
    payload: { projectId, isoWeek, rag: effectiveRag(row, now), overridden: !!override },
  });
  return { row, computedRag, draft };
}

/** Send (tx-level): stamp the row, audit, and tell every Head. */
async function submitToHeadTx(
  tx: Prisma.TransactionClient,
  ctx: TenantContext,
  row: { id: string; projectId: string; isoWeek: string; project: { code: string } },
  now: Date,
): Promise<Date> {
  await tx.checkIn.update({ where: { id: row.id }, data: { submittedToHeadAt: now } });
  await audit(tx, ctx, {
    action: "update",
    entityType: "check_in",
    entityId: row.id,
    after: { isoWeek: row.isoWeek, submittedToHead: true },
  });
  const heads = await tx.roleAssignment.findMany({
    where: { role: "HeadOfProjects" },
    select: { userId: true },
  });
  await emitDomainEvent(tx, ctx, {
    type: "checkin.submitted_to_head",
    entityType: "check_in",
    entityId: row.id,
    payload: { projectId: row.projectId, isoWeek: row.isoWeek },
    notify: [...new Set(heads.map((h) => h.userId))]
      .filter((id) => id !== ctx.userId)
      .map((userId) => ({
        userId,
        kind: "checkin.submitted_to_head",
        message: `${row.project.code} sent its week ${row.isoWeek.split("-W")[1]} report for your roll-up.`,
        link: "/reports",
      })),
  });
  return now;
}

/**
 * Milestone A — "Confirm & send to Head" is ONE act (docs handoff §1.2): confirm this
 * week's check-in AND submit it to the Head in a single transaction (caller must hold
 * canWriteProject). Facts are recomputed at confirm time so what the lead signs is what
 * the report shows. Re-confirming re-sends: the Heads get a fresh notification.
 */
export async function confirmCheckIn(
  ctx: TenantContext,
  projectId: string,
  input: ConfirmCheckInInputT,
  now = new Date(),
): Promise<CheckInView> {
  const view = await withTenant(ctx, async (tx) => {
    const { row, draft } = await confirmCheckInTx(tx, ctx, projectId, input, now);
    const submittedToHeadAt = await submitToHeadTx(tx, ctx, row, now);
    const base = rowToView(row, draft.lines, now);
    return { ...base, submittedToHeadAt, ...(await dualTrack(tx, projectId, row.isoWeek, base.effectiveRag)) };
  });
  // QA plan — the PM's side changed: compare QA's report for that month again.
  await refreshQaConflicts(ctx, projectId, monthOfIsoWeek(view.isoWeek));
  return view;
}

export const SaveCheckInDraftInput = z.object({
  narrative: z.string().trim().max(CHECKIN_NARRATIVE_MAX, "The line must be 500 characters or fewer.").optional(),
  /** null clears a previously saved override. */
  ragOverride: z.enum(RAGS).nullable().optional(),
  overrideReason: z.string().trim().max(300).nullable().optional(),
});
export type SaveCheckInDraftInputT = z.infer<typeof SaveCheckInDraftInput>;

/**
 * Milestone A — "Save draft": keep the PM's line and RAG choice on this week's row
 * WITHOUT confirming or sending. Nothing downstream reads a draft's override
 * (effectiveRag requires Confirmed) or narrative (reports filter Confirmed), and the
 * Friday draft job only refreshes computedRag/draft, so a saved line survives it.
 * Refused once the week is Confirmed — demoting it would silently pull the project out
 * of the Head's roll-up; edit and re-confirm instead.
 */
export async function saveCheckInDraft(
  ctx: TenantContext,
  projectId: string,
  input: SaveCheckInDraftInputT,
  now = new Date(),
): Promise<CheckInView> {
  return withTenant(ctx, async (tx) => {
    const isoWeek = isoWeekId(now);
    const where = { tenantId_projectId_isoWeek: { tenantId: ctx.tenantId, projectId, isoWeek } };
    const existing = await tx.checkIn.findUnique({ where, select: { status: true } });
    if (existing?.status === "Confirmed") {
      throw new CheckInError("This week is already confirmed — edit and re-confirm to change it.", "ALREADY_CONFIRMED");
    }
    const { computedRag, draft } = await computeCheckInDraft(tx, projectId, now);
    const ragOverride = input.ragOverride ?? null;
    const data = {
      computedRag,
      draft: draft as unknown as Prisma.InputJsonValue,
      narrative: input.narrative?.trim() || null,
      ragOverride,
      overrideReason: ragOverride ? input.overrideReason?.trim() || null : null,
      overrideExpiresAt: null,
    };
    const row = await tx.checkIn.upsert({
      where,
      create: { tenantId: ctx.tenantId, projectId, isoWeek, status: "Draft", ...data },
      update: data,
      include: { confirmedBy: { select: { name: true } } },
    });
    await audit(tx, ctx, {
      action: "update",
      entityType: "check_in",
      entityId: row.id,
      after: { isoWeek, draftSaved: true, override: ragOverride ?? undefined },
    });
    const base = rowToView(row, draft.lines, now);
    return { ...base, ...(await dualTrack(tx, projectId, isoWeek, base.effectiveRag)) };
  });
}

/** M-P3a (docs/34) — send this week's CONFIRMED check-in up the chain without editing
 * it. Since Milestone A confirmCheckIn already sends; this remains for rows confirmed
 * before that change (confirmed-but-unsent) and as an idempotent re-send. */
export async function submitCheckInToHead(ctx: TenantContext, projectId: string, now = new Date()) {
  return withTenant(ctx, async (tx) => {
    const isoWeek = isoWeekId(now);
    const row = await tx.checkIn.findUnique({
      where: { tenantId_projectId_isoWeek: { tenantId: ctx.tenantId, projectId, isoWeek } },
      include: { project: { select: { code: true, name: true } } },
    });
    if (!row || row.status !== "Confirmed") {
      throw new CheckInError("Confirm the check-in first — the Head reviews what you signed.", "NOT_CONFIRMED");
    }
    const submittedToHeadAt = await submitToHeadTx(tx, ctx, row, now);
    return { ...row, submittedToHeadAt };
  });
}

export interface PastReportRow {
  id: string;
  isoWeek: string;
  rag: Rag;
  narrative: string | null;
  confirmedAt: Date | null;
  submittedToHeadAt: Date | null;
}

/** The workspace Reports tab's history: this project's confirmed check-ins, newest first. */
export async function listProjectReports(ctx: TenantContext, projectId: string, take = 12): Promise<PastReportRow[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx.checkIn.findMany({
      where: { projectId, status: "Confirmed" },
      orderBy: { isoWeek: "desc" },
      take,
    });
    return rows.map((r) => ({
      id: r.id,
      isoWeek: r.isoWeek,
      rag: effectiveRag(r, new Date()),
      narrative: r.narrative,
      confirmedAt: r.confirmedAt,
      submittedToHeadAt: r.submittedToHeadAt,
    }));
  });
}

export interface ReportIndexRow {
  projectId: string;
  code: string;
  name: string;
  /** M-D2 — the reports index groups by portfolio, so the row carries its own. */
  portfolioName: string;
  pmName: string | null;
  latest: { isoWeek: string; status: "Confirmed" | "Draft"; rag: Rag; sentToHead: boolean } | null;
}

/** M-P3c (docs/34 §1) — the thin index's project-reports rows: the Head (and
 * SuperAdmin) see every active project, a PM sees the projects they lead. Each row
 * carries the LATEST check-in of any week so the index can deep-link into the
 * workspace Reports tab — authoring never happens on the index. */
export async function listReportIndex(ctx: TenantContext, now = new Date()): Promise<ReportIndexRow[]> {
  const seesAll = ctx.roles.some((r) => r === "HeadOfProjects" || r === "PlatformSuperAdmin");
  return withTenant(ctx, async (tx) => {
    const projects = await tx.project.findMany({
      where: {
        status: { notIn: ["Completed", "Cancelled"] },
        ...(seesAll ? {} : { leadUserId: ctx.userId }),
      },
      select: {
        id: true,
        code: true,
        name: true,
        lead: { select: { name: true } },
        portfolio: { select: { name: true } },
        checkIns: { orderBy: { isoWeek: "desc" }, take: 1 },
      },
      orderBy: { name: "asc" },
    });
    return projects.map((p) => {
      const ci = p.checkIns[0];
      return {
        projectId: p.id,
        code: p.code,
        name: p.name,
        portfolioName: p.portfolio?.name ?? "Unassigned",
        pmName: p.lead?.name ?? null,
        latest: ci
          ? {
              isoWeek: ci.isoWeek,
              status: ci.status === "Confirmed" ? ("Confirmed" as const) : ("Draft" as const),
              rag: effectiveRag(ci, now),
              sentToHead: Boolean(ci.submittedToHeadAt),
            }
          : null,
      };
    });
  });
}

/**
 * DM1.73 (Wave C, C4) — check-in freshness for list surfaces: one query over the
 * CURRENT iso week's check-ins, keyed by project. `rag` is the override-aware
 * effectiveRag (the same display RAG the pipeline table shows), `confirmed` says
 * whether the lead has signed it yet. Absent key = no check-in this week.
 */
export async function checkinSummaryByProject(
  ctx: TenantContext,
  now = new Date(),
): Promise<Map<string, { rag: Rag; confirmed: boolean; isoWeek: string }>> {
  const isoWeek = isoWeekId(now);
  return withTenant(ctx, async (tx) => {
    const rows = await tx.checkIn.findMany({
      where: { isoWeek },
      select: { projectId: true, status: true, computedRag: true, ragOverride: true, overrideExpiresAt: true },
    });
    return new Map(
      rows.map((r) => [
        r.projectId,
        { rag: effectiveRag(r, now), confirmed: r.status === "Confirmed", isoWeek },
      ]),
    );
  });
}

export interface CheckInProvenance {
  /** Members on the project this week (excluding the PM themselves). */
  teamSize: number;
  /** Member reports submitted for THIS project this week. */
  submitted: number;
  /** …of which the PM has acknowledged. */
  acknowledged: number;
  /** Names of members who owe an update — stated plainly, never silently ignored. */
  pendingNames: string[];
  /** Gate ticks feeding the computed status. */
  checkpointsDone: number;
  checkpointsTotal: number;
  /** Open RAID items that colour the RAG. */
  openBlockers: number;
  openRisks: number;
  /** Roll-up state for this week — the third rung of the rail. */
  rollupApproved: boolean;
}

/**
 * docs/25 §5 / the workflow wireframe's "Rolls up from" panel — what the computed
 * check-in is actually made of, so the PM narrates over visible provenance instead of
 * trusting a number. Unconfirmed contributors are NAMED: the chain never pretends a
 * silent week is a green one.
 */
export async function getCheckInProvenance(
  ctx: TenantContext,
  projectId: string,
  now = new Date(),
): Promise<CheckInProvenance> {
  const isoWeek = isoWeekId(now);
  return withTenant(ctx, async (tx) => {
    const [members, reports, gates, blockers, risks, rollup] = await Promise.all([
      tx.projectMember.findMany({
        // Retired people keep their membership rows (soft delete preserves references),
        // but they cannot owe a weekly update — counting them would inflate "still to
        // send" with "Deleted user" and make the honesty line dishonest.
        where: { projectId, role: { not: "Project Manager" }, user: { status: { not: "DELETED" } } },
        select: { userId: true, user: { select: { name: true } } },
      }),
      tx.memberReport.findMany({
        where: { isoWeek, status: { in: ["Submitted", "Acknowledged"] } },
        select: { userId: true, draft: true, acks: { select: { projectId: true } } },
      }),
      tx.checkpointStatus.findMany({ where: { projectId, orgUnitId: null, moduleId: null }, select: { state: true } }),
      tx.blocker.count({ where: { projectId, status: "Open" } }),
      tx.risk.count({ where: { projectId, status: { not: "Closed" } } }),
      tx.portfolioReport.findUnique({
        where: { tenantId_isoWeek: { tenantId: ctx.tenantId, isoWeek } },
        select: { status: true },
      }),
    ]);

    // A report counts for THIS project only when it carries a section for it.
    const forProject = reports.filter((r) => {
      const sections = (r.draft as unknown as { sections?: { projectId: string }[] }).sections ?? [];
      return sections.some((s) => s.projectId === projectId);
    });
    const submittedIds = new Set(forProject.map((r) => r.userId));
    const acknowledged = forProject.filter((r) => r.acks.some((a) => a.projectId === projectId)).length;

    return {
      teamSize: members.length,
      submitted: forProject.length,
      acknowledged,
      pendingNames: members.filter((m) => !submittedIds.has(m.userId)).map((m) => m.user?.name ?? "Unnamed"),
      checkpointsDone: gates.filter((g) => g.state === "Done").length,
      checkpointsTotal: gates.length,
      openBlockers: blockers,
      openRisks: risks,
      rollupApproved: rollup?.status === "Approved",
    };
  });
}
