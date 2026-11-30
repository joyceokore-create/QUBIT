import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-guard";
import { getQaMonth } from "@/server/qa-reports";
import { qaFail } from "./_http";

// GET /api/qa-reports?month=YYYY-MM — QA's confirmed views of every project for the month.
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const guard = await requirePermission("reports:read");
  if ("response" in guard) return guard.response;
  try {
    return NextResponse.json({ data: await getQaMonth(guard.ctx, new URL(req.url).searchParams.get("month")) });
  } catch (e) {
    return qaFail(e);
  }
}
