/**
 * The visible words for health and lifecycle (UX plan D8a). Pure and client-safe.
 * Health: On track / At risk / Off track replace Green / Amber / Red as the label —
 * colour is never the only signal (U4). Stages keep their names; their colours are
 * the --stage-* tokens, and amber/red/green stay reserved for health.
 */
export type HealthKey = "ok" | "warn" | "bad";

const HEALTH_FROM: Record<string, HealthKey> = {
  Green: "ok", G: "ok", OnTrack: "ok", "On track": "ok",
  Amber: "warn", A: "warn", AtRisk: "warn", "At risk": "warn",
  Red: "bad", R: "bad", Overdue: "bad", OffTrack: "bad", "Off track": "bad",
};

export const HEALTH_WORD: Record<HealthKey, string> = { ok: "On track", warn: "At risk", bad: "Off track" };

/** Any RAG-ish value (Green, "G", OnTrack, …) → its health key, or null when unknown/not rated. */
export function healthKey(value: string | null | undefined): HealthKey | null {
  return (value && HEALTH_FROM[value]) || null;
}

/** "Green" → "On track". Unknown or not rated → "Not rated". */
export function healthWord(value: string | null | undefined): string {
  const k = healthKey(value);
  return k ? HEALTH_WORD[k] : "Not rated";
}

export type StatusTone = "ok" | "warn" | "bad" | "info" | "muted";
const HEALTH_STATUS_TONE: Record<HealthKey, StatusTone> = { ok: "ok", warn: "warn", bad: "bad" };

/** A status word as a pill: its label and colour (docs/08 status mapping — On track green,
 * At risk amber, Off track / Overdue red, Planning blue; finished green, in progress blue,
 * blocked amber, not started / cancelled grey). Null when the value isn't a status word.
 * Shared by the report PDFs (solid pills) and the in-app report preview (soft chips). */
export function statusBadge(value: string): { word: string; tone: StatusTone } | null {
  const k = healthKey(value);
  if (k) return { word: HEALTH_WORD[k], tone: HEALTH_STATUS_TONE[k] };
  switch (value) {
    case "Completed":
    case "Done":
      return { word: value, tone: "ok" };
    case "Planning":
      return { word: "Planning", tone: "info" };
    case "InProgress":
    case "In progress":
      return { word: "In progress", tone: "info" };
    case "Blocked":
      return { word: "Blocked", tone: "warn" };
    case "NotStarted":
    case "Not started":
      return { word: "Not started", tone: "muted" };
    case "Cancelled":
      return { word: "Cancelled", tone: "muted" };
    default:
      return null;
  }
}

export const STAGES = ["Intake", "Exploring", "Evaluating", "Approved", "Live"] as const;
export type Stage = (typeof STAGES)[number];

/** Stage → its colour token (D8a). Unknown stages read as Intake grey. */
export function stageToken(stage: string): string {
  switch (stage) {
    case "Exploring":
      return "--stage-exploring";
    case "Evaluating":
      return "--stage-evaluating";
    case "Approved":
      return "--stage-approved";
    case "Live":
      return "--stage-live";
    default:
      return "--stage-intake";
  }
}
