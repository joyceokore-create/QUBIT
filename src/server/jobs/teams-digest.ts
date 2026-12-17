import { withTenant } from "@/lib/tenant";
import { collectCandidates } from "@/server/nudger";
import { postFlagDigest } from "@/server/integrations/teams";
import type { NetworkJobDefinition } from "@/server/jobs/types";

/**
 * WFH delivery cadence (Dec 2026) — weekdays 12:00, post what the nudger would chase right
 * now to the tenant's Teams channel, for the PMO. Read-only: it computes the flags live
 * (collectCandidates) and creates no nudges or notifications. Off unless a Head has
 * switched the digest on in Configs › Integrations › Microsoft Teams. A network job, so
 * the Teams call never holds a database transaction open.
 */
export const teamsFlagDigest: NetworkJobDefinition = {
  name: "teams-flag-digest",
  ownsTransaction: true,
  async run(ctx) {
    const now = new Date();
    const { flags, tenantName, timeZone } = await withTenant(ctx, async (tx) => {
      const [candidates, tenant] = await Promise.all([collectCandidates(tx, now), tx.tenant.findUnique({ where: { id: ctx.tenantId }, select: { name: true, timeZone: true } })]);
      const ids = [...new Set(candidates.map((c) => c.projectId).filter((id): id is string => Boolean(id)))];
      const projects = ids.length ? await tx.project.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
      const name = new Map(projects.map((p) => [p.id, p.name]));
      return {
        flags: candidates.map((c) => ({ signal: c.signal, project: c.projectId ? (name.get(c.projectId) ?? null) : null, level: c.level })),
        tenantName: tenant?.name ?? "QUBIT",
        timeZone: tenant?.timeZone ?? "Africa/Nairobi",
      };
    });
    const dateLabel = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone }).format(now);
    const out = await postFlagDigest(ctx, { tenantName, dateLabel, flags });
    return { flags: flags.length, ...out };
  },
};
