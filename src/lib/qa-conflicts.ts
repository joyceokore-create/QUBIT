/**
 * QA plan B3 — where QA's monthly report and the PM's weekly reports disagree. Pure. Flags
 * only: nothing here changes either side, and each kind needs both sides to have said
 * something (a PM with no confirmed update that month can't be in conflict with QA).
 *
 *  - rag:             QA's overall status is worse than the PM's last confirmed status of the month.
 *  - schedule:        QA rates Schedule worse than the PM's status (when the overall didn't already differ).
 *  - environment:     QA says a test environment / stage isn't done (SIT, UAT, PROD) while the
 *                     project's matching gate is Done.
 *  - critical_issues: QA reports open Critical issues while the PM reports Green.
 */

export type Rag = "Green" | "Amber" | "Red";
export type ConflictKind = "rag" | "schedule" | "environment" | "critical_issues";

export interface QaSide {
  rag: Rag | null;
  schedule: Rag | null;
  environments: { name: string; value: string }[];
  criticalOpen: number | null;
  openText: string;
}
export interface PmSide {
  /** The PM's status as they confirmed it last that month (their override, else QUBIT's). */
  rag: Rag | null;
  isoWeek: string | null;
  /** The project's own gate track: name and state. */
  gates: { name: string; state: string }[];
  /** Open Critical issues and bugs in QUBIT's own log. */
  qubitCriticalOpen: number;
}
export interface Conflict {
  kind: ConflictKind;
  qaValue: string;
  pmValue: string;
  detail: string;
}

const RANK: Record<Rag, number> = { Green: 0, Amber: 1, Red: 2 };
const worse = (a: Rag, b: Rag) => RANK[a] > RANK[b];

/** SIT / UAT / PROD-like names → the gate key QUBIT uses (src/lib/cockpit-gates.ts). */
export function stageKeyOf(name: string): "sit" | "uat" | "golive" | null {
  const n = name.toLowerCase().replace(/[^a-z]/g, "");
  if (n.startsWith("sit")) return "sit";
  if (n.startsWith("uat")) return "uat";
  if (/^(prod|production|golive|live)/.test(n)) return "golive";
  return null;
}

const DONE = /\b(complete|completed|passed|pass|signed off|done|live|closed)\b/i;
const NOT_DONE = /\b(in progress|pending|not started|set up|retest|testing started|started|no cluster|blocked|fail(ed)?|on hold|ongoing|running|planned|tbc|not run)\b/i;

/** QA's word for an environment → done / not done / can't tell. */
export function stageDone(value: string): boolean | null {
  if (NOT_DONE.test(value)) return false;
  if (DONE.test(value)) return true;
  return null;
}

export function findConflicts(qa: QaSide, pm: PmSide): Conflict[] {
  const out: Conflict[] = [];
  const week = pm.isoWeek ? ` (week ${pm.isoWeek.split("-W")[1]})` : "";
  if (qa.rag && pm.rag && worse(qa.rag, pm.rag)) {
    out.push({ kind: "rag", qaValue: qa.rag, pmValue: pm.rag, detail: `QA rates the project ${qa.rag}; the PM's last update this month${week} said ${pm.rag}.` });
  } else if (qa.schedule && pm.rag && worse(qa.schedule, pm.rag)) {
    out.push({ kind: "schedule", qaValue: `Schedule ${qa.schedule}`, pmValue: pm.rag, detail: `QA rates the schedule ${qa.schedule}; the PM's last update this month${week} said ${pm.rag}.` });
  }
  const gateKey = (name: string) => stageKeyOf(name.replace(/\s*(entry|exit)\s*$/i, "")) ?? stageKeyOf(name);
  const stages = qa.environments.flatMap((e) => {
    const key = stageKeyOf(e.name);
    if (!key || stageDone(e.value) !== false) return [];
    const gate = pm.gates.find((g) => gateKey(g.name) === key && g.state === "Done");
    return gate ? [{ qa: `${e.name}: ${e.value}`, pm: `${gate.name}: Done` }] : [];
  });
  if (stages.length) {
    out.push({ kind: "environment", qaValue: stages.map((s) => s.qa).join(" · "), pmValue: stages.map((s) => s.pm).join(" · "), detail: "QA says testing isn't finished where the project's gate is marked Done." });
  }
  if ((qa.criticalOpen ?? 0) > 0 && pm.rag === "Green") {
    out.push({
      kind: "critical_issues",
      qaValue: `${qa.criticalOpen} Critical open`,
      pmValue: "Green",
      detail: `QA reports ${qa.openText || `${qa.criticalOpen} Critical`} open while the PM reports Green${pm.qubitCriticalOpen === 0 ? "; QUBIT's issue log shows no Critical open — log them" : ""}.`,
    });
  }
  return out;
}
