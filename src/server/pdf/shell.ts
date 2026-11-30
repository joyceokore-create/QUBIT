import { PRINT_FONT } from "@/server/pdf/brand";
import { formatDate, formatTime, DEFAULT_TIME_ZONE } from "@/lib/dates";
import type { RenderPdfOptions } from "@/server/pdf/render";

/**
 * UX plan D14 — the print shell every template renders into: one "lab report" layout on A4,
 * landscape or portrait. Every document flows (Chromium paginates it) and gets Chromium's
 * footer on every page: source + "as of" on the left, a grey "1 of 2" chip on the right.
 * Neutral greys; the tenant's brand colour is used for the notice outline only; colour
 * otherwise appears only on status words. No external resource of any kind: one inline
 * <style>, system fonts, an inline SVG logo.
 *
 * The blocks that fill a page live in blocks.ts; this file owns escaping, the palette, the
 * page geometry and the document/footer wrappers.
 */

export const esc = (s: string | null | undefined): string =>
  (s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The print palette. Greys for everything structural; the tone colours appear on status
 * words only (U4: always alongside a symbol or a word, never colour alone). */
export const INK = { text: "#231f20", body: "#2b2b2b", muted: "#6b6b6b", faint: "#9f9f9f", rule: "#d9d9d9", hair: "#ececec", panel: "#f3f3f3", thead: "#eceef2" } as const;

export type Tone = "ok" | "warn" | "bad" | "info" | "muted";
export const TONE: Record<Tone, string> = { ok: "#15803d", warn: "#b45309", bad: "#b91c1c", info: "#1d4ed8", muted: "#6b6b6b" };

/** Fills for solid status cells (and the RAG key's squares): TONE, except amber, which is a true
 * amber (designer, 30 Nov 2026: TONE.warn read brown as a large fill). Designer's choice: white
 * text on #d97706 is 3.2:1, under the 4.5:1 AA minimum for this text size. */
export const RAG_FILL: Record<Tone, string> = { ...TONE, warn: "#d97706" };

/** Riverbank red — only the fallback when a tenant's stored brand colour is unusable. */
export const RIVERBANK_RED = "#ED1C24";

/** A tenant brand colour is data, and it lands inside a style attribute: accept only a hex
 * colour so it can never carry extra CSS. */
export function safeColor(c: string | null | undefined, fallback = RIVERBANK_RED): string {
  return c && /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(c) ? c : fallback;
}

export type Orientation = "landscape" | "portrait";

/** A4 margins — the @page rule and Chromium's footer area must agree (render.ts). */
export const PAGE_MARGIN = { top: "12mm", right: "12mm", bottom: "16mm", left: "12mm" };

/** "11 Nov 2026, 14:05" in the tenant's zone. */
export function stamp(d: Date, tz: string = DEFAULT_TIME_ZONE): string {
  return `${formatDate(d, tz)}, ${formatTime(d, tz)}`;
}

/** "Nairobi time" for Africa/Nairobi; any other IANA zone by its city. */
export function zoneLabel(tz: string = DEFAULT_TIME_ZONE): string {
  const city = tz.split("/").pop()?.replace(/_/g, " ");
  return city && city !== tz ? `${city} time` : tz;
}

const css = (orientation: Orientation) => `
  @page { size: A4 ${orientation}; margin: ${PAGE_MARGIN.top} ${PAGE_MARGIN.right} ${PAGE_MARGIN.bottom} ${PAGE_MARGIN.left}; }
  html, body { margin: 0; padding: 0; }
  body { font-family: ${PRINT_FONT}; color: ${INK.text}; font-size: 10.5px; line-height: 1.4; background: #fff;
         -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  /* The browser print view (format=html) has no @page box on screen: give it the same margins
     as the printed page. Print/PDF rendering uses print media, so it is unaffected. */
  @media screen {
    body { padding: ${PAGE_MARGIN.top} ${PAGE_MARGIN.right} ${PAGE_MARGIN.bottom} ${PAGE_MARGIN.left};
           /* On a viewer's machine Inter may be missing and a single-weight Noto Sans would lose
              every bold; system faces (which have bold) come before it. PDFs are rendered in the
              server image, which ships Inter. */
           font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans", sans-serif; }
  }
  * { box-sizing: border-box; }
  /* Browser-print footer (designer, 30 Nov 2026): hidden on screen; when the print view is printed
     from the browser it repeats at the foot of every page, so the classification is on each page.
     Server PDFs use Chromium's footer and hide it (html.pdf, set by render.ts). */
  .pf { display: none; }
  @media print {
    html:not(.pdf) .pf { display: block; position: fixed; left: 0; right: 0; bottom: 0; padding-top: 4px; background: #fff; font-size: 8px; color: ${INK.muted}; }
    html:not(.pdf) .doc { padding-bottom: 18px; }
  }
  p { margin: 0; }
  .doc { display: flex; flex-direction: column; gap: 12px; }

  /* Designer, 30 Nov 2026: a thin brand-coloured rule under the header (colour set inline by
     header()), then one grey details line (date, classification) and, on RAG reports, the key. */
  .hd { display: flex; align-items: flex-end; justify-content: space-between; gap: 24px; padding-bottom: 10px; border-bottom: 2px solid; }
  .meta { display: flex; flex-wrap: wrap; column-gap: 28px; row-gap: 2px; font-size: 10px; color: ${INK.muted}; margin-top: -4px; }
  .key { font-size: 10px; color: ${INK.body}; display: flex; flex-wrap: wrap; align-items: center; column-gap: 12px; row-gap: 2px; }
  .key b { font-weight: 700; color: ${INK.text}; }
  .key .sw { display: inline-block; width: 8px; height: 8px; margin-right: 4px; vertical-align: -0.5px; }
  .hd-l { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .hd-logo { display: inline-block; height: 22px; width: 72px; flex: none; }
  .hd-logo svg { height: 100%; width: 100%; display: block; }
  .hd-bar { width: 1px; align-self: stretch; background: ${INK.rule}; flex: none; }
  .hd-title { font-size: 17px; font-weight: 700; line-height: 1.2; letter-spacing: -.005em; }
  .hd-sub { font-size: 10.5px; color: ${INK.muted}; margin-top: 1px; }
  .hd-r { text-align: right; flex: none; }
  .hd-k { font-size: 9px; font-weight: 600; color: ${INK.muted}; text-transform: uppercase; letter-spacing: .06em; }
  .hd-v { font-size: 11px; font-weight: 600; margin-top: 1px; }

  /* Designer, 12 Nov 2026: a thick brand-coloured rule on the left, the text in the brand colour
     (set inline by notice()), no box. */
  .notice { border: 0; border-left: 4px solid; padding: 5px 0 5px 10px; font-size: 10.5px; font-weight: 600; }
  .notice b { font-weight: 700; }

  .panels { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; break-inside: avoid; }
  .panel { background: ${INK.panel}; border-radius: 6px; padding: 10px 12px; min-width: 0; }
  .panel-t { font-size: 11px; font-weight: 700; color: ${INK.text}; margin-bottom: 6px; }
  /* Label-over-value cells in the summary panels (summaryPanels in blocks.ts). */
  .kvg { display: grid; column-gap: 18px; row-gap: 9px; }
  .kvi { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
  .kvi .k { font-size: 9.5px; color: ${INK.muted}; }
  .kvi .v { font-size: 11px; font-weight: 600; color: ${INK.text}; overflow-wrap: anywhere; }
  /* One-row panels: the information card sizes to its content (up to half the width), the
     summary takes the rest; tighter padding and gaps so each card's values fit on one line. */
  .panels.one-row { display: flex; }
  .panels.one-row .panel { padding: 8px 12px; }
  .panels.one-row .panel:first-child { flex: 0 1 auto; max-width: 50%; }
  .panels.one-row .panel:last-child { flex: 1 1 0; }
  .panels.one-row .kvg { column-gap: 14px; }
  .panels.one-row .kvg { grid-auto-flow: column; grid-auto-columns: max-content; }

  .sec { break-inside: auto; }
  .sec-t { font-size: 11.5px; font-weight: 700; margin: 0 0 5px; break-after: avoid; }
  .none { background: ${INK.panel}; border-radius: 4px; padding: 6px 10px; color: ${INK.muted}; }
  .prose { color: ${INK.body}; line-height: 1.5; }
  .ul { margin: 0; padding-left: 16px; color: ${INK.body}; }
  .ul li { padding: 1px 0; }

  /* Designer, 12 Nov 2026: a soft grey header band with rounded ends and bold dark labels; rows
     separated by muted hairlines (no heavy rule under the header). Separate borders so the band
     can round. */
  .t { width: 100%; border-collapse: separate; border-spacing: 0; }
  .t th { text-align: left; font-size: 9.5px; font-weight: 700; color: ${INK.text}; background: ${INK.thead}; padding: 6px 9px; white-space: nowrap; }
  .t th:first-child { border-radius: 5px 0 0 5px; }
  .t th:last-child { border-radius: 0 5px 5px 0; }
  .t td { padding: 6px 9px; border-bottom: 1px solid ${INK.hair}; vertical-align: top; color: ${INK.body}; overflow-wrap: anywhere; }
  /* Tabular digits only where numbers line up: Inter's tabular figures also widen the hyphen
     ("RBS - 03", "Roll - Up"), so body text keeps proportional figures. */
  .t th.r, .t td.r { text-align: right; font-variant-numeric: tabular-nums; }
  .t td.g { padding-top: 8px; font-size: 9.5px; font-weight: 700; color: ${INK.muted}; text-transform: uppercase; letter-spacing: .06em; border-bottom: 1px solid ${INK.rule}; }
  .t .sub { display: block; font-size: 10px; color: ${INK.muted}; }
  .t .m { font-weight: 700; color: ${INK.text}; }
  /* Designer, 30 Nov 2026: a RAG cell is filled solid in its status colour with the word in
     white bold capitals, centred (ragCell() in blocks.ts). The TONE fills keep white text at
     ≥ 5:1 (lighter ambers/greens fall under 4.5:1). */
  /* Designer, 30 Nov 2026: status as a solid pill (RAG_FILL colour, white bold capitals) inside
     the cell, with "computed" in grey beneath when the PM hasn't confirmed. */
  .t .rag { display: inline-block; padding: 2px 9px; border-radius: 999px; color: #fff; font-size: 10px; font-weight: 700; letter-spacing: .04em; line-height: 1.45; white-space: nowrap; }
  .t .ragw { display: inline-flex; flex-direction: column; align-items: center; }
  .t .rsub { display: block; margin-top: 2px; font-size: 10px; font-weight: 500; color: ${INK.muted}; }
  ${(Object.keys(RAG_FILL) as Tone[]).map((t) => `.t .rag-${t} { background: ${RAG_FILL[t]}; }`).join("\n  ")}
  .t .nil { color: ${INK.faint}; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }

  .st { font-weight: 600; white-space: nowrap; }
  .st .sym { display: inline-block; width: 1.1em; text-align: center; font-family: "Noto Sans Symbols 2", "DejaVu Sans", "Segoe UI Symbol", ${PRINT_FONT}; }
  ${(Object.keys(TONE) as Tone[]).map((t) => `.tone-${t} { color: ${TONE[t]}; }`).join("\n  ")}
`;

/** A flowing A4 document. `printFooter` is the line a browser print (Ctrl/⌘ + P on the print
 * view) repeats at the foot of every page — the server's PDFs carry Chromium's own footer instead
 * and hide this one (render.ts marks the page with `pdf`). */
export function labDocument(title: string, orientation: Orientation, body: string, printFooter?: string): string {
  const pf = printFooter ? `<div class="pf">${esc(printFooter)}</div>` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css(orientation)}</style></head><body><main class="doc">${body}</main>${pf}</body></html>`;
}

/** Chromium's footer is its own document: inline styles, explicit font-size, system fonts,
 * and the text allowed to wrap (min-width 0) so a long footer wraps instead of being shrunk.
 * The font list goes in with single quotes: PRINT_FONT's double quotes ("Noto Sans") used to close
 * the style attribute early, dropping every footer style (Chromium then drew it tiny);
 * and print-color-adjust on the chip or its grey fill is dropped. Chromium fills the
 * pageNumber / totalPages spans per page. */
export function footerTemplate(source: string, asOf: string): string {
  return `<div style="font-family:${PRINT_FONT.replace(/"/g, "'")};font-size:8px;color:${INK.muted};width:100%;padding:0 ${PAGE_MARGIN.left};box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:24px"><span style="flex:1 1 auto;min-width:0">${esc(source)} · As of ${esc(asOf)}</span><span style="flex:none;background:${INK.panel};color:${INK.text};border-radius:999px;padding:2px 9px;font-weight:600;-webkit-print-color-adjust:exact;print-color-adjust:exact"><span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`;
}

export function printSpec(orientation: Orientation, footer: string): RenderPdfOptions {
  return { format: "A4", landscape: orientation === "landscape", footerTemplate: footer, margin: PAGE_MARGIN };
}
