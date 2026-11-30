import "server-only";
import { normaliseStatus, ParseError, FILE_MAX_BYTES, detectFormat, type ReportFormat } from "@/server/status-report/parse";
import type { Rag } from "@/server/health";

/**
 * QA plan B2 — read the monthly QA report. The Riverbank layout (the QA team's PDF) is one
 * page per project: the project's name, "Monthly QA Report | <description> | <Month>", the
 * environment line (SIT / UAT / PROD …), OVERALL STATUS, four dimension ratings (Scope,
 * Schedule, Quality, Stakeholders), four tiles (Total issues, Checks passed / Tests covered,
 * Open issues by severity, Blocked), a coverage-by-area table (last month vs this month),
 * "Focus next month", and three bullet columns (Key achievements, Risks and issues, Plan for
 * next month). It is read by POSITION, label to value, so a wrapped line or a moved tile still
 * reads. Anything else (another layout, a Word file, a scan) is Lumi's (lumi-extract).
 */

export interface QaEnvironment {
  name: string;
  value: string;
}
export interface QaArea {
  area: string;
  lastMonth: string | null;
  thisMonth: string;
}
export type SeverityCounts = Partial<Record<"critical" | "major" | "minor" | "high" | "medium" | "low", number>>;

export interface QaParsedProject {
  page: number;
  project: string;
  description: string;
  environments: QaEnvironment[];
  /** As written ("AMBER", "[TBC]"); `rag` null when QA hasn't rated it. */
  overallRaw: string;
  rag: Rag | null;
  dimensions: { name: string; raw: string; rag: Rag | null }[];
  issues: { total: number | null; raisedText: string; open: number | null; openText: string; severities: SeverityCounts };
  coverage: { label: string; pct: number | null; detail: string };
  blocked: { count: number | null; detail: string };
  areas: QaArea[];
  areasNote: string;
  focusNext: string;
  achievements: string[];
  risks: string[];
  plan: string[];
  warnings: string[];
}

export interface QaParsedReport {
  preparedBy: string | null;
  asAt: string | null;
  projects: QaParsedProject[];
  warnings: string[];
}

export interface PageItem {
  str: string;
  x: number;
  y: number;
  /** Font height (transform[0]). */
  size: number;
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const num = (s: string | undefined): number | null => {
  const m = /-?\d[\d,]*(?:\.\d+)?/.exec(s ?? "");
  return m ? Number(m[0].replace(/,/g, "")) : null;
};
const DIMENSIONS = ["Scope", "Schedule", "Quality", "Stakeholders"];
const COLUMNS = ["KEY ACHIEVEMENTS", "RISKS AND ISSUES", "PLAN FOR NEXT MONTH"] as const;

/** "9 Critical, 14 Major" / "3 High, 3 Medium, 4 Low" / "Bugs: 3 Major" → counts. */
export function severitiesOf(text: string): SeverityCounts {
  const out: SeverityCounts = {};
  for (const m of text.matchAll(/(\d+)\s+(critical|major|minor|high|medium|low)\b/gi)) out[m[2]!.toLowerCase() as keyof SeverityCounts] = Number(m[1]);
  return out;
}

/** One project page, read by position. null when the page isn't a project page. */
export function projectFromPage(items: PageItem[], page: number): QaParsedProject | null {
  const its = items.filter((i) => i.str.trim());
  const overall = its.find((i) => /^OVERALL STATUS\b/i.test(i.str.trim()));
  if (!overall) return null;
  const warnings: string[] = [];
  const title = [...its].sort((a, b) => b.size - a.size || b.y - a.y)[0]!;
  const sub = its.find((i) => /Monthly QA Report\s*\|/i.test(i.str));
  const description = sub ? clean(sub.str.split("|").slice(1, -1).join("|")) : "";

  // Environment line: "KCB environment · SIT: X · UAT: Y · PROD: Z" — same baseline as the label.
  const envLabel = its.find((i) => /environment$/i.test(i.str.trim()));
  const environments = envLabel
    ? its
        .filter((i) => Math.abs(i.y - envLabel.y) <= 3 && i.x > envLabel.x && /:/.test(i.str))
        .sort((a, b) => a.x - b.x)
        .map((i) => ({ name: clean(i.str.split(":")[0]!), value: clean(i.str.split(":").slice(1).join(":")) }))
    : [];

  const overallRaw = clean(overall.str.replace(/^OVERALL STATUS:?/i, ""));
  const rag = normaliseStatus(overallRaw);
  if (!rag) warnings.push(`Overall status "${overallRaw || "blank"}" isn't Green, Amber or Red yet.`);

  // The line under a label: left-aligned with it (tiles) or centred on it (dimension pills).
  const centre = (i: PageItem) => i.x + i.str.length * i.size * 0.25;
  const below = (label: PageItem, maxDy = 28) =>
    its
      .filter((i) => i !== label && i.y < label.y && label.y - i.y <= maxDy && (Math.abs(i.x - label.x) <= 12 || Math.abs(centre(i) - centre(label)) <= 25))
      .sort((a, b) => b.y - a.y || Math.abs(a.x - label.x) - Math.abs(b.x - label.x))[0];
  const above = (label: PageItem) => its.filter((i) => i.y > label.y && i.y - label.y <= 30 && Math.abs(i.x - label.x) <= 30 && i.size >= label.size * 1.5).sort((a, b) => a.y - b.y)[0];

  const dimensions = DIMENSIONS.flatMap((name) => {
    const label = its.find((i) => i.str.trim() === name);
    if (!label) return [];
    const raw = clean(below(label, 22)?.str ?? "");
    return [{ name, raw, rag: normaliseStatus(raw) }];
  });

  const tile = (re: RegExp) => {
    const label = its.find((i) => re.test(i.str.trim()));
    if (!label) return null;
    return { label: clean(label.str), value: clean(above(label)?.str ?? ""), detail: clean(below(label, 24)?.str ?? "") };
  };
  const total = tile(/^Total issues$/i);
  const cov = tile(/^(Checks passed|Tests covered|Test coverage|Pass rate)$/i);
  const open = tile(/^Open issues$/i);
  const blocked = tile(/^Blocked$/i);

  // Coverage by area: rows under the table heading, left of the chart column.
  const areaHead = its.find((i) => /^TEST COVERAGE BY AREA/i.test(i.str.trim()));
  const chartX = Math.min(...its.filter((i) => /^COVERAGE:/i.test(i.str.trim()) || /^Focus next month/i.test(i.str.trim())).map((i) => i.x), Infinity);
  const sectionY = Math.max(...its.filter((i) => COLUMNS.includes(i.str.trim() as (typeof COLUMNS)[number])).map((i) => i.y), -Infinity);
  const areas: QaArea[] = [];
  let areasNote = "";
  if (areaHead) {
    const inTable = its.filter((i) => i.y < areaHead.y && i.y > sectionY && i.x < chartX - 10);
    const colHeads = inTable.filter((i) => /^(Last month|This month|[A-Z][a-z]+ \d{4})$/.test(i.str.trim())).sort((a, b) => a.x - b.x);
    const headY = colHeads[0]?.y ?? areaHead.y;
    const lines = new Map<number, PageItem[]>();
    for (const i of inTable.filter((x) => x.y < headY - 3)) {
      const key = [...lines.keys()].find((k) => Math.abs(k - i.y) <= 3) ?? i.y;
      lines.set(key, [...(lines.get(key) ?? []), i]);
    }
    for (const row of [...lines.entries()].sort(([a], [b]) => b - a).map(([, r]) => r.sort((a, b) => a.x - b.x))) {
      const [label, ...values] = row;
      if (!values.length) {
        areasNote = clean(`${areasNote} ${label!.str}`);
        continue;
      }
      const colOf = (x: number) => colHeads.reduce((best, h, idx) => (Math.abs(h.x - x) < Math.abs(colHeads[best]!.x - x) ? idx : best), 0);
      const byCol: string[] = new Array(Math.max(colHeads.length, 1)).fill("");
      for (const v of values) byCol[colHeads.length ? colOf(v.x) : 0] = clean(v.str);
      areas.push(colHeads.length >= 2 ? { area: clean(label!.str), lastMonth: byCol[0] || null, thisMonth: byCol[1] ?? "" } : { area: clean(label!.str), lastMonth: null, thisMonth: byCol[0] ?? "" });
    }
  }

  // Focus next month: the label, then every line of its column down to the bullet sections.
  const focus = its.find((i) => /^Focus next month/i.test(i.str.trim()));
  const focusNext = focus
    ? clean(
        its
          .filter((i) => i !== focus && i.x >= focus.x - 5 && i.y <= focus.y + 3 && i.y > sectionY)
          .sort((a, b) => b.y - a.y || a.x - b.x)
          .map((i) => i.str)
          .join(" "),
      )
    : "";

  // The three bullet columns: a bullet starts with "•"; a line without one continues the bullet above.
  const heads = COLUMNS.map((t) => its.find((i) => i.str.trim() === t)).filter((h): h is PageItem => Boolean(h)).sort((a, b) => a.x - b.x);
  const bullets = (head: PageItem | undefined) => {
    if (!head) return [];
    const next = heads.find((h) => h.x > head.x);
    const out: string[] = [];
    for (const i of its.filter((x) => x.y < head.y && x.x >= head.x - 5 && (!next || x.x < next.x - 5)).sort((a, b) => b.y - a.y || a.x - b.x)) {
      const t = i.str.trim();
      if (t.startsWith("•")) out.push(clean(t.slice(1)));
      else if (out.length) out[out.length - 1] = clean(`${out[out.length - 1]} ${t}`);
    }
    return out;
  };
  const byTitle = (t: (typeof COLUMNS)[number]) => heads.find((h) => h.str.trim() === t);

  const openText = open?.detail ?? "";
  return {
    page,
    project: clean(title.str),
    description,
    environments,
    overallRaw,
    rag,
    dimensions,
    issues: { total: num(total?.value), raisedText: total?.detail ?? "", open: num(open?.value), openText, severities: severitiesOf(openText) },
    coverage: { label: cov?.label ?? "", pct: num(cov?.value), detail: cov?.detail ?? "" },
    blocked: { count: num(blocked?.value), detail: blocked?.detail ?? "" },
    areas,
    areasNote,
    focusNext,
    achievements: bullets(byTitle("KEY ACHIEVEMENTS")),
    risks: bullets(byTitle("RISKS AND ISSUES")),
    plan: bullets(byTitle("PLAN FOR NEXT MONTH")),
    warnings,
  };
}

/** The cover page's "Prepared by <name>, <role> · As at <date>". */
export function coverOf(items: PageItem[]): { preparedBy: string | null; asAt: string | null } {
  const line = items.map((i) => i.str).find((s) => /prepared by/i.test(s)) ?? "";
  const by = /prepared by\s+([^,·]+)/i.exec(line)?.[1];
  const at = /as at\s+(.+)$/i.exec(line)?.[1];
  return { preparedBy: by ? clean(by) : null, asAt: at ? clean(at) : null };
}

async function pdfPages(buf: Buffer): Promise<PageItem[][]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true });
  const doc = await task.promise;
  const pages: PageItem[][] = [];
  for (let p = 1; p <= Math.min(doc.numPages, 60); p++) {
    const content = await (await doc.getPage(p)).getTextContent();
    pages.push(
      content.items.flatMap((raw) => {
        if (!("str" in raw)) return [];
        const tx = raw.transform as number[];
        return [{ str: raw.str, x: tx[4]!, y: tx[5]!, size: Math.abs(tx[0]!) }];
      }),
    );
  }
  await task.destroy();
  return pages;
}

/**
 * Read the monthly QA report by its layout. Answers what the rules could read; no projects
 * (another layout, a Word file, a scan) leaves it to Lumi.
 */
export async function readQaReport(buf: Buffer, fileName: string): Promise<QaParsedReport & { format: ReportFormat }> {
  if (buf.length > FILE_MAX_BYTES) throw new ParseError("The file is larger than 5 MB.");
  const format = detectFormat(fileName, buf);
  if (format !== "pdf") return { format, preparedBy: null, asAt: null, projects: [], warnings: [] };
  const pages = await pdfPages(buf);
  const projects = pages.flatMap((items, i) => projectFromPage(items, i + 1) ?? []);
  const cover = pages[0] ? coverOf(pages[0]) : { preparedBy: null, asAt: null };
  const warnings = projects.length ? [] : ["No project pages in the QA report's layout were found."];
  return { format, ...cover, projects, warnings };
}
