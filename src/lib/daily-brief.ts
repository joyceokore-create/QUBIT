import type { CockpitProject } from "@/server/dashboard-cockpit";
import { GATE_KEYS, GATE_LABELS } from "@/lib/cockpit-gates";
import { dayKey, formatDayMonth, isOverdue } from "@/lib/dates";
import { SUPER_ADMIN, type ViewRole } from "@/lib/view-roles";

/**
 * UX4 — the Daily Brief (UX plan D4, D4a). One deterministic builder per role, worked out from
 * the same data as the figures on the page (never AI-generated), so the Brief can't disagree
 * with the numbers beneath it. Pure and client-safe: the server reads the inputs under RLS
 * (src/server/daily-brief.ts) and the card only renders what comes back.
 *
 * Ranking (D4a): Needs action now (overdue / red) → Waiting on you (disputes, queues) → For your
 * information; inside a group the heavier item first. The card shows the top three; the drawer
 * shows everything, grouped.
 */

export const BRIEF_GROUPS = ["now", "wait", "fyi"] as const;
export type BriefGroup = (typeof BRIEF_GROUPS)[number];
export const BRIEF_GROUP_LABEL: Record<BriefGroup, string> = {
  now: "Needs action now",
  wait: "Waiting on you",
  fyi: "For your information",
};

export interface BriefItem {
  /** Stable within one Brief: the drawer scrolls to it when a line is clicked. */
  id: string;
  group: BriefGroup;
  /** Sort weight inside the group: larger first (days overdue, counts…). */
  weight: number;
  emphasis: string;
  detail: string;
  action: { label: string; href: string };
  /** UX fidelity D4a: the projects this line is about. When present, the Brief drawer opens
   * them inside itself (with Back) instead of leaving the page. `nudge` adds a "Send
   * Reminder" for each (stale updates). */
  inline?: { projects: { id: string; name: string; href: string; note?: string }[]; nudge?: boolean };
}

export interface Brief {
  items: BriefItem[];
  generatedAt: Date;
}

export const BRIEF_CARD_LINES = 3;
export const BRIEF_EMPTY = "Nothing needs your attention right now.";

// ── Inputs ───────────────────────────────────────────────────────────────────────

export interface BriefTask {
  id: string;
  title: string;
  projectId: string;
  projectName: string;
  dueDate: Date | null;
  /** The earliest open blocker on this task, if any. */
  blockedSince: Date | null;
  blockerText: string | null;
}

/** Role-specific reads beyond the cockpit payload. Absent = not fetched (no permission). */
export interface BriefExtras {
  accessRequests?: { count: number; oldestAt: Date | null };
  /** Executive: decision requests waiting on the Group (WS2), soonest due first. */
  decisionsWaiting?: { count: number; titles: string[]; firstId: string | null; overdue: number };
  usersWithoutMfa?: number;
  expiredInvites?: number;
  /** Ideas waiting for triage (New or Reviewing) — the same set Approvals lists. */
  ideasNew?: { count: number; oldestAt: Date | null };
  staffingOpen?: { count: number; oldestAt: Date | null };
  overbooked?: { name: string; pct: number }[];
  /** Project ids whose check-in for this ISO week has been sent to the Head. */
  checkInsSent?: string[];
  /** Open critical issues + open critical bugs per project (Head of QA). */
  criticalByProject?: Record<string, number>;
  /** WS1 — gates waiting on this approver's sign-off (Head; Head of QA: testing gates). */
  gatesWaiting?: { count: number; oldestAt: Date | null; names: string[] };
  /** WS1 — the PM's gates an approver returned, with the reason. */
  gatesReturned?: { statusId: string; projectId: string; projectName: string; gateName: string; note: string | null }[];
  myTasks?: BriefTask[];
  /** QA plan B4 — differences between QA's monthly report and the PMs' still open: every
   * project (Head, Head of QA), or the PM's own waiting on their answer. */
  qaConflicts?: { projects: { id: string; name: string; count: number; detail: string }[]; mine: boolean };
}

export interface BriefInput {
  role: ViewRole;
  viewerId: string;
  now: Date;
  timeZone: string;
  projects: CockpitProject[];
  extras: BriefExtras;
}

// ── Helpers ──────────────────────────────────────────────────────────────────────

// Status words, never RAG colours (plan D8a / UX fidelity D-F2).
const RAG_WORD: Record<string, string> = { G: "on track", A: "at risk", R: "off track", N: "not rated" };
const DAY_MS = 86_400_000;

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const count = (n: number, one: string, many: string) => `${n} ${plural(n, one, many)}`;

/** "A, B and C" — at most `max` names, then "and N more". */
export function nameList(names: string[], max = 3): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length > max) return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Whole tenant-local days between two instants (0 = same day). */
export function daysBetween(from: Date, to: Date, tz: string): number {
  const a = Date.parse(`${dayKey(from, tz)}T00:00:00Z`);
  const b = Date.parse(`${dayKey(to, tz)}T00:00:00Z`);
  return Math.round((b - a) / DAY_MS);
}

function ageWords(days: number): string {
  if (days <= 0) return "from today";
  return `${days} ${plural(days, "day", "days")} old`;
}

/** ISO weekday in the tenant's zone: 1 Mon … 7 Sun. */
function weekdayIn(now: Date, tz: string): number {
  const d = new Date(`${dayKey(now, tz)}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

const projectHref = (id: string, tab?: string) => `/projects/${id}${tab ? `?tab=${encodeURIComponent(tab)}` : ""}`;
const active = (projects: CockpitProject[]) => projects.filter((p) => !["Completed", "Cancelled"].includes(p.status));

/** The milestone is overdue on the tenant's calendar (due today is not overdue). */
function milestoneOverdue(p: CockpitProject, now: Date, tz: string): boolean {
  const due = p.nextMilestone?.dueDate;
  return !!due && isOverdue(due, now, tz);
}

// ── Per-role rules ───────────────────────────────────────────────────────────────

function superAdminItems({ extras, now, timeZone: tz }: BriefInput): BriefItem[] {
  const items: BriefItem[] = [];
  const ar = extras.accessRequests;
  if (ar && ar.count > 0) {
    const age = ar.oldestAt ? daysBetween(ar.oldestAt, now, tz) : 0;
    items.push({
      id: "sa-access",
      group: age >= 2 ? "now" : "wait",
      weight: ar.count,
      emphasis: `${count(ar.count, "access request is", "access requests are")} waiting.`,
      detail: ar.count === 1 ? `It is ${ageWords(age)}.` : `The oldest is ${ageWords(age)}.`,
      action: { label: "Review", href: "/admin/access-requests" },
    });
  }
  if (extras.usersWithoutMfa) {
    const n = extras.usersWithoutMfa;
    items.push({
      id: "sa-mfa",
      group: "wait",
      weight: n,
      emphasis: `${count(n, "active user still has", "active users still have")} no MFA.`,
      detail: "They are asked to set it up at their next sign-in. You can send them all a reminder from Admin Home.",
      action: { label: "See Who", href: "/admin/users?tab=nomfa" },
    });
  }
  if (extras.expiredInvites) {
    const n = extras.expiredInvites;
    items.push({
      id: "sa-invites",
      group: "fyi",
      weight: n,
      emphasis: `${count(n, "invite has", "invites have")} expired.`,
      detail: "Resend them or remove the accounts.",
      action: { label: "Open Users", href: "/admin/users" },
    });
  }
  return items;
}

function headItems({ projects, extras, now, timeZone: tz }: BriefInput): BriefItem[] {
  const live = active(projects);
  const items: BriefItem[] = [];

  for (const p of live) {
    const blocked = GATE_KEYS.filter((k) => p.gates[k] === "block");
    if (blocked.length) {
      items.push({
        id: `head-gate-${p.id}`,
        group: "now",
        weight: 50,
        emphasis: `${p.name}'s ${GATE_LABELS[blocked[0]]} gate is blocked.`,
        detail: "Find out what is holding it before the next gate review.",
        action: { label: "Open Project", href: projectHref(p.id, "Delivery") },
      });
    }
  }

  const red = live.filter((p) => p.calculated === "R");
  if (red.length) {
    items.push({
      id: "head-red",
      group: "now",
      weight: 40 + red.length,
      emphasis: `${count(red.length, "project calculates", "projects calculate")} off track.`,
      detail: `${nameList(red.map((p) => p.name))}. Decide what to escalate this week.`,
      action: red.length === 1 ? { label: "Open Project", href: projectHref(red[0].id) } : { label: "See Projects", href: "/projects" },
      inline: { projects: red.map((p) => ({ id: p.id, name: p.name, href: projectHref(p.id) })) },
    });
  }

  // The same rule as the Head's "To escalate upward" figure (head.tsx), so they always agree.
  const escalate = live.filter((p) => p.redRisks > 0 || (p.targetPassed && p.calculated !== "G"));
  if (escalate.length) {
    items.push({
      id: "head-escalate",
      group: "now",
      weight: 35 + escalate.length,
      emphasis: `${count(escalate.length, "project needs", "projects need")} escalating upward.`,
      detail:
        escalate.length === 1
          ? `${escalate[0].name}: ${escalate[0].redRisks > 0 ? "it has an open red risk" : "it is past its target date and not on track"}.`
          : `${nameList(escalate.map((p) => p.name))}: each has a red risk, or is past target and not on track.`,
      action: escalate.length === 1 ? { label: "Open Project", href: projectHref(escalate[0].id, "Register") } : { label: "See Projects", href: "/projects" },
      inline: { projects: escalate.map((p) => ({ id: p.id, name: p.name, href: projectHref(p.id, "Register"), note: p.redRisks > 0 ? "Open red risk" : "Past its target date" })) },
    });
  }

  const overdue = live.filter((p) => milestoneOverdue(p, now, tz));
  if (overdue.length) {
    items.push({
      id: "head-milestones",
      group: "now",
      weight: 30 + overdue.length,
      emphasis: `${count(overdue.length, "project has", "projects have")} an overdue milestone.`,
      detail: `${nameList(overdue.map((p) => p.name))}.`,
      action: overdue.length === 1 ? { label: "Open Project", href: projectHref(overdue[0].id, "Delivery") } : { label: "See Projects", href: "/projects" },
      inline: { projects: overdue.map((p) => ({ id: p.id, name: p.name, href: projectHref(p.id, "Delivery"), note: p.nextMilestone ? `Next: ${p.nextMilestone.name}` : undefined })) },
    });
  }

  const disputes = live.filter((p) => p.dispute);
  if (disputes.length) {
    items.push({
      id: "head-disputes",
      group: "wait",
      weight: 20 + disputes.length,
      emphasis: `${count(disputes.length, "project is", "projects are")} reported greener than ${plural(disputes.length, "it calculates", "they calculate")}.`,
      detail: `${nameList(disputes.map((p) => p.name))}. Check whether ${plural(disputes.length, "it is", "they are")} under-reporting.`,
      action: { label: "Open Disputes", href: "/dashboard?tab=disputes" },
      inline: { projects: disputes.map((p) => ({ id: p.id, name: p.name, href: projectHref(p.id, "This week"), note: `Reported ${healthWordOf(p.reported)}, calculates ${healthWordOf(p.calculated)}` })) },
    });
  }

  const stale = live.filter((p) => p.freshnessDays > 14 && p.freshnessDays < 900);
  if (stale.length) {
    items.push({
      id: "head-stale",
      group: "wait",
      weight: 10 + stale.length,
      emphasis: `${count(stale.length, "status update is", "status updates are")} older than 14 days.`,
      detail: `Chase ${nameList(stale.map((p) => p.name), 2)}.`,
      action: { label: "Open Stale", href: "/dashboard?tab=stale" },
      inline: { projects: stale.map((p) => ({ id: p.id, name: p.name, href: projectHref(p.id, "This week"), note: `No check-in for ${p.freshnessDays} days` })), nudge: true },
    });
  }

  const ideas = extras.ideasNew;
  if (ideas && ideas.count > 0) {
    const age = ideas.oldestAt ? daysBetween(ideas.oldestAt, now, tz) : 0;
    items.push({
      id: "head-ideas",
      group: "wait",
      weight: 5 + ideas.count,
      emphasis: `${count(ideas.count, "idea is", "ideas are")} waiting for triage.`,
      detail: age > 0 ? `The oldest was submitted ${count(age, "day", "days")} ago.` : "Submitted today.",
      action: { label: "Triage", href: "/approvals?tab=ideas" },
    });
  }

  const staffing = extras.staffingOpen;
  if (staffing && staffing.count > 0) {
    const age = staffing.oldestAt ? daysBetween(staffing.oldestAt, now, tz) : 0;
    items.push({
      id: "head-staffing",
      group: "wait",
      weight: 4 + staffing.count,
      emphasis: `${count(staffing.count, "staffing request is", "staffing requests are")} open.`,
      detail: staffing.count === 1 ? `Raised ${ageWords(age).replace(" old", " ago")}.` : `The oldest is ${ageWords(age)}.`,
      action: { label: "Open Staffing", href: "/approvals?tab=staffing" },
    });
  }

  const over = extras.overbooked ?? [];
  if (over.length) {
    const top = [...over].sort((a, b) => b.pct - a.pct);
    items.push({
      id: "head-overbooked",
      group: "fyi",
      weight: over.length,
      emphasis: `${count(over.length, "person is", "people are")} booked over 100%.`,
      detail: over.length === 1 ? `${top[0].name} is at ${top[0].pct}%.` : `${nameList(top.map((o) => `${o.name} (${o.pct}%)`), 2)}.`,
      action: { label: "Open People", href: "/people" },
    });
  }
  return items;
}

const HEALTH_WORD: Record<string, string> = { G: "on track", A: "at risk", R: "off track" };
function healthWordOf(r: string): string {
  return HEALTH_WORD[r] ?? "not rated";
}

const TESTING_GATES = new Set(["sit", "uat"]);

function qaItems({ projects, extras }: BriefInput): BriefItem[] {
  const live = active(projects);
  const crit = extras.criticalByProject ?? {};
  const items: BriefItem[] = [];

  for (const p of live) {
    const n = crit[p.id] ?? 0;
    const gate = p.currentGate?.toLowerCase().replace(/[^a-z0-9]/g, "") ?? "";
    if (n > 0 && TESTING_GATES.has(gate)) {
      items.push({
        id: `qa-gate-${p.id}`,
        group: "now",
        weight: 50 + n,
        emphasis: `${p.name} can't exit ${p.currentGate} yet.`,
        detail: `${count(n, "critical issue is", "critical issues are")} still open against it.`,
        action: { label: "Open Issues", href: projectHref(p.id, "Register") },
      });
    }
  }

  const withCrit = live.filter((p) => (crit[p.id] ?? 0) > 0);
  const total = withCrit.reduce((s, p) => s + (crit[p.id] ?? 0), 0);
  if (total > 0) {
    const worst = [...withCrit].sort((a, b) => (crit[b.id] ?? 0) - (crit[a.id] ?? 0));
    items.push({
      id: "qa-critical",
      group: "wait",
      weight: 20 + total,
      emphasis: `${count(total, "critical issue is", "critical issues are")} open.`,
      detail: withCrit.length === 1 ? `All on ${worst[0].name}.` : `Most on ${worst[0].name}; ${count(withCrit.length, "project", "projects")} affected.`,
      // Critical bugs live on boards, not in Risks & Issues — the Quality home tab lists both.
      action: { label: "See Issues", href: "/dashboard?tab=critical" },
    });
  }

  // Low traceability before testing starts: coverage under 60% on a build-track project that
  // hasn't reached SIT yet.
  const preTest = new Set(["brd", "proto", "prototype", "mvp", "mvp1"]);
  const low = live
    .filter((p) => p.coveragePct !== null && p.coveragePct < 60)
    .filter((p) => preTest.has(p.currentGate?.toLowerCase().replace(/[^a-z0-9]/g, "") ?? ""))
    .sort((a, b) => (a.coveragePct ?? 0) - (b.coveragePct ?? 0));
  for (const p of low) {
    items.push({
      id: `qa-coverage-${p.id}`,
      group: "fyi",
      weight: 100 - (p.coveragePct ?? 0),
      emphasis: `${p.name} has tests for only ${p.coveragePct}% of its requirements.`,
      detail: `It is at ${p.currentGate}; testing starts at SIT.`,
      action: { label: "Open Project", href: projectHref(p.id, "Delivery") },
    });
  }
  return items;
}

function execItems({ projects, extras }: BriefInput): BriefItem[] {
  const live = active(projects);
  const items: BriefItem[] = [];

  const atRisk = live.filter((p) => p.lifecycle === "Approved" && p.calculated === "R");
  if (atRisk.length) {
    items.push({
      id: "exec-at-risk",
      group: "now",
      weight: atRisk.length,
      emphasis: `${count(atRisk.length, "approved initiative is", "approved initiatives are")} at risk.`,
      detail: `${nameList(atRisk.map((p) => p.name))} ${plural(atRisk.length, "needs a Group decision", "need Group decisions")}.`,
      action: atRisk.length === 1 ? { label: "Open Project", href: projectHref(atRisk[0].id) } : { label: "See Projects", href: "/projects" },
    });
  }

  // WS2: decisions raised by people and waiting on the Group (no longer suggested from signals).
  const waiting = extras.decisionsWaiting;
  if (waiting && waiting.count > 0) {
    items.push({
      id: "exec-decisions",
      group: "now",
      weight: 10 + waiting.count + waiting.overdue * 5,
      emphasis: `${count(waiting.count, "decision is", "decisions are")} waiting on the Group${waiting.overdue ? `, ${waiting.overdue} overdue` : ""}.`,
      detail: waiting.count > waiting.titles.length ? `${waiting.titles.join(", ")} and ${waiting.count - waiting.titles.length} more.` : `${nameList(waiting.titles)}.`,
      action: waiting.count === 1 && waiting.firstId ? { label: "Open Decision", href: `/decisions?open=${waiting.firstId}` } : { label: "Open Decisions", href: "/decisions" },
    });
  }

  const hidden = live.filter((p) => p.dispute);
  if (hidden.length) {
    items.push({
      id: "exec-hidden",
      group: "wait",
      weight: hidden.length,
      emphasis: `Reported status hides ${count(hidden.length, "project", "projects")} in worse health.`,
      detail: "Calculated health has drifted from what PMs report.",
      action: { label: "See Which", href: "/reports" },
    });
  }

  const liveCount = projects.filter((p) => p.status === "Completed").length;
  if (liveCount) {
    items.push({
      id: "exec-live",
      group: "fyi",
      weight: liveCount,
      emphasis: `${count(liveCount, "solution is", "solutions are")} live in production.`,
      detail: "Delivered across the approved portfolio.",
      action: { label: "See Portfolios", href: "/portfolios" },
    });
  }
  return items;
}

function pmItems({ projects, extras, viewerId, now, timeZone: tz }: BriefInput): BriefItem[] {
  const mine = active(projects).filter((p) => p.pmIds.includes(viewerId));
  const items: BriefItem[] = [];

  for (const p of mine) {
    if (milestoneOverdue(p, now, tz)) {
      const ms = p.nextMilestone!;
      const late = daysBetween(ms.dueDate!, now, tz);
      items.push({
        id: `pm-ms-${p.id}`,
        group: "now",
        weight: 100 + late,
        emphasis: `${p.name} has a milestone overdue.`,
        detail: `${ms.name} was due ${formatDayMonth(ms.dueDate!, tz)}. Re-baseline it or record why it slipped before Friday's check-in.`,
        action: { label: "Update", href: projectHref(p.id, "Delivery") },
      });
    }
    if (p.redRisks > 0) {
      const top = p.risks.find((r) => r.severity === "R");
      items.push({
        id: `pm-risk-${p.id}`,
        group: "now",
        weight: 50 + p.redRisks,
        emphasis: `${p.name} has ${p.redRisks === 1 ? "an open red risk" : `${p.redRisks} open red risks`}.`,
        detail: `${top ? `${top.title.replace(/\.$/, "")}. ` : ""}Escalate it to your Head if you can't close it.`,
        action: { label: "Review Risk", href: projectHref(p.id, "Register") },
      });
    }
    if (p.dispute) {
      items.push({
        id: `pm-dispute-${p.id}`,
        group: "wait",
        weight: 30,
        emphasis: `${p.name} is reported ${RAG_WORD[p.reported]} but calculates ${RAG_WORD[p.calculated]}.`,
        detail: "Change the rating or add a justification.",
        action: { label: "Resolve", href: projectHref(p.id, "This week") },
      });
    }
    if (p.openBlockers > 0) {
      items.push({
        id: `pm-blockers-${p.id}`,
        group: "wait",
        weight: 20 + p.openBlockers,
        emphasis: `${p.name} has ${count(p.openBlockers, "open blocker", "open blockers")}.`,
        detail: `Your team is waiting on ${plural(p.openBlockers, "it", "them")}.`,
        action: { label: "Open Blockers", href: projectHref(p.id, "Register") },
      });
    }
  }

  // This week's status updates not yet sent to the Head. Friday 17:00 is the deadline: from
  // Friday on (tenant time) it's action now; earlier in the week it's a heads-up.
  if (extras.checkInsSent) {
    const sent = new Set(extras.checkInsSent);
    const unsent = mine.filter((p) => !sent.has(p.id));
    if (unsent.length) {
      const late = weekdayIn(now, tz) >= 5;
      items.push({
        id: "pm-updates",
        group: late ? "now" : "fyi",
        weight: late ? 40 + unsent.length : unsent.length,
        emphasis: late
          ? `${count(unsent.length, "weekly update hasn't", "weekly updates haven't")} been sent.`
          : `${count(unsent.length, "weekly update is", "weekly updates are")} due Friday at 17:00.`,
        detail: `${nameList(unsent.map((p) => p.name), 2)}.`,
        action: { label: "Open Updates", href: "/reports" },
      });
    }
  }
  return items;
}

function memberItems({ extras, now, timeZone: tz }: BriefInput): BriefItem[] {
  const tasks = extras.myTasks ?? [];
  const items: BriefItem[] = [];
  const today = dayKey(now, tz);
  const tomorrow = dayKey(new Date(Date.parse(`${today}T12:00:00Z`) + DAY_MS), "UTC");
  const taskHref = (t: BriefTask) => `/projects/${t.projectId}?tab=Board&task=${t.id}`;

  const overdue = tasks.filter((t) => t.dueDate && isOverdue(t.dueDate, now, tz)).sort((a, b) => a.dueDate!.getTime() - b.dueDate!.getTime());
  if (overdue.length === 1) {
    const t = overdue[0];
    items.push({
      id: `m-overdue-${t.id}`,
      group: "now",
      weight: 100,
      emphasis: `One task is overdue: ${t.title}.`,
      detail: `${t.projectName}, due ${formatDayMonth(t.dueDate!, tz)}.`,
      action: { label: "Open Task", href: taskHref(t) },
    });
  } else if (overdue.length > 1) {
    items.push({
      id: "m-overdue",
      group: "now",
      weight: 100 + overdue.length,
      emphasis: `${overdue.length} tasks are overdue.`,
      detail: `${nameList(overdue.map((t) => t.title), 2)}.`,
      action: { label: "Open Tasks", href: "/my-tasks" },
    });
  }

  for (const t of tasks.filter((x) => x.blockedSince)) {
    items.push({
      id: `m-blocked-${t.id}`,
      group: "wait",
      weight: daysBetween(t.blockedSince!, now, tz),
      emphasis: `${t.title} has been blocked since ${formatDayMonth(t.blockedSince!, tz)}.`,
      detail: `${t.blockerText ? `${t.blockerText.replace(/\.$/, "")}. ` : ""}Your PM can see this blocker.`,
      action: { label: "Open Task", href: taskHref(t) },
    });
  }

  const dueToday = tasks.filter((t) => t.dueDate && dayKey(t.dueDate, tz) === today);
  const dueTomorrow = tasks.filter((t) => t.dueDate && dayKey(t.dueDate, tz) === tomorrow);
  if (dueToday.length) {
    items.push({
      id: "m-today",
      group: "wait",
      weight: 10 + dueToday.length,
      emphasis: `${count(dueToday.length, "task is", "tasks are")} due today.`,
      detail: `${nameList(dueToday.map((t) => t.title), 2)}.`,
      action: dueToday.length === 1 ? { label: "Open Task", href: taskHref(dueToday[0]) } : { label: "Open Tasks", href: "/my-tasks" },
    });
  }
  if (dueTomorrow.length) {
    items.push({
      id: "m-tomorrow",
      group: "fyi",
      weight: dueTomorrow.length,
      emphasis: `${count(dueTomorrow.length, "task is", "tasks are")} due tomorrow.`,
      detail: `${nameList(dueTomorrow.map((t) => t.title), 2)}.`,
      action: dueTomorrow.length === 1 ? { label: "Open Task", href: taskHref(dueTomorrow[0]) } : { label: "Open Tasks", href: "/my-tasks" },
    });
  }
  return items;
}

const RULES: Record<ViewRole, (input: BriefInput) => BriefItem[]> = {
  [SUPER_ADMIN]: superAdminItems,
  Executive: execItems,
  HeadOfProjects: headItems,
  HeadOfQA: qaItems,
  ProjectManager: pmItems,
  Member: memberItems,
} as Record<ViewRole, (input: BriefInput) => BriefItem[]>;

const GROUP_ORDER: Record<BriefGroup, number> = { now: 0, wait: 1, fyi: 2 };

/** Ranked: group (now → wait → fyi), then weight (heavier first), then text for stability. */
export function rankBrief(items: BriefItem[]): BriefItem[] {
  return [...items].sort(
    (a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group] || b.weight - a.weight || a.emphasis.localeCompare(b.emphasis),
  );
}

/**
 * WS1 — gate sign-off lines, for whichever role's reads fetched them (briefReadsFor gates the
 * reads by role and approver scope, so an absent extra means "not yours"):
 *  - approvers: "2 gates are waiting on your sign-off." (Waiting on you);
 *  - the PM: "UAT on Branch Queue System was returned: <reason>" (Needs action now).
 */
export function gateItems({ extras, now, timeZone: tz }: BriefInput): BriefItem[] {
  const items: BriefItem[] = [];
  const w = extras.gatesWaiting;
  if (w && w.count > 0) {
    const oldest = w.oldestAt ? daysBetween(w.oldestAt, now, tz) : 0;
    items.push({
      id: "gates-waiting",
      group: "wait",
      weight: 30 + w.count + oldest,
      emphasis: `${count(w.count, "gate is", "gates are")} waiting on your sign-off.`,
      detail: `${nameList(w.names)}.${oldest > 0 ? ` The oldest has waited ${count(oldest, "day", "days")}.` : ""}`,
      action: { label: "Review Gates", href: "/approvals?tab=gates" },
    });
  }
  for (const r of extras.gatesReturned ?? []) {
    items.push({
      id: `gate-returned-${r.statusId}`,
      group: "now",
      weight: 90,
      emphasis: `${r.gateName} on ${r.projectName} was returned${r.note ? `: ${r.note.replace(/\.$/, "")}` : ""}.`,
      detail: "Fix what the approver asked for, then submit it again from the Delivery tab.",
      action: { label: "Open Gate", href: projectHref(r.projectId, "Delivery") },
    });
  }
  return items;
}

/** QA plan B4 — where QA's monthly report and the PMs' reports differ. */
export function qaConflictItems({ extras }: BriefInput): BriefItem[] {
  const q = extras.qaConflicts;
  if (!q || q.projects.length === 0) return [];
  if (q.mine) {
    return q.projects.map((p) => ({
      id: `qa-conflict-${p.id}`,
      group: "now" as const,
      weight: 70 + p.count,
      emphasis: `QA's report differs from yours on ${p.name}.`,
      detail: `${p.detail} Explain the difference, or agree with QA.`,
      action: { label: "Answer QA", href: projectHref(p.id, "Delivery") },
    }));
  }
  const total = q.projects.reduce((s, p) => s + p.count, 0);
  return [
    {
      id: "qa-conflicts",
      group: "wait" as const,
      weight: 25 + total,
      emphasis: `QA disagrees with the PM on ${count(q.projects.length, "project", "projects")}.`,
      detail: `${nameList(q.projects.map((p) => p.name))}. Read QA's view beside the PM's and close what's settled.`,
      action: { label: "Open Project", href: projectHref(q.projects[0]!.id, "Delivery") },
      inline: { projects: q.projects.map((p) => ({ id: p.id, name: p.name, href: projectHref(p.id, "Delivery"), note: `${p.count} difference${p.count === 1 ? "" : "s"}` })) },
    },
  ];
}

/** The whole Brief for one role: every qualifying item, ranked. */
export function buildBrief(input: BriefInput): Brief {
  const rule = RULES[input.role] ?? memberItems;
  return { items: rankBrief([...rule(input), ...gateItems(input), ...qaConflictItems(input)]), generatedAt: input.now };
}
