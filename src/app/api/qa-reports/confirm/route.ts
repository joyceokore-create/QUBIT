import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-guard";
import { confirmQaReport, QaConfirmInput } from "@/server/qa-reports";
import { qaFail } from "../_http";

// POST /api/qa-reports/confirm { qaReportId, projects[] } — save QA's reviewed view of each
// placed project for the report's month.
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const guard = await requirePermission("qa_report:write");
  if ("response" in guard) return guard.response;
  const parsed = QaConfirmInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { code: "VALIDATION", message: parsed.error.issues[0]?.message ?? "Check the projects." } }, { status: 400 });
  try {
    return NextResponse.json({ data: await confirmQaReport(guard.ctx, parsed.data) }, { status: 201 });
  } catch (e) {
    return qaFail(e);
  }
}
