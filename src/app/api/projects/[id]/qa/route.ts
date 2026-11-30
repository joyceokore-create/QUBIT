import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-guard";
import { isValidMonth } from "@/lib/iso-month";
import { getProjectQa } from "@/server/qa-conflicts";

// GET /api/projects/[id]/qa?month=YYYY-MM — QA's monthly view of the project beside what its
// PM reported, and where they differ (QA plan B4). data: null when QA never reported on it.
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission("project:read");
  if ("response" in guard) return guard.response;
  const month = new URL(req.url).searchParams.get("month");
  if (month && !isValidMonth(month)) return NextResponse.json({ error: { code: "VALIDATION", message: "Pick a valid month." } }, { status: 400 });
  return NextResponse.json({ data: await getProjectQa(guard.ctx, (await params).id, month) });
}
