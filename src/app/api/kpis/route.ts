import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-guard";
import { prisma } from "@/lib/db";
import { getKpiScorecard, scorecardCsv } from "@/server/kpis";
import { renderKpiScorecard } from "@/server/pdf/kpi-template";
import { pdfAvailable, renderPdf } from "@/server/pdf/render";
import { getTenantTimeZone } from "@/server/preferences";
import { kpiFail } from "./_http";

// GET /api/kpis?month=YYYY-MM&format=json|csv|pdf — the month's KPI scorecard. Heads and
// Executives only (kpi:read); PMs never see KPIs, including their own.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const guard = await requirePermission("kpi:read");
  if ("response" in guard) return guard.response;
  const sp = new URL(req.url).searchParams;
  const format = sp.get("format") ?? "json";
  try {
    const card = await getKpiScorecard(guard.ctx, sp.get("month"));
    if (format === "csv") {
      return new NextResponse(scorecardCsv(card), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="qubit-kpis-${card.month}.csv"`, "Cache-Control": "no-store" } });
    }
    if (format === "pdf") {
      if (!(await pdfAvailable())) return NextResponse.json({ error: { code: "PDF_UNAVAILABLE", message: "PDF rendering is not available on this deployment — download the CSV instead." } }, { status: 503 });
      const tenant = await prisma.tenant.findUnique({ where: { id: guard.ctx.tenantId }, select: { name: true, brandColor: true } });
      const report = renderKpiScorecard(card, { tenantName: tenant?.name ?? "QUBIT", brandColor: tenant?.brandColor ?? "#231F20" }, { timeZone: await getTenantTimeZone(guard.ctx), generatedAt: new Date() });
      const pdf = await renderPdf(report.html, report.spec);
      return new NextResponse(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${report.filenameStem}.pdf"`, "Content-Length": String(pdf.byteLength), "Cache-Control": "no-store" } });
    }
    return NextResponse.json({ data: card });
  } catch (e) {
    return kpiFail(e);
  }
}
