import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-guard";
import { recomputeKpis } from "@/server/kpis";
import { kpiFail } from "../_http";

// POST /api/kpis/recompute — compute this month's KPIs now (and last month while it isn't
// frozen). The nightly job does the same; kpi:manage.
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST() {
  const guard = await requirePermission("kpi:manage");
  if ("response" in guard) return guard.response;
  try {
    return NextResponse.json({ data: await recomputeKpis(guard.ctx) });
  } catch (e) {
    return kpiFail(e);
  }
}
