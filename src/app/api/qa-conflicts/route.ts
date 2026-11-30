import { NextResponse } from "next/server";
import { requireSession } from "@/lib/api-guard";
import { isValidMonth } from "@/lib/iso-month";
import { listQaConflicts } from "@/server/qa-conflicts";

// GET /api/qa-conflicts?month=YYYY-MM&projectId=&open=1 — where QA's monthly report and the
// PMs' reports differ. Report readers see every project; a PM sees the projects they run.
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const guard = await requireSession();
  if ("response" in guard) return guard.response;
  const sp = new URL(req.url).searchParams;
  const month = sp.get("month");
  const projectId = sp.get("projectId");
  if (month && !isValidMonth(month)) return NextResponse.json({ error: { code: "VALIDATION", message: "Pick a valid month." } }, { status: 400 });
  if (projectId && !/^[0-9a-f-]{36}$/i.test(projectId)) return NextResponse.json({ error: { code: "VALIDATION", message: "Unknown project." } }, { status: 400 });
  return NextResponse.json({ data: await listQaConflicts(guard.ctx, { month, projectId, openOnly: sp.get("open") === "1" }) });
}
