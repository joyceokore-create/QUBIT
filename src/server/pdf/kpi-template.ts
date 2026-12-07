import "server-only";
import { monthLabel } from "@/lib/iso-month";
import type { KpiBand } from "@/lib/kpi-catalogue";
import type { KpiScorecard } from "@/server/kpis";
import { labReport, section, table, toneWord, type Cell } from "@/server/pdf/blocks";
import type { RenderedReport } from "@/server/pdf/templates";

/**
 * QA plan C — the month's KPI scorecard as a PDF: one table per area (PM reporting, delivery,
 * quality, governance), each value in its band's colour. Same document shell as every QUBIT
 * report. Heads and Executives only — the route checks kpi:read.
 */

const TONE: Record<KpiBand, "ok" | "warn" | "bad"> = { Green: "ok", Amber: "warn", Red: "bad" };

export function renderKpiScorecard(card: KpiScorecard, brand: { tenantName: string; brandColor: string }, opts: { timeZone: string; generatedAt: Date }): RenderedReport {
  const cells = card.areas.flatMap((a) => a.rows.flatMap((r) => Object.values(r.cells)));
  const count = (b: KpiBand) => cells.filter((c) => c.band === b).length;
  const sections = card.areas
    .filter((a) => a.rows.length)
    .map((a) => {
      const kpis = a.kpis.filter((k) => a.rows.some((r) => r.cells[k.code]));
      const rows = a.rows.map((r) => [r.label, ...kpis.map((k): Cell => {
        const c = r.cells[k.code];
        return c ? (c.band ? toneWord(c.display, TONE[c.band]) : c.display) : "—";
      })]);
      return section(a.label, a.rows.length, table([{ label: "Name" }, ...kpis.map((k) => ({ label: k.label, align: "right" as const }))], rows));
    });
  const { html, spec } = labReport({
    docTitle: `KPIs · ${monthLabel(card.month)}`,
    orientation: "landscape",
    tenantName: brand.tenantName,
    brandColor: brand.brandColor,
    timeZone: opts.timeZone,
    title: "KPI Scorecard",
    subtitle: monthLabel(card.month),
    generatedAt: opts.generatedAt,
    attention: null,
    info: {
      title: "About these KPIs",
      rows: [
        ["Month", monthLabel(card.month)],
        ["Computed", card.computedAt ? card.computedAt.toISOString().slice(0, 16).replace("T", " ") + " UTC" : "Not yet"],
        ["Audience", "Heads and Executives only"],
        ["Source", "Weekly updates, QA's monthly report, roll-ups, decisions and daily snapshots"],
      ],
    },
    status: { title: "Bands", items: [{ label: "Green", value: count("Green"), tone: "ok" }, { label: "Amber", value: count("Amber"), tone: "warn" }, { label: "Red", value: count("Red"), tone: "bad" }] },
    sections: sections.length ? sections : [section("No KPIs yet", 0, null)],
    source: "QUBIT KPIs",
  });
  return { html, spec, filenameStem: `qubit-kpis-${card.month}` };
}
