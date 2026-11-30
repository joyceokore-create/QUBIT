/**
 * QA plan C — the KPI catalogue. Every KPI is computed monthly from what people already
 * submit (check-ins, QA reports, roll-ups, decisions, daily snapshots); nobody types KPIs in.
 * KPIs are for Heads and Executives only (kpi:read). Bands are the catalogue's defaults until a
 * Head sets the tenant's own (kpi_target). Pure.
 */

export type KpiArea = "pm" | "delivery" | "quality" | "governance";
export type KpiScope = "person" | "project" | "portfolio" | "tenant";
export type KpiUnit = "pct" | "count" | "days" | "rag";
export type KpiBand = "Green" | "Amber" | "Red";

export interface KpiDef {
  code: string;
  area: KpiArea;
  label: string;
  /** What it measures, in one line, for the scorecard's header tooltip. */
  help: string;
  scopes: KpiScope[];
  unit: KpiUnit;
  /** Which way is good. */
  better: "higher" | "lower";
  /** Default band thresholds, read in `better`'s direction. */
  green: number;
  amber: number;
}

export const KPI_AREAS: { key: KpiArea; label: string }[] = [
  { key: "pm", label: "PM Reporting" },
  { key: "delivery", label: "Delivery" },
  { key: "quality", label: "Quality" },
  { key: "governance", label: "Governance" },
];

export const KPIS: KpiDef[] = [
  // PM reporting — per PM, over the projects they run.
  { code: "pm_on_time_pct", area: "pm", label: "On time", help: "Weekly updates confirmed and sent to the Head within their week.", scopes: ["person"], unit: "pct", better: "higher", green: 90, amber: 70 },
  { code: "pm_optimism_pct", area: "pm", label: "Rated above QUBIT", help: "Confirmed updates the PM rated better than QUBIT's own calculation.", scopes: ["person"], unit: "pct", better: "lower", green: 10, amber: 25 },
  { code: "pm_qa_differences", area: "pm", label: "QA differences", help: "Differences between QA's monthly report and the PM's, opened this month.", scopes: ["person"], unit: "count", better: "lower", green: 0, amber: 2 },
  { code: "pm_qa_answer_days", area: "pm", label: "Days to answer QA", help: "Average business days the PM took to explain or agree with a QA difference.", scopes: ["person"], unit: "days", better: "lower", green: 3, amber: 7 },
  { code: "pm_late_surprises", area: "pm", label: "Late surprises", help: "A project going from Green straight to Red between two confirmed weekly updates.", scopes: ["person"], unit: "count", better: "lower", green: 0, amber: 1 },
  // Delivery — per project, rolled up per portfolio and for the tenant.
  { code: "delivery_on_track_pct", area: "delivery", label: "Days on track", help: "Days in the month the project was Green (QUBIT's daily snapshot).", scopes: ["project", "portfolio", "tenant"], unit: "pct", better: "higher", green: 80, amber: 60 },
  { code: "milestone_hit_pct", area: "delivery", label: "Milestones hit", help: "Milestones due this month that are Done.", scopes: ["project", "portfolio", "tenant"], unit: "pct", better: "higher", green: 90, amber: 70 },
  { code: "overdue_tasks_avg", area: "delivery", label: "Overdue tasks", help: "Average number of overdue tasks per day.", scopes: ["project", "portfolio", "tenant"], unit: "count", better: "lower", green: 2, amber: 5 },
  { code: "days_in_stage", area: "delivery", label: "Days in stage", help: "Days the project has been in its current stage at the end of the month.", scopes: ["project"], unit: "days", better: "lower", green: 90, amber: 180 },
  // Quality — from QA's monthly report.
  { code: "qa_status", area: "quality", label: "QA status", help: "QA's overall status for the project this month.", scopes: ["project"], unit: "rag", better: "lower", green: 0, amber: 1 },
  { code: "qa_coverage_pct", area: "quality", label: "Coverage", help: "QA's checks passed or tests covered this month.", scopes: ["project", "tenant"], unit: "pct", better: "higher", green: 80, amber: 60 },
  { code: "qa_critical_open", area: "quality", label: "Critical open", help: "Open Critical issues in QA's report.", scopes: ["project", "tenant"], unit: "count", better: "lower", green: 0, amber: 2 },
  { code: "qa_blocked", area: "quality", label: "Blocked", help: "Items QA reports as blocked.", scopes: ["project", "tenant"], unit: "count", better: "lower", green: 0, amber: 2 },
  { code: "qa_agreement_pct", area: "quality", label: "QA–PM agreement", help: "Projects in QA's report with no difference from the PM's this month.", scopes: ["portfolio", "tenant"], unit: "pct", better: "higher", green: 90, amber: 70 },
  // Governance — the Head's own cadence.
  { code: "rollup_on_time_pct", area: "governance", label: "Roll-ups on time", help: "Weeks this month whose roll-up the Head approved within the week.", scopes: ["tenant"], unit: "pct", better: "higher", green: 90, amber: 70 },
  { code: "decisions_overdue", area: "governance", label: "Decisions overdue", help: "Decision requests still waiting past their due date.", scopes: ["tenant"], unit: "count", better: "lower", green: 0, amber: 2 },
];

export const KPI_BY_CODE = new Map(KPIS.map((k) => [k.code, k]));

/** The band a value falls in, given the KPI and the tenant's thresholds (else the defaults). */
export function bandOf(def: Pick<KpiDef, "better" | "green" | "amber">, value: number | null, target?: { green: number; amber: number } | null): KpiBand | null {
  if (value === null || !Number.isFinite(value)) return null;
  const g = target?.green ?? def.green;
  const a = target?.amber ?? def.amber;
  if (def.better === "higher") return value >= g ? "Green" : value >= a ? "Amber" : "Red";
  return value <= g ? "Green" : value <= a ? "Amber" : "Red";
}

const RAG_WORD = ["Green", "Amber", "Red"];

/** "92%", "3", "4.5 days", "Amber" — the value as the scorecard shows it. */
export function formatKpi(def: Pick<KpiDef, "unit">, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (def.unit === "pct") return `${Math.round(value)}%`;
  if (def.unit === "rag") return RAG_WORD[Math.round(value)] ?? "—";
  if (def.unit === "days") return `${Math.round(value * 10) / 10} ${value === 1 ? "day" : "days"}`;
  return String(Math.round(value * 10) / 10);
}

/** Valid thresholds for a KPI: numbers, and green at least as good as amber in its direction. */
export function validTarget(def: Pick<KpiDef, "better" | "unit">, green: number, amber: number): string | null {
  if (!Number.isFinite(green) || !Number.isFinite(amber) || green < 0 || amber < 0) return "Enter two numbers, zero or more.";
  if (def.unit === "pct" && (green > 100 || amber > 100)) return "A percentage is at most 100.";
  if (def.better === "higher" ? green < amber : green > amber) return def.better === "higher" ? "Green must be at least Amber." : "Green must be at most Amber.";
  return null;
}
