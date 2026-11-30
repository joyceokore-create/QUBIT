import "server-only";
import { z } from "zod";
import type { TenantContext } from "@/lib/tenant";
import type { LumiConnection } from "@/server/connectors/lumi";
import { normaliseStatus, type ReportFormat } from "@/server/status-report/parse";
import { LumiExtractError, runLumiExtraction } from "@/server/status-report/lumi-extract";
import { severitiesOf, type QaParsedProject, type QaParsedReport } from "@/server/qa-report/parse";

/**
 * QA plan B2 — the monthly QA report read by Lumi AI, for a layout the rules don't know (a Word
 * file, another template, a scan). Lumi answers the same shape the rules produce; QUBIT checks
 * every project with zod and QA reviews each one before anything is confirmed.
 */

export const QA_EXTRACT_PURPOSE = "qa:extract";
const MAX_PROJECTS = 100;

const str = { type: "string" } as const;
const strs = { type: "array", items: str } as const;
const nullableNum = { type: ["number", "null"] } as const;

/** Object at the root, well under Lumi's 64 KB, no $ref. */
export const QA_EXTRACT_SCHEMA = {
  type: "object",
  required: ["projects"],
  properties: {
    prepared_by: { type: ["string", "null"] },
    as_at: { type: ["string", "null"] },
    projects: {
      type: "array",
      items: {
        type: "object",
        required: ["project", "overall"],
        properties: {
          project: str,
          description: str,
          overall: str,
          dimensions: { type: "object", properties: { scope: str, schedule: str, quality: str, stakeholders: str } },
          environments: { type: "array", items: { type: "object", properties: { name: str, value: str } } },
          issues: { type: "object", properties: { total: nullableNum, raised_text: str, open: nullableNum, open_text: str } },
          coverage: { type: "object", properties: { label: str, pct: nullableNum, detail: str } },
          blocked: { type: "object", properties: { count: nullableNum, detail: str } },
          areas: { type: "array", items: { type: "object", properties: { area: str, last_month: { type: ["string", "null"] }, this_month: str } } },
          areas_note: str,
          focus_next: str,
          achievements: strs,
          risks: strs,
          plan: strs,
        },
      },
    },
  },
} as const;

export const QA_EXTRACT_MESSAGE =
  "Read the attached monthly QA report. If it is a scan or an image without a text layer, use your OCR tool to read it first; do not ask, just run it. " +
  "For every project it reports on, give: project (the name as written), description, overall (the overall status as written, e.g. Green, Amber, Red or TBC), " +
  "dimensions (scope, schedule, quality, stakeholders ratings as written), environments (each environment or stage with its status, e.g. SIT: Complete), " +
  "issues (total, raised_text, open, open_text with severities as written), coverage (label, pct as a number, detail), blocked (count, detail), " +
  "areas (each coverage area with last_month and this_month as written), areas_note, focus_next, achievements, risks and plan (one item per bullet). " +
  "Also prepared_by and as_at from the cover. Use only what the document states; leave out what it doesn't say. Do not create or edit files.";

const text = (max: number) =>
  z
    .union([z.string(), z.null()])
    .optional()
    .transform((v) => (v ?? "").replace(/\s+/g, " ").trim().slice(0, max));
const count = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v) => {
    const n = typeof v === "string" ? Number(v.replace(/[^\d.]/g, "")) : v;
    return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
  });
const list = z
  .array(z.union([z.string(), z.null()]))
  .optional()
  .transform((v) => (v ?? []).filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.replace(/\s+/g, " ").trim().slice(0, 300)).slice(0, 20));

const LumiQaProject = z.object({
  project: z.string().transform((v) => v.replace(/\s+/g, " ").trim().slice(0, 200)),
  description: text(300),
  overall: text(40),
  dimensions: z.object({ scope: text(40), schedule: text(40), quality: text(40), stakeholders: text(40) }).partial().optional(),
  environments: z.array(z.object({ name: text(60), value: text(120) })).max(12).optional(),
  issues: z.object({ total: count, raised_text: text(200), open: count, open_text: text(200) }).partial().optional(),
  coverage: z.object({ label: text(60), pct: count, detail: text(200) }).partial().optional(),
  blocked: z.object({ count, detail: text(200) }).partial().optional(),
  areas: z.array(z.object({ area: text(120), last_month: z.union([z.string(), z.null()]).optional(), this_month: text(60) })).max(20).optional(),
  areas_note: text(300),
  focus_next: text(500),
  achievements: list,
  risks: list,
  plan: list,
});

/** Validate Lumi's answer into the rules' shape. A project without a name is left out, with a reason. */
export function qaProjectsFromLumi(value: unknown): QaParsedReport {
  const v = value as { projects?: unknown; prepared_by?: unknown; as_at?: unknown } | null;
  if (!Array.isArray(v?.projects)) throw new LumiExtractError("Lumi's answer had no list of projects.");
  const warnings: string[] = [];
  const projects: QaParsedProject[] = [];
  v.projects.slice(0, MAX_PROJECTS).forEach((item, i) => {
    const parsed = LumiQaProject.safeParse(item);
    if (!parsed.success || !parsed.data.project) {
      warnings.push(`Lumi's project ${i + 1} was left out: it named no project.`);
      return;
    }
    const p = parsed.data;
    const rag = normaliseStatus(p.overall);
    const dims = p.dimensions ?? {};
    const openText = p.issues?.open_text ?? "";
    projects.push({
      page: i + 1,
      project: p.project,
      description: p.description,
      environments: (p.environments ?? []).filter((e) => e.name),
      overallRaw: p.overall,
      rag,
      dimensions: (["scope", "schedule", "quality", "stakeholders"] as const)
        .filter((k) => dims[k])
        .map((k) => ({ name: k.charAt(0).toUpperCase() + k.slice(1), raw: dims[k]!, rag: normaliseStatus(dims[k]!) })),
      issues: { total: p.issues?.total ?? null, raisedText: p.issues?.raised_text ?? "", open: p.issues?.open ?? null, openText, severities: severitiesOf(openText) },
      coverage: { label: p.coverage?.label ?? "", pct: p.coverage?.pct ?? null, detail: p.coverage?.detail ?? "" },
      blocked: { count: p.blocked?.count ?? null, detail: p.blocked?.detail ?? "" },
      areas: (p.areas ?? []).filter((a) => a.area).map((a) => ({ area: a.area, lastMonth: typeof a.last_month === "string" && a.last_month.trim() ? a.last_month.trim().slice(0, 60) : null, thisMonth: a.this_month })),
      areasNote: p.areas_note,
      focusNext: p.focus_next,
      achievements: p.achievements,
      risks: p.risks,
      plan: p.plan,
      warnings: rag ? [] : [`Overall status "${p.overall || "blank"}" isn't Green, Amber or Red yet.`],
    });
  });
  const clean = (x: unknown) => (typeof x === "string" && x.trim() ? x.replace(/\s+/g, " ").trim().slice(0, 120) : null);
  return { preparedBy: clean(v.prepared_by), asAt: clean(v.as_at), projects, warnings };
}

export async function readQaWithLumi(ctx: TenantContext, input: { buf: Buffer; fileName: string; format: ReportFormat }, conn?: LumiConnection | null): Promise<QaParsedReport & { runId: string }> {
  const { value, runId } = await runLumiExtraction(ctx, { ...input, message: QA_EXTRACT_MESSAGE, schema: QA_EXTRACT_SCHEMA, purpose: QA_EXTRACT_PURPOSE }, conn);
  return { ...qaProjectsFromLumi(value), runId };
}
