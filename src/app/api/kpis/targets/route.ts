import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/lib/api-guard";
import { setKpiTarget } from "@/server/kpis";
import { kpiFail } from "../_http";

// POST /api/kpis/targets { kpi, green, amber } — set the tenant's band for a KPI;
// { kpi, reset: true } goes back to the default. kpi:manage.
export const dynamic = "force-dynamic";

const Body = z.union([
  z.object({ kpi: z.string().min(1).max(60), green: z.number(), amber: z.number() }),
  z.object({ kpi: z.string().min(1).max(60), reset: z.literal(true) }),
]);

export async function POST(req: Request) {
  const guard = await requirePermission("kpi:manage");
  if ("response" in guard) return guard.response;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { code: "VALIDATION", message: "Enter a green and an amber threshold." } }, { status: 400 });
  try {
    await setKpiTarget(guard.ctx, parsed.data.kpi, "reset" in parsed.data ? null : { green: parsed.data.green, amber: parsed.data.amber });
    return NextResponse.json({ data: { ok: true } });
  } catch (e) {
    return kpiFail(e);
  }
}
