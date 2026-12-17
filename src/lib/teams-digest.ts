/**
 * WFH delivery cadence (Dec 2026) — the 12:00 flag digest QUBIT posts to the PMO's Teams
 * channel: what the nudger would chase right now, grouped by kind, with the projects it is
 * on. Project names only, never people (the channel is wider than the people chased).
 * Pure: the job gathers the flags, this shapes the card.
 */

export interface DigestFlag {
  signal: string;
  project: string | null;
  /** 0 owner · 1 PM · 2 Head — what level the chase has reached. */
  level: number;
}

const GROUPS: { key: string; label: string; signals: string[] }[] = [
  { key: "checkins", label: "Check-ins not sent", signals: ["checkin_unsent", "checkin_unconfirmed", "checkin_unsent_to_head", "drafts_pending"] },
  { key: "overdue", label: "Tasks due or overdue", signals: ["task_due"] },
  { key: "stale", label: "Tasks with no update", signals: ["task_stale"] },
  { key: "blockers", label: "Blockers open too long", signals: ["blocker_open"] },
  { key: "milestones", label: "Milestones at risk", signals: ["milestone_at_risk"] },
  { key: "qa", label: "QA differences unanswered", signals: ["qa_conflict_open"] },
  { key: "bugs", label: "Bugs with no owner", signals: ["bug_unassigned"] },
];
const GROUP_OF = new Map(GROUPS.flatMap((g) => g.signals.map((s) => [s, g] as const)));
const MAX_PROJECTS = 8;

export interface DigestGroup {
  label: string;
  count: number;
  /** "Curis (3)", most flags first, at most eight. */
  projects: string[];
  more: number;
}

export function groupFlags(flags: DigestFlag[]): { total: number; projects: number; atHead: number; groups: DigestGroup[] } {
  const groups: DigestGroup[] = [];
  for (const g of GROUPS) {
    const mine = flags.filter((f) => GROUP_OF.get(f.signal) === g);
    if (!mine.length) continue;
    const byProject = new Map<string, number>();
    for (const f of mine) byProject.set(f.project ?? "No project", (byProject.get(f.project ?? "No project") ?? 0) + 1);
    const ranked = [...byProject.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    groups.push({ label: g.label, count: mine.length, projects: ranked.slice(0, MAX_PROJECTS).map(([p, n]) => (n > 1 ? `${p} (${n})` : p)), more: Math.max(0, ranked.length - MAX_PROJECTS) });
  }
  const counted = flags.filter((f) => GROUP_OF.has(f.signal));
  return { total: counted.length, projects: new Set(counted.map((f) => f.project ?? "")).size, atHead: counted.filter((f) => f.level >= 2).length, groups };
}

/** The Adaptive Card for one day's digest. */
export function flagDigestCard(input: { tenantName: string; dateLabel: string; flags: DigestFlag[]; link: string }): Record<string, unknown> {
  const d = groupFlags(input.flags);
  const body: unknown[] = [{ type: "TextBlock", text: `${input.tenantName} flags · ${input.dateLabel}`, weight: "Bolder", size: "Large", wrap: true }];
  if (!d.total) {
    body.push({ type: "TextBlock", text: "Nothing flagged at midday.", isSubtle: true, spacing: "None", wrap: true });
  } else {
    body.push({ type: "TextBlock", text: `${d.total} ${d.total === 1 ? "flag" : "flags"} on ${d.projects} ${d.projects === 1 ? "project" : "projects"}${d.atHead ? ` · ${d.atHead} reached the Heads` : ""}`, isSubtle: true, spacing: "None", wrap: true });
    for (const g of d.groups) {
      body.push({ type: "TextBlock", text: `**${g.label}** (${g.count})`, wrap: true, spacing: "Medium" });
      body.push({ type: "TextBlock", text: `${g.projects.join(", ")}${g.more ? ` and ${g.more} more` : ""}`, wrap: true, spacing: "None" });
    }
  }
  return {
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    type: "AdaptiveCard",
    version: "1.4",
    body,
    actions: [{ type: "Action.OpenUrl", title: "Open in QUBIT", url: input.link }],
  };
}
