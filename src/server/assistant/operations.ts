/**
 * Plan Phase 5 — the in-product assistant's API, described ONCE. This list is the source for
 * the OpenAPI description Lumi builds its tools from (/lumi/openapi.json), for lumi.yaml's
 * tool listing and roles, and is checked against the route files by tests/unit. Paths are
 * relative to the assistant API base (/api/assistant/v1).
 *
 * People's names use distinct field names (personName, pmName, postedBy) so lumi.yaml's
 * pii_fields can mask them without masking project names. Each operation's `response` is its
 * 200 body as the route returns it (dry-run answers included, for writes): openapi.json shows
 * it, and lumi.yaml lists its fields so Lumi keeps them instead of cutting the answer short.
 */

/** Lumi roles (lumi.yaml, listing mode) and the QUBIT roles each maps from. */
export const LUMI_ROLES = {
  head: ["PlatformSuperAdmin", "HeadOfProjects"],
  executive: ["Executive"],
  qa: ["HeadOfQA"],
  pm: ["ProjectManager"],
  member: ["Member"],
} as const;
export type LumiRole = keyof typeof LUMI_ROLES;

/** The Lumi roles a QUBIT person holds (at least "member"). */
export function lumiRolesFor(qubitRoles: string[]): LumiRole[] {
  const out = (Object.keys(LUMI_ROLES) as LumiRole[]).filter((k) =>
    (LUMI_ROLES[k] as readonly string[]).some((r) => qubitRoles.includes(r)),
  );
  return out.length ? out : ["member"];
}

type Json = Record<string, unknown>;

export interface AssistantOperation {
  operationId: string;
  method: "GET" | "POST" | "PATCH";
  path: string;
  tag: "projects" | "reports" | "raid" | "people";
  summary: string;
  /** Changes data: Lumi asks the person to approve, after a dry run (?dryRun=1). */
  writes: boolean;
  parameters?: {
    name: string;
    in: "path" | "query";
    required: boolean;
    description: string;
    schema: Json;
  }[];
  body?: Json;
  /** The 200 body, as an OpenAPI schema (a write's includes its dry-run answer). */
  response: Json;
  /** Which Lumi roles may use the tool (QUBIT still checks every call itself). */
  roles: LumiRole[];
}

const ALL: LumiRole[] = ["head", "executive", "qa", "pm", "member"];
const PROJECT_ID = {
  name: "id",
  in: "path" as const,
  required: true,
  description: "The project's id (from list_projects).",
  schema: { type: "string", format: "uuid" },
};
const PROJECT_FILTER = {
  name: "projectId",
  in: "query" as const,
  required: false,
  description: "Only this project's (omit for every project you can see).",
  schema: { type: "string", format: "uuid" },
};
const RAG = { type: "string", enum: ["Green", "Amber", "Red"] };

const str = { type: "string" };
const optStr = { type: "string", nullable: true };
const num = { type: "number" };
const optNum = { type: "number", nullable: true };
const int = { type: "integer" };
const bool = { type: "boolean" };
const optRag = { ...RAG, nullable: true };
const obj = (properties: Record<string, Json>): Json => ({ type: "object", properties });
const list = (items: Record<string, Json>): Json => ({
  type: "array",
  items: obj(items),
});
const itemsOf = (items: Record<string, Json>): Json => obj({ items: list(items) });
/** A write's dry-run answer: dryRun plus what it would do. */
const DRY_RUN = { dryRun: bool };

export const ASSISTANT_OPERATIONS: AssistantOperation[] = [
  {
    operationId: "listProjects",
    method: "GET",
    path: "/projects",
    tag: "projects",
    summary:
      "List the active projects you can see: code, name, delivery status, priority, average progress and due date. Start here to find a project's id.",
    writes: false,
    response: itemsOf({
      id: str,
      code: str,
      name: str,
      status: str,
      priority: str,
      avgProgress: num,
      dueDate: optStr,
      markets: { type: "array", items: str },
    }),
    roles: ALL,
  },
  {
    operationId: "getProject",
    method: "GET",
    path: "/projects/{id}",
    tag: "projects",
    summary:
      "One project's overview: status, stage note, progress, dates, budget, description, and this week's check-in (status line and RAG).",
    writes: false,
    parameters: [PROJECT_ID],
    response: obj({
      id: str,
      code: str,
      name: str,
      status: str,
      priority: str,
      stage: optStr,
      statusNote: optStr,
      avgProgress: num,
      dueDate: optStr,
      budget: optNum,
      description: optStr,
      objective: optStr,
      checkIn: obj({
        week: str,
        status: str,
        rag: optRag,
        computedRag: optRag,
        narrative: optStr,
      }),
    }),
    roles: ALL,
  },
  {
    operationId: "listStatusUpdates",
    method: "GET",
    path: "/projects/{id}/status-updates",
    tag: "projects",
    summary:
      "A project's recent status updates, newest first: RAG, the update text, who posted it and when.",
    writes: false,
    parameters: [PROJECT_ID],
    response: itemsOf({ rag: optRag, body: str, postedBy: optStr, at: str }),
    roles: ALL,
  },
  {
    operationId: "listRisks",
    method: "GET",
    path: "/risks",
    tag: "raid",
    summary:
      "Risks with probability, impact and status, across your projects or for one project.",
    writes: false,
    parameters: [PROJECT_FILTER],
    response: itemsOf({
      id: str,
      title: str,
      probability: int,
      impact: int,
      status: str,
      projectCode: optStr,
    }),
    roles: ALL,
  },
  {
    operationId: "listBlockers",
    method: "GET",
    path: "/blockers",
    tag: "raid",
    summary:
      "Blockers with severity and status, across your projects or for one project.",
    writes: false,
    parameters: [PROJECT_FILTER],
    response: itemsOf({
      id: str,
      description: str,
      severity: str,
      status: str,
      projectCode: optStr,
    }),
    roles: ALL,
  },
  {
    operationId: "listNudges",
    method: "GET",
    path: "/nudges",
    tag: "projects",
    summary:
      "What QUBIT is chasing this week: overdue or stale work, old blockers, at-risk milestones and unconfirmed check-ins.",
    writes: false,
    parameters: [PROJECT_FILTER],
    response: itemsOf({
      signal: str,
      message: str,
      escalationLevel: int,
      project: optStr,
    }),
    roles: ALL,
  },
  {
    operationId: "listWorkload",
    method: "GET",
    path: "/workload",
    tag: "people",
    summary:
      "People's allocation across projects and who is over-allocated. Limited to the people you may see.",
    writes: false,
    response: obj({
      scope: str,
      people: list({
        personName: str,
        totalPct: num,
        overAllocated: bool,
        projects: { type: "array", items: str },
      }),
    }),
    roles: ALL,
  },
  {
    operationId: "getWeeklyRollup",
    method: "GET",
    path: "/reports/week",
    tag: "reports",
    summary:
      "A week's portfolio roll-up: every active project's RAG, whether its PM's check-in is in, and the PM's line. Needs report access.",
    writes: false,
    parameters: [
      {
        name: "week",
        in: "query",
        required: false,
        description: "ISO week like 2026-W48 (default: this week).",
        schema: { type: "string", pattern: "^\\d{4}-W\\d{2}$" },
      },
    ],
    response: obj({
      week: str,
      status: str,
      headSummary: optStr,
      counts: obj({
        green: int,
        amber: int,
        red: int,
        computed: int,
        total: int,
        checkInsIn: int,
      }),
      projects: list({
        code: str,
        name: str,
        pmName: optStr,
        rag: optRag,
        checkIn: str,
        narrative: optStr,
      }),
    }),
    roles: ["head", "executive", "qa", "pm"],
  },
  {
    operationId: "saveCheckInDraft",
    method: "POST",
    path: "/projects/{id}/checkin-draft",
    tag: "projects",
    summary:
      "Save this week's check-in DRAFT for a project you run: the line for the Head, and a RAG with a reason when it differs from QUBIT's. It is not sent; the PM sends it.",
    writes: true,
    parameters: [PROJECT_ID],
    body: {
      type: "object",
      additionalProperties: false,
      properties: {
        narrative: { type: "string", maxLength: 500 },
        ragOverride: RAG,
        overrideReason: { type: "string", maxLength: 300 },
      },
      required: ["narrative"],
    },
    response: obj({
      ...DRY_RUN,
      week: str,
      current: obj({ narrative: optStr, rag: optRag }),
      wouldSave: obj({ narrative: str, ragOverride: RAG, overrideReason: str }),
      status: str,
      narrative: optStr,
      rag: optRag,
    }),
    roles: ["head", "pm"],
  },
  {
    operationId: "raiseRisk",
    method: "POST",
    path: "/risks",
    tag: "raid",
    summary:
      "Raise a risk on a project you are part of, with probability and impact from 1 to 5.",
    writes: true,
    body: {
      type: "object",
      additionalProperties: false,
      properties: {
        projectId: { type: "string", format: "uuid" },
        title: { type: "string", minLength: 3, maxLength: 200 },
        probability: { type: "integer", minimum: 1, maximum: 5 },
        impact: { type: "integer", minimum: 1, maximum: 5 },
        mitigation: { type: "string" },
      },
      required: ["projectId", "title", "probability", "impact"],
    },
    response: obj({
      ...DRY_RUN,
      wouldCreate: obj({
        type: str,
        projectId: str,
        title: str,
        probability: int,
        impact: int,
        mitigation: str,
      }),
      id: str,
      status: str,
    }),
    roles: ALL,
  },
  {
    operationId: "raiseBlocker",
    method: "POST",
    path: "/projects/{id}/blockers",
    tag: "raid",
    summary:
      "Raise a blocker on a project you are part of: what is blocking the work, and how severe.",
    writes: true,
    parameters: [PROJECT_ID],
    body: {
      type: "object",
      additionalProperties: false,
      properties: {
        description: { type: "string", minLength: 1 },
        severity: { type: "string", enum: ["Low", "Medium", "Critical"] },
      },
      required: ["description"],
    },
    response: obj({
      ...DRY_RUN,
      wouldCreate: obj({ type: str, projectId: str, description: str, severity: str }),
      id: str,
    }),
    roles: ALL,
  },
  {
    operationId: "setStageNote",
    method: "PATCH",
    path: "/projects/{id}/stage-note",
    tag: "projects",
    summary:
      "Set a project's stage note (where it is, in a few words) on a project you run.",
    writes: true,
    parameters: [PROJECT_ID],
    body: {
      type: "object",
      additionalProperties: false,
      properties: { statusNote: { type: "string", maxLength: 200 } },
      required: ["statusNote"],
    },
    response: obj({ ...DRY_RUN, project: str, from: optStr, to: str, statusNote: str }),
    roles: ["head", "pm"],
  },
];

/** Lumi's tool name for an operation: operationId words split, lower-cased, joined by _. */
export function toolName(op: Pick<AssistantOperation, "operationId">): string {
  return op.operationId.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}
