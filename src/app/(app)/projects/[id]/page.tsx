import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { canViewProject } from "@/lib/project-access";
import { canContributeToProject, canWriteProject } from "@/lib/access";
import { viewerBoardCategory } from "@/server/board-scope";
import { withTenant } from "@/lib/tenant";
import { isoWeekId } from "@/lib/iso-week";
import { listProjectIdeaProvenance } from "@/server/ideas";
import { getProjectPanelData } from "@/server/projects";
import { listProjectMembers } from "@/server/resources";
import { getCurrentCheckIn } from "@/server/checkins";
import { marketRagsForProject } from "@/server/rollout";
import { registerOpenCount } from "@/server/project-register";
import { getProjectSetup } from "@/server/project-setup";
import { listProjectInstances } from "@/server/project-instances";
import { getTenantTimeZone } from "@/server/preferences";
import { pdfAvailable } from "@/server/pdf/render";
import { buildGateGrid } from "@/lib/gate-grid";
import { Forbidden } from "@/components/forbidden";
import { ProjectWorkspace } from "@/components/workspace/project-workspace";
import type { CheckInJson, ProjectPanelJson } from "@/components/panels/project-panel-json";

export default async function ProjectWorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  // Deep links (work-cycle UX): ?tab=Board&task=<id> jumps to a highlighted card;
  // ?lens=qa|dev|all picks the board lens. My Tasks rows and notifications use these.
  searchParams: Promise<{ tab?: string; task?: string; lens?: string; market?: string; instance?: string }>;
}) {
  const session = await auth();
  if (!session?.user) return null;
  const ctx = { tenantId: session.user.tenantId, userId: session.user.id, roles: session.user.roles, permissions: session.user.permissions };
  const { id } = await params;
  const sp = await searchParams;

  if (!(await canViewProject(ctx, id))) return <Forbidden />;

  const [p, members, canContribute, canWrite, checkinView, openCount, membership, portfolios, viewerCategory, setup] = await Promise.all([
    getProjectPanelData(ctx, id),
    listProjectMembers(ctx, id),
    canContributeToProject(ctx, id),
    canWriteProject(ctx, id), // governance + join-request decisions (PM-level)
    // Milestone A — this week's check-in, once: the header chips render with the page and
    // the status card seeds from it instead of fetching again on mount.
    getCurrentCheckIn(ctx, id),
    registerOpenCount(ctx, id),
    withTenant(ctx, async (tx) => {
      const [lead, m] = await Promise.all([
        tx.project.findFirst({ where: { id, leadUserId: ctx.userId }, select: { id: true } }),
        tx.projectMember.findFirst({ where: { projectId: id, userId: ctx.userId }, select: { id: true, role: true } }),
      ]);
      return { isMember: Boolean(lead || m), isLead: Boolean(lead), isPm: Boolean(lead) || m?.role === "Project Manager" };
    }),
    // Portfolio choices for the governance editor's move control (docs/18 §0.5).
    withTenant(ctx, (tx) => tx.portfolio.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } })),
    // DM1.43: ONE computation shared with the tasks API, so the toggles the page renders
    // and the rows the server returns can never disagree.
    viewerBoardCategory(ctx, id),
    // First-week walkthrough — the per-project "Set up {code}" card's five signals.
    getProjectSetup(ctx, id),
  ]);
  // M-P2c — dependency picker candidates (active projects only). DM1.73: capped — this
  // feeds a <select> in the Register's Dependencies tab, and an unbounded findMany on a
  // large tenant is page-load work nobody sees. 300 covers any realistic active set.
  const allProjects = await withTenant(ctx, (tx) =>
    tx.project.findMany({
      where: { status: { notIn: ["Completed", "Cancelled"] } },
      select: { id: true, code: true, name: true },
      orderBy: { code: "asc" },
      take: 300,
    }),
  );
  // M-P4a — where this project came from: the idea(s) accepted into or merged into it.
  const ideaProvenance = await listProjectIdeaProvenance(ctx, id);
  // M-P2b — the Delivery tab's market tracks (docs/25 §3 tab 4). Milestone A: through the
  // rollout cell rule, so each track carries this week's RAG (header chip, status card,
  // Markets aside all read the same value).
  const isoWeek = isoWeekId(new Date());
  const [marketTracks, instanceRows, instanceCheckIns, template, gateStatuses] = await withTenant(ctx, (tx) =>
    Promise.all([
      marketRagsForProject(tx, id, isoWeek),
      // docs/38 — the markets the product ships to (any org-unit kind) with lead and note.
      tx.projectOrgStatus.findMany({
        where: { projectId: id, retiredAt: null },
        select: { orgUnitId: true, status: true, leadUserId: true, note: true, lead: { select: { name: true } }, orgUnit: { select: { code: true, name: true, flag: true, kind: true } } },
      }),
      tx.marketCheckIn.findMany({ where: { projectId: id, isoWeek }, select: { orgUnitId: true, narrative: true, rag: true, isoWeek: true } }),
      // Tier 3 — the Delivery tab's "Gates by Market" grid: the template's gates and every
      // track's states (product + each market; module rows excluded), read once here.
      tx.project.findUnique({ where: { id }, select: { checkpointTemplate: { select: { checkpoints: { select: { id: true, name: true }, orderBy: { orderIndex: "asc" } } } } } }),
      tx.checkpointStatus.findMany({ where: { projectId: id, moduleId: null }, select: { orgUnitId: true, checkpointId: true, state: true, source: true, updatedAt: true, approval: true } }),
    ]),
  );
  if (!p) notFound();
  const checkInByUnit = new Map(instanceCheckIns.map((c) => [c.orgUnitId, c]));
  const trackByUnit = new Map(marketTracks.map((m) => [m.orgUnitId, m]));
  const markets = instanceRows
    .map((r) => ({
      orgUnitId: r.orgUnitId,
      code: r.orgUnit.code,
      name: r.orgUnit.name,
      flag: r.orgUnit.flag,
      kind: r.orgUnit.kind,
      status: r.status,
      progress: trackByUnit.get(r.orgUnitId)?.progress ?? 0,
      leadUserId: r.leadUserId,
      leadName: r.lead?.name ?? null,
      note: r.note,
      rag: trackByUnit.get(r.orgUnitId)?.rag ?? ("Green" as const),
      checkIn: checkInByUnit.get(r.orgUnitId) ?? null,
    }))
    .sort((a, b) => a.code.localeCompare(b.code));
  const gateGrid = buildGateGrid({
    gates: (template?.checkpointTemplate?.checkpoints ?? []).map((c) => ({ checkpointId: c.id, name: c.name })),
    statuses: gateStatuses,
    markets: markets.map((m) => ({ orgUnitId: m.orgUnitId, name: m.name, flag: m.flag })),
    productLabel: "Product",
    now: new Date(),
    timeZone: await getTenantTimeZone(ctx),
  });
  const initialMarket = sp.market && markets.some((i) => i.orgUnitId === sp.market) ? sp.market : null;
  // docs/38 — the product's named instances with their state per market.
  const [namedInstances, modules] = await Promise.all([listProjectInstances(ctx, id, "instance"), listProjectInstances(ctx, id, "module")]);
  const initialInstance = sp.instance && [...namedInstances, ...modules].some((i) => i.id === sp.instance) ? sp.instance : null;

  const checkin: CheckInJson = {
    ...checkinView,
    overrideExpiresAt: checkinView.overrideExpiresAt?.toISOString() ?? null,
    confirmedAt: checkinView.confirmedAt?.toISOString() ?? null,
    submittedToHeadAt: checkinView.submittedToHeadAt?.toISOString() ?? null,
    canConfirm: canWrite,
  };

  const data: ProjectPanelJson = {
    ...p,
    dueDate: p.dueDate ? p.dueDate.toISOString() : null,
    startDate: p.startDate ? p.startDate.toISOString() : null,
    canEdit: can(ctx, "project:update"), // project settings / team
    canContribute, // tasks + blockers: any project member
    // DM1.73: the dead canPublish prop chain is gone (task authoring was retired with
    // M-C); canWrite is computed once instead of twice.
    canGovern: can(ctx, "project:stage") || canWrite, // docs/18 §7
    portfolios,
    viewerCategory,
    allProjects,
    ideaProvenance,
    marketTracks: marketTracks.map((m) => ({
      orgUnitId: m.orgUnitId,
      code: m.code,
      flag: m.flag,
      progress: m.progress,
      status: m.status,
      rag: m.rag,
    })),
    checkin,
    markets,
    initialMarket,
    namedInstances,
    modules,
    initialInstance,
    registerOpenCount: openCount,
    setup,
    // Setting a project up is its PM's job: the checklist renders only for the lead or a
    // "Project Manager" member; Heads and admins see the progress chip in the header.
    canSetUp: membership.isPm,
    isMember: membership.isMember, // viewer leads or is allocated → hides "Request to join"
  };

  return (
    <ProjectWorkspace
      data={data}
      canPdf={await pdfAvailable()}
      gateGrid={gateGrid}
      pmName={p.leadName}
      members={members.map((m) => ({ name: m.name }))}
      viewerId={ctx.userId}
      initialTab={sp.tab}
      focusTaskId={sp.task ?? null}
      initialLens={sp.lens === "qa" || sp.lens === "dev" || sp.lens === "impl" || sp.lens === "all" ? sp.lens : null}
    />
  );
}
