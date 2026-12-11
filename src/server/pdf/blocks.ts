import { QUBIT_LOGO_SVG } from "@/server/pdf/brand";
import { esc, footerTemplate, labDocument, printSpec, RAG_FILL, safeColor, stamp, zoneLabel, type Orientation, type Tone } from "@/server/pdf/shell";
import { healthKey, healthWord, statusBadge, type HealthKey } from "@/lib/status-words";
import { toTitleCase } from "@/lib/title-case";
import type { RenderPdfOptions } from "@/server/pdf/render";

/**
 * UX plan D14 — the building blocks of the "lab report" PDF layout. Every template is the
 * same sequence, assembled by labReport():
 *
 *   header → notice → summary panels → counted sections → (Chromium) footer
 *
 * Pure functions: text in, markup out. Every string parameter is TEXT and is escaped here;
 * the only way to pass markup into a block is a `RawHtml` made by another block (raw()),
 * so a person's text can never be interpolated unescaped.
 */

/** Markup produced by a block — passes through a table cell or status value unescaped.
 * `td` is a class for the table cell holding it (e.g. a solid RAG fill); ignored elsewhere. */
export interface RawHtml {
  readonly html: string;
  readonly td?: string;
}
export const raw = (html: string): RawHtml => ({ html });
const isRaw = (v: unknown): v is RawHtml => typeof v === "object" && v !== null && "html" in v;

/** A table cell / panel value: text (escaped), a number, a block's markup, or empty (—). */
export type Cell = string | number | RawHtml | null | undefined;

function cell(v: Cell): string {
  if (v === null || v === undefined || v === "") return `<span class="nil">—</span>`;
  if (isRaw(v)) return v.html;
  return esc(String(v));
}

// ── Status words (U4: always a symbol and a word, never colour alone) ──────────────────

export type MarkerKind = "done" | "warn" | "progress" | "todo";

export const MARKER: Record<MarkerKind, { sym: string; word: string; tone: Tone }> = {
  done: { sym: "✓", word: "Done", tone: "ok" },
  warn: { sym: "!", word: "Needs attention", tone: "warn" },
  progress: { sym: "◐", word: "In progress", tone: "info" },
  todo: { sym: "–", word: "Not started", tone: "muted" },
};

/** ✓ Done / ! Missing / ◐ In progress / – Not started — the word defaults per kind. */
export function statusMarker(kind: MarkerKind, word?: string): RawHtml {
  const m = MARKER[kind];
  return raw(`<span class="st tone-${m.tone}"><span class="sym" aria-hidden="true">${m.sym}</span>${esc(word ?? m.word)}</span>`);
}

const HEALTH_TONE: Record<HealthKey, Tone> = { ok: "ok", warn: "warn", bad: "bad" };

/** Any RAG-ish value → "On track" / "At risk" / "Off track" as a coloured word; unknown or
 * unrated → grey "Not rated". */
export function health(value: string | null | undefined): RawHtml {
  const k = healthKey(value);
  return toneWord(healthWord(value), k ? HEALTH_TONE[k] : "muted");
}

const RAG_WORD: Record<HealthKey, string> = { ok: "Green", warn: "Amber", bad: "Red" };

/** A RAG table cell filled solid in its colour with GREEN / AMBER / RED in white (unrated →
 * grey NOT RATED), plus an optional small second line ("computed"). Tables only — the panels
 * keep health()'s coloured words. */
export function ragCell(value: string | null | undefined, sub?: string | null): RawHtml {
  const k = healthKey(value);
  const word = k ? RAG_WORD[k] : "Not rated";
  const p = `<span class="rag rag-${k ? HEALTH_TONE[k] : "muted"}">${esc(word.toUpperCase())}</span>`;
  // The second line centres under the pill (designer, 30 Nov 2026).
  return raw(sub ? `<span class="ragw">${p}<span class="rsub">${esc(sub)}</span></span>` : p);
}

/** "RAG key: ■ Green (on track) ■ Amber (at risk) ■ Red (off track)" in QUBIT's meanings, so
 * the key agrees with the Status panel on the same page. `notRated` adds the grey square. */
export function ragKey(notRated = false): string {
  const items: [Tone, string][] = [["ok", "Green (on track)"], ["warn", "Amber (at risk)"], ["bad", "Red (off track)"], ...(notRated ? ([["muted", "Not rated"]] as [Tone, string][]) : [])];
  return `<div class="key"><b>RAG key:</b>${items.map(([t, w]) => `<span><span class="sw" style="background:${RAG_FILL[t]}"></span>${esc(w)}</span>`).join("")}</div>`;
}

export function toneWord(word: string, tone: Tone): RawHtml {
  return raw(`<span class="st tone-${tone}">${esc(word)}</span>`);
}

/** Enum words that are statuses fill their table cell solid in the docs/08 status colour with
 * the word in white bold capitals — the same cell as the roll-up's RAG column (designer, 30 Nov
 * 2026): ON TRACK green, AT RISK amber, OFF TRACK red, PLANNING blue, finished green, IN
 * PROGRESS blue, BLOCKED amber, NOT STARTED / CANCELLED grey (statusBadge in lib/status-words,
 * shared with the in-app preview's soft chips). Anything else stays plain text. Used by the data
 * table, whose columns are only known at run time. */
export function statusCell(value: string): Cell {
  const b = statusBadge(value);
  return b ? raw(`<span class="rag rag-${b.tone}">${esc(b.word.toUpperCase())}</span>`) : value;
}

// ── Blocks ─────────────────────────────────────────────────────────────────────────────

/** QUBIT logo │ title (+ optional subtitle), over a thin rule in the tenant's brand colour. */
export function header(title: string, brandColor: string, subtitle?: string | null): string {
  return `<header class="hd" style="border-bottom-color:${safeColor(brandColor)}"><div class="hd-l"><span class="hd-logo">${QUBIT_LOGO_SVG}</span><span class="hd-bar"></span><div style="min-width:0"><div class="hd-title">${esc(title)}</div>${
    subtitle ? `<div class="hd-sub">${esc(toTitleCase(subtitle))}</div>` : ""
  }</div></div></header>`;
}

/** The classification every report carries: page 1's details line and every page's footer. */
export const CLASSIFICATION = "Internal and Confidential";

/** The grey details line under the header: "Date: 30 November 2026   Classification: Internal and Confidential". */
export function details(date: Date, timeZone: string): string {
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone }).format(date);
  return `<div class="meta"><span>Date: ${esc(day)}</span><span>Classification: ${CLASSIFICATION}</span></div>`;
}

export interface Notice {
  /** "attention" leads with a bold label ("Needs a decision:"); "confidential" is the default line. */
  kind: "attention" | "confidential";
  text: string;
  label?: string;
}

export const confidential = (tenantName: string): Notice => ({ kind: "confidential", text: `Confidential — for ${tenantName} internal use.` });

/** One line in a thin brand-coloured outline. */
export function notice(n: Notice, brandColor: string): string {
  return `<div class="notice" role="note" style="border-color:${safeColor(brandColor)};color:${safeColor(brandColor)}">${n.label ? `<b>${esc(n.label)}</b> ` : ""}${esc(n.text)}</div>`;
}

export interface StatusItem {
  label: string;
  value: Cell;
  /** Colours a plain-text value (e.g. a count); block markup carries its own colour. */
  tone?: Tone;
}

/** Status grid columns: the items always fill two rows (4 → 2 × 2, 5–6 → 3 × 2, 7–8 → 4 × 2). */
export const statusColumns = (n: number): number => Math.min(4, Math.max(1, Math.ceil(n / 2)));

/** Information columns: like the status grid, at least two rows, at most three columns
 * (2 values → stacked in one column; 6 → 3 × 2; 8 → 3 columns). */
export const infoColumns = (n: number): number => Math.min(3, Math.max(1, Math.ceil(n / 2)));

/** Two grey panels side by side, each a grid of label-over-value cells (designer, 30 Nov 2026 —
 * the key/value list ran long and left a wide empty gap): information in up to three columns on
 * the left, the status counts or words in two rows on the right. */
export function summaryPanels(info: { title: string; rows: [string, Cell][] }, status: { title: string; items: StatusItem[] }, opts: { oneRow?: boolean } = {}): string {
  const rows = info.rows.map(([k, v]) => `<div class="kvi"><span class="k">${esc(toTitleCase(k))}</span><span class="v">${cell(v)}</span></div>`).join("");
  const items = status.items
    .map((s) => {
      const v = s.tone && !isRaw(s.value) ? `<span class="st tone-${s.tone}">${cell(s.value)}</span>` : cell(s.value);
      return `<div class="kvi"><span class="k">${esc(toTitleCase(s.label))}</span><span class="v">${v}</span></div>`;
    })
    .join("");
  // oneRow (custom reports, designer 30 Nov 2026): every value on one line in each card, the
  // information card only as wide as it needs and the summary taking the rest (CSS: .one-row).
  const grid = (n: number) => (opts.oneRow ? `class="kvg"` : `class="kvg" style="grid-template-columns:repeat(${n},minmax(0,1fr))"`);
  const infoCols = infoColumns(info.rows.length);
  const statusCols = statusColumns(status.items.length);
  return `<div class="panels${opts.oneRow ? " one-row" : ""}"><div class="panel"><div class="panel-t">${esc(toTitleCase(info.title))}</div><div ${grid(infoCols)}>${rows}</div></div><div class="panel"><div class="panel-t">${esc(toTitleCase(status.title))}</div><div ${grid(statusCols)}>${items}</div></div></div>`;
}

/** "Name (N)" + body, or a grey "None" box when the section is empty. `count: null` is a
 * prose section (no count); its body is still replaced by "None" when absent. */
export function section(title: string, count: number | null, body: string | null, opts: { name?: boolean } = {}): string {
  const empty = body === null || count === 0;
  // Headings are labels (Title Case, UX fidelity D-F2b); `name: true` keeps a record's own name
  // (a portfolio, a project) exactly as written.
  return `<section class="sec"><h2 class="sec-t">${esc(opts.name ? title : toTitleCase(title))}${count === null ? "" : ` (${count})`}</h2>${empty ? `<div class="none">None</div>` : body}</section>`;
}

export interface Column {
  label: string;
  width?: string;
  align?: "right";
}

/** A row of cells, or a group heading row (e.g. a portfolio) spanning the table. */
export type Row = Cell[] | { group: string };

/** A plain table: rules only, no fills; colour only on status words inside the cells. */
export function table(columns: Column[], rows: Row[]): string {
  const cls = (c: Column | undefined, v?: Cell) => {
    const names = [c?.align === "right" ? "r" : "", isRaw(v) && v.td ? v.td : ""].filter(Boolean).join(" ");
    return names ? ` class="${esc(names)}"` : "";
  };
  const head = columns.map((c) => `<th${cls(c)}${c.width ? ` style="width:${esc(c.width)}"` : ""}>${esc(toTitleCase(c.label))}</th>`).join("");
  const body = rows
    .map((r) =>
      Array.isArray(r)
        ? `<tr>${r.map((v, i) => `<td${cls(columns[i], v)}>${cell(v)}</td>`).join("")}</tr>`
        : `<tr><td class="g" colspan="${columns.length}">${esc(r.group)}</td></tr>`,
    )
    .join("");
  return `<table class="t"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

/** A primary line with a grey second line beneath it, for one table cell. `bold` sets the
 * primary line bold (a project name, a stage), as in the RAG table layout. */
export function stacked(main: string, sub: string | null | undefined, opts: { bold?: boolean } = {}): RawHtml {
  const m = opts.bold ? `<span class="m">${esc(main)}</span>` : esc(main);
  return raw(`${m}${sub ? `<span class="sub">${esc(sub)}</span>` : ""}`);
}

export function bullets(items: string[]): string {
  return `<ul class="ul">${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`;
}

export function prose(text: string): string {
  return `<p class="prose">${esc(text)}</p>`;
}

/** Multi-line prose (the Head's managerial summary): one paragraph per line, so its
 * labelled lines stay apart instead of running together. */
export function proseLines(text: string): string {
  return text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map(prose)
    .join("");
}

/** The footer as Chromium draws it on every page: source + "as of" (tenant time) left, page chip right. */
export function footer(source: string, asOf: Date, timeZone: string): string {
  return footerTemplate(source, `${stamp(asOf, timeZone)} ${zoneLabel(timeZone)}`);
}

// ── The one layout ─────────────────────────────────────────────────────────────────────

export interface LabReport {
  /** The document <title>. */
  docTitle: string;
  orientation: Orientation;
  tenantName: string;
  brandColor: string;
  timeZone: string;
  title: string;
  subtitle?: string | null;
  generatedAt: Date;
  /** The single thing that needs attention (shown under the details line), or null. */
  attention: Notice | null;
  /** Show the RAG key under the details line (reports whose tables carry RAG cells). */
  ragKey?: { notRated?: boolean } | null;
  info: { title: string; rows: [string, Cell][] };
  status: { title: string; items: StatusItem[] };
  /** Lay the summary panels out on one line each (custom reports). */
  panelsOneRow?: boolean;
  /** Pre-rendered section() blocks, in order. */
  sections: string[];
  /** Left footer line, before "As of …". */
  source: string;
}

/** Header → details line (date, classification) → RAG key → attention notice → panels →
 * sections, plus the footer spec. The classification is in the details line on page 1 and leads
 * the footer on every page (designer, 30 Nov 2026), so there is no separate notice. */
export function labReport(r: LabReport): { html: string; spec: RenderPdfOptions } {
  const body = [
    header(r.title, r.brandColor, r.subtitle),
    details(r.generatedAt, r.timeZone),
    r.ragKey ? ragKey(r.ragKey.notRated) : "",
    r.attention ? notice(r.attention, r.brandColor) : "",
    summaryPanels(r.info, r.status, { oneRow: r.panelsOneRow }),
    ...r.sections,
  ].join("");
  const source = `${CLASSIFICATION} · ${r.source}`;
  return { html: labDocument(r.docTitle, r.orientation, body, source), spec: printSpec(r.orientation, footer(source, r.generatedAt, r.timeZone)) };
}
