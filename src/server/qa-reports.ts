import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { audit } from "@/lib/audit";
import { can } from "@/lib/rbac";
import { withTenant, type TenantContext } from "@/lib/tenant";
import { isoWeeksOfMonth, isValidMonth, monthId } from "@/lib/iso-month";
import { emitDomainEvent } from "@/server/events";
import { getTenantTimeZone } from "@/server/preferences";
import { matchProjectAndMarket, type MatchableProject, type RowMatch } from "@/server/status-report/match";
import { LumiExtractError, lumiReaderAvailable } from "@/server/status-report/lumi-extract";
import { readQaReport, type QaParsedProject } from "@/server/qa-report/parse";
import { readQaWithLumi } from "@/server/qa-report/lumi";
import { reconcileQaConflicts } from "@/server/qa-conflicts";

/**
 * QA plan B2 — the monthly QA report: the Head of QA uploads it, QUBIT reads it (the rules know
 * the QA team's one-page-per-project PDF; Lumi reads anything else), matches each page to a
 * project, QA reviews and confirms. Confirming writes QA's view of each project for the month
 * (qa_project_report) and works out where it differs from what the PMs reported (qa_conflict,
 * src/server/qa-conflicts.ts) — it never changes a project, a gate or a PM's check-in.
 * qa_report:write.
 */

export class QaReportError extends Error {
  constructor(
    message: string,
    public code: "FORBIDDEN" | "BAD_MONTH" | "NOT_FOUND" | "VALIDATION",
  ) {
    super(message);
    this.name = "QaReportError";
  }
}

function assertWriter(ctx: TenantContext) {
  if (!can(ctx, "qa_report:write")) throw new QaReportError("Only the Head of QA uploads the monthly QA report.", "FORBIDDEN");
}

async function resolveMonth(ctx: TenantContext, month: string | null | undefined, now: Date): Promise<string> {
  const current = monthId(now, await getTenantTimeZone(ctx));
  const m = month || current;
  if (!isValidMonth(m) || m > current) throw new QaReportError("Pick this month or an earlier one.", "BAD_MONTH");
  return m;
}

/** Every live project in the tenant: QA reports on the whole estate, not one PM's projects. */
async function estate(ctx: TenantContext): Promise<MatchableProject[]> {
  return withTenant(ctx, (tx) => tx.project.findMany({ where: { status: { notIn: ["Cancelled"] } }, select: { id: true, code: true, name: true }, orderBy: { name: "asc" } }));
}

const fold = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * QA names a project by its short name ("Swipe" for "Swipe Agent Banking"). When nothing
 * matched, a project whose name starts with the QA name as whole words — and only one — is
 * offered as a suggestion for QA to confirm; never placed on its own.
 */
export function shortNameMatch(name: string, projects: MatchableProject[], match: RowMatch): RowMatch {
  if (match.projectId) return match;
  const short = fold(name);
  if (!short) return match;
  const hits = projects.filter((p) => fold(p.name).startsWith(`${short} `));
  return hits.length === 1 ? { projectId: hits[0]!.id, confidence: "suggested" } : match;
}

export interface QaPreviewProject extends QaParsedProject {
  match: RowMatch;
}
export interface QaPreview {
  qaReportId: string;
  month: string;
  fileName: string;
  preparedBy: string | null;
  asAt: string | null;
  extractor: "rules" | "lumi";
  projects: QaPreviewProject[];
  options: { id: string; code: string; name: string }[];
  warnings: string[];
}

/** Read and match the file; keep it once (the same file for the same month replaces its preview). */
export async function previewQaReport(ctx: TenantContext, buf: Buffer, fileName: string, opts: { month?: string | null; reader?: "auto" | "lumi" } = {}, now = new Date()): Promise<QaPreview> {
  assertWriter(ctx);
  const month = await resolveMonth(ctx, opts.month, now);
  let report = await readQaReport(buf, fileName);
  let extractor: "rules" | "lumi" = "rules";
  let runId: string | null = null;
  const warnings = [...report.warnings];
  if (opts.reader === "lumi" || report.projects.length === 0) {
    if (await lumiReaderAvailable(ctx)) {
      try {
        const lumi = await readQaWithLumi(ctx, { buf, fileName, format: report.format });
        if (lumi.projects.length) {
          report = { ...lumi, format: report.format };
          extractor = "lumi";
          runId = lumi.runId;
          warnings.splice(0, warnings.length, "Read by Lumi AI — check each project before you confirm.", ...lumi.warnings);
        } else warnings.push("Lumi found no projects in the file either.");
      } catch (e) {
        if (!(e instanceof LumiExtractError)) throw e;
        warnings.push(`Lumi: ${e.message}`);
      }
    } else if (opts.reader === "lumi") warnings.push("Lumi isn't connected, so QUBIT read the file with its rules.");
  }
  const projects = await estate(ctx);
  const matched = report.projects.map((p) => ({ ...p, match: shortNameMatch(p.project, projects, matchProjectAndMarket(p.project, projects)) }));
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const qaReportId = await withTenant(ctx, async (tx) => {
    const previous = await tx.qaReport.findFirst({ where: { uploadedById: ctx.userId, sha256, month, status: "previewed" }, select: { id: true } });
    const data = { fileName: fileName.slice(0, 200), preparedBy: report.preparedBy, asAt: report.asAt, extractor, extractorRunId: runId };
    const row = previous
      ? await tx.qaReport.update({ where: { id: previous.id }, data, select: { id: true } })
      : await tx.qaReport.create({ data: { tenantId: ctx.tenantId, uploadedById: ctx.userId, month, format: report.format, sizeBytes: buf.length, sha256, fileData: buf.toString("base64"), ...data }, select: { id: true } });
    await audit(tx, ctx, { action: previous ? "update" : "create", entityType: "qa_report", entityId: row.id, after: { month, fileName: data.fileName, projects: matched.length, extractor } });
    return row.id;
  });
  return { qaReportId, month, fileName, preparedBy: report.preparedBy, asAt: report.asAt, extractor, projects: matched, options: projects.map(({ id, code, name }) => ({ id, code, name })), warnings };
}

// ── confirm ───────────────────────────────────────────────────────────────────────────
const t = (max: number) => z.string().trim().max(max).default("");
const n = z.number().finite().min(0).nullable().default(null);
const bullets = z.array(z.string().trim().min(1).max(300)).max(20).default([]);
const RAG = z.enum(["Green", "Amber", "Red"]);

export const QaProjectInput = z.object({
  projectId: z.string().uuid(),
  description: t(300),
  rag: RAG.nullable(),
  overallRaw: t(40),
  dimensions: z.array(z.object({ name: z.enum(["Scope", "Schedule", "Quality", "Stakeholders"]), raw: t(40), rag: RAG.nullable() })).max(4).default([]),
  environments: z.array(z.object({ name: z.string().trim().min(1).max(60), value: t(120) })).max(12).default([]),
  issues: z.object({ total: n, raisedText: t(200), open: n, openText: t(200), severities: z.record(z.enum(["critical", "major", "minor", "high", "medium", "low"]), z.number().int().min(0)).default({}) }),
  coverage: z.object({ label: t(60), pct: n, detail: t(200) }),
  blocked: z.object({ count: n, detail: t(200) }),
  areas: z.array(z.object({ area: z.string().trim().min(1).max(120), lastMonth: z.string().trim().max(60).nullable(), thisMonth: t(60) })).max(20).default([]),
  areasNote: t(300),
  focusNext: t(500),
  achievements: bullets,
  risks: bullets,
  plan: bullets,
});
export type QaProjectInputT = z.input<typeof QaProjectInput>;

export const QaConfirmInput = z.object({ qaReportId: z.string().uuid(), projects: z.array(QaProjectInput).min(1).max(100) });

export interface QaConfirmResult {
  month: string;
  saved: { projectId: string; code: string; replaced: boolean }[];
  /** Differences with the PMs' reports this confirm opened, and ones that no longer hold. */
  conflicts: { opened: number; closed: number };
}

/**
 * Write QA's view of each placed project for the report's month. Replaces an earlier confirmed
 * view of the same project and month (audited with what it said before). The upload must be
 * the confirming person's own.
 */
export async function confirmQaReport(ctx: TenantContext, raw: z.input<typeof QaConfirmInput>, now = new Date()): Promise<QaConfirmResult> {
  assertWriter(ctx);
  const input = QaConfirmInput.parse(raw);
  if (new Set(input.projects.map((p) => p.projectId)).size !== input.projects.length) throw new QaReportError("A project is placed twice — keep one.", "VALIDATION");
  return withTenant(ctx, async (tx) => {
    const report = await tx.qaReport.findFirst({ where: { id: input.qaReportId, uploadedById: ctx.userId }, select: { id: true, month: true, fileName: true } });
    if (!report) throw new QaReportError("That upload wasn't found — upload the file again.", "NOT_FOUND");
    const known = await tx.project.findMany({ where: { id: { in: input.projects.map((p) => p.projectId) } }, select: { id: true, code: true } });
    const codeOf = new Map(known.map((p) => [p.id, p.code]));
    const saved: QaConfirmResult["saved"] = [];
    const conflicts = { opened: 0, closed: 0 };
    for (const p of input.projects) {
      const code = codeOf.get(p.projectId);
      if (!code) throw new QaReportError("A placed project no longer exists.", "VALIDATION");
      const { projectId, rag, overallRaw, ...rest } = p;
      const data = { qaReportId: report.id, qaRag: rag, qaRagRaw: overallRaw, ...rest } as unknown as Prisma.QaProjectReportUncheckedUpdateInput;
      const before = await tx.qaProjectReport.findUnique({ where: { tenantId_projectId_month: { tenantId: ctx.tenantId, projectId, month: report.month } }, select: { id: true, qaRag: true, qaReportId: true } });
      const row = await tx.qaProjectReport.upsert({
        where: { tenantId_projectId_month: { tenantId: ctx.tenantId, projectId, month: report.month } },
        create: { ...(data as object), tenantId: ctx.tenantId, projectId, month: report.month } as Prisma.QaProjectReportUncheckedCreateInput,
        update: data,
        select: { id: true },
      });
      await audit(tx, ctx, { action: before ? "update" : "create", entityType: "qa_project_report", entityId: row.id, before: before ? { qaRag: before.qaRag, qaReportId: before.qaReportId } : undefined, after: { projectId, month: report.month, qaRag: rag } });
      saved.push({ projectId, code, replaced: Boolean(before) });
      const c = await reconcileQaConflicts(tx, ctx, row.id);
      conflicts.opened += c.opened;
      conflicts.closed += c.closed;
    }
    await tx.qaReport.update({ where: { id: report.id }, data: { status: "confirmed", confirmedAt: now, confirmedById: ctx.userId } });
    await emitDomainEvent(tx, ctx, { type: "qa_report.confirmed", entityType: "qa_report", entityId: report.id, payload: { month: report.month, projects: saved.length, conflicts: conflicts.opened } });
    return { month: report.month, saved, conflicts };
  });
}

// ── read ──────────────────────────────────────────────────────────────────────────────
export interface QaMonthRow {
  projectId: string;
  code: string;
  name: string;
  qaRag: string | null;
  qaRagRaw: string;
  description: string;
  dimensions: { name: string; raw: string; rag: string | null }[];
  environments: { name: string; value: string }[];
  issues: { total: number | null; open: number | null; openText: string; severities: Record<string, number> };
  coverage: { label: string; pct: number | null; detail: string };
  blocked: { count: number | null; detail: string };
  focusNext: string;
  risks: string[];
  /** The PM's last confirmed status that month (their override, else QUBIT's), if any. */
  pmRag: string | null;
  /** QA/PM differences for the month not yet closed. */
  openConflicts: number;
}
export interface QaMonthView {
  month: string;
  canUpload: boolean;
  report: { fileName: string; preparedBy: string | null; asAt: string | null; confirmedAt: Date | null; extractor: string } | null;
  rows: QaMonthRow[];
}

/** QA's confirmed views for a month, across the estate (reports:read). */
export async function getQaMonth(ctx: TenantContext, month: string | null | undefined, now = new Date()): Promise<QaMonthView> {
  if (!can(ctx, "reports:read")) throw new QaReportError("The QA report is for report readers.", "FORBIDDEN");
  const m = await resolveMonth(ctx, month, now);
  return withTenant(ctx, async (tx) => {
    const rows = await tx.qaProjectReport.findMany({ where: { month: m }, include: { project: { select: { code: true, name: true } } }, orderBy: { project: { name: "asc" } } });
    const [checkIns, conflicts] = await Promise.all([
      tx.checkIn.findMany({ where: { projectId: { in: rows.map((r) => r.projectId) }, isoWeek: { in: isoWeeksOfMonth(m) }, status: "Confirmed" }, orderBy: { isoWeek: "asc" }, select: { projectId: true, computedRag: true, ragOverride: true } }),
      tx.qaConflict.groupBy({ by: ["projectId"], where: { month: m, state: { not: "closed" } }, _count: { _all: true } }),
    ]);
    const pmRag = new Map(checkIns.map((c) => [c.projectId, c.ragOverride ?? c.computedRag])); // asc → the last week wins
    const open = new Map(conflicts.map((c) => [c.projectId, c._count._all]));
    const latest = await tx.qaReport.findFirst({ where: { month: m, status: "confirmed" }, orderBy: [{ confirmedAt: "desc" }, { createdAt: "desc" }], select: { fileName: true, preparedBy: true, asAt: true, confirmedAt: true, extractor: true } });
    return {
      month: m,
      canUpload: can(ctx, "qa_report:write"),
      report: latest,
      rows: rows.map((r) => ({
        projectId: r.projectId,
        code: r.project.code,
        name: r.project.name,
        qaRag: r.qaRag,
        qaRagRaw: r.qaRagRaw,
        description: r.description,
        dimensions: r.dimensions as QaMonthRow["dimensions"],
        environments: r.environments as QaMonthRow["environments"],
        issues: r.issues as QaMonthRow["issues"],
        coverage: r.coverage as QaMonthRow["coverage"],
        blocked: r.blocked as QaMonthRow["blocked"],
        focusNext: r.focusNext,
        risks: r.risks as string[],
        pmRag: pmRag.get(r.projectId) ?? null,
        openConflicts: open.get(r.projectId) ?? 0,
      })),
    };
  });
}
