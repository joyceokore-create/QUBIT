"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { Drawer, DrawerFooter, DrawerFrame, DrawerHeader, DrawerSection, DrawerText, FieldError, FIELD_INPUT, Kv } from "@/components/ui/drawer";
import { Banner } from "@/components/ui/panel";
import { SelectField } from "@/components/ui/select-field";
import { Chip, HealthPill } from "@/components/ui/status-pill";
import { readApiError } from "@/lib/form-errors";
import { monthLabel } from "@/lib/iso-month";
import { CARD, CARD_BG, FOCUS, PRIMARY, SECONDARY } from "@/lib/surface";
import { cn } from "@/lib/utils";

/**
 * QA plan B2 — Reports › Quality › Monthly QA Report. QA's confirmed view of every project for
 * a month (status, Schedule, environments, open issues, coverage, blocked, focus next month).
 * The Head of QA uploads the month's report here: QUBIT reads it (the QA team's PDF by its
 * layout; anything else with Lumi), matches each page to a project, QA checks and confirms.
 */

type Rag = "Green" | "Amber" | "Red";
interface QaRow {
  projectId: string;
  code: string;
  name: string;
  qaRag: Rag | null;
  qaRagRaw: string;
  dimensions: { name: string; raw: string; rag: Rag | null }[];
  environments: { name: string; value: string }[];
  issues: { total: number | null; open: number | null; openText: string };
  coverage: { label: string; pct: number | null; detail: string };
  blocked: { count: number | null; detail: string };
  focusNext: string;
  pmRag: Rag | null;
  openConflicts: number;
}
interface MonthView {
  month: string;
  canUpload: boolean;
  report: { fileName: string; preparedBy: string | null; asAt: string | null; confirmedAt: string | null; extractor: string } | null;
  rows: QaRow[];
}
interface PreviewProject {
  page: number;
  project: string;
  description: string;
  rag: Rag | null;
  overallRaw: string;
  dimensions: { name: string; raw: string; rag: Rag | null }[];
  environments: { name: string; value: string }[];
  issues: { total: number | null; raisedText: string; open: number | null; openText: string; severities: Record<string, number> };
  coverage: { label: string; pct: number | null; detail: string };
  blocked: { count: number | null; detail: string };
  areas: { area: string; lastMonth: string | null; thisMonth: string }[];
  areasNote: string;
  focusNext: string;
  achievements: string[];
  risks: string[];
  plan: string[];
  warnings: string[];
  match: { projectId: string | null; confidence: "exact" | "suggested" | "none" };
}
interface Preview {
  qaReportId: string;
  month: string;
  fileName: string;
  preparedBy: string | null;
  asAt: string | null;
  extractor: "rules" | "lumi";
  projects: PreviewProject[];
  options: { id: string; code: string; name: string }[];
  warnings: string[];
}

const SKIP = "skip";

export function MonthlyQa({ currentMonth, lumiReader }: { currentMonth: string; lumiReader: boolean }) {
  const [month, setMonth] = useState(currentMonth);
  const [view, setView] = useState<MonthView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [onlyDiffs, setOnlyDiffs] = useState(false);

  const load = useCallback(async (m: string) => {
    setError(null);
    const res = await fetch(`/api/qa-reports?month=${encodeURIComponent(m)}`);
    const body = await res.json().catch(() => null);
    if (!res.ok) return setError(readApiError(body, "Couldn't load the QA report.").message);
    setView(body.data as MonthView);
  }, []);
  useEffect(() => {
    void load(month);
  }, [load, month]);

  const all = view?.rows ?? [];
  const rows = onlyDiffs ? all.filter((r) => r.openConflicts > 0) : all;
  const diffs = all.filter((r) => r.openConflicts > 0).length;
  return (
    <section className={`${CARD} overflow-hidden`} style={CARD_BG} aria-labelledby="monthly-qa">
      <div className="flex flex-wrap items-end justify-between gap-3 px-[18px] pb-2 pt-4">
        <div className="min-w-0">
          <h2 id="monthly-qa" className="text-[16px] font-bold text-[var(--ds-ink)]">
            Monthly QA Report · {monthLabel(month)}
          </h2>
          <p className="text-[12px] text-[var(--ds-ink3)]">
            {view?.report
              ? `${view.report.fileName}${view.report.preparedBy ? ` · prepared by ${view.report.preparedBy}` : ""}${view.report.asAt ? ` · as at ${view.report.asAt}` : ""}${view.report.extractor === "lumi" ? " · read by Lumi AI" : ""}`
              : "No QA report confirmed for this month yet."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {diffs > 0 && (
            <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--ds-ink2)]">
              <input type="checkbox" checked={onlyDiffs} onChange={(e) => setOnlyDiffs(e.target.checked)} />
              Differences with PMs only ({diffs})
            </label>
          )}
          <label className="sr-only" htmlFor="qa-month">
            Month
          </label>
          <input id="qa-month" type="month" max={currentMonth} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className={cn(FIELD_INPUT, "w-auto")} />
          {view?.canUpload && (
            <button type="button" className={`${PRIMARY} gap-2`} onClick={() => setDrawer(true)}>
              <Upload className="size-3.5" aria-hidden /> Upload QA Report
            </button>
          )}
        </div>
      </div>
      {error && (
        <div className="px-[18px] pb-3">
          <Banner tone="bad">{error}</Banner>
        </div>
      )}
      {rows.length > 0 && (
        <div className="overflow-x-auto px-[18px] pb-4">
          <table className="w-full min-w-[960px] border-collapse text-left text-[12.5px]">
            <thead className="text-[11.5px] text-[var(--ds-ink3)]">
              <tr className="border-b border-[var(--ds-line)]">
                {["Project", "QA status", "PM status", "Schedule", "Environments", "Open issues", "Coverage", "Blocked", "Focus next month"].map((h) => (
                  <th key={h} className="py-2 pr-3 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const schedule = r.dimensions.find((d) => d.name === "Schedule");
                return (
                  <tr key={r.projectId} className="border-b border-dotted border-[var(--ds-line)] align-top last:border-b-0">
                    <td className="py-2 pr-3">
                      <a href={`/projects/${r.projectId}`} className="font-semibold text-[var(--ds-ink)] hover:underline">
                        {r.name}
                      </a>
                      <span className="block text-[11.5px] text-[var(--ds-ink3)]">{r.code}</span>
                    </td>
                    <td className="py-2 pr-3">{r.qaRag ? <HealthPill value={r.qaRag} /> : <Chip tone="muted">{r.qaRagRaw || "Not rated"}</Chip>}</td>
                    <td className="py-2 pr-3">
                      {r.pmRag ? <HealthPill value={r.pmRag} /> : <span className="text-[var(--ds-ink3)]">No update</span>}
                      {r.openConflicts > 0 && (
                        <a href={`/projects/${r.projectId}?tab=Delivery`} className="mt-1 block">
                          <Chip tone="bad">{r.openConflicts === 1 ? "1 difference" : `${r.openConflicts} differences`}</Chip>
                        </a>
                      )}
                    </td>
                    <td className="py-2 pr-3">{schedule?.rag ? <HealthPill value={schedule.rag} /> : <span className="text-[var(--ds-ink3)]">{schedule?.raw || "—"}</span>}</td>
                    <td className="py-2 pr-3 text-[var(--ds-ink2)]">{r.environments.map((e) => `${e.name}: ${e.value}`).join(" · ") || "—"}</td>
                    <td className="py-2 pr-3 tabular-nums">
                      {r.issues.open ?? "—"}
                      {r.issues.openText && <span className="block text-[11.5px] text-[var(--ds-ink3)]">{r.issues.openText}</span>}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {r.coverage.pct === null ? "—" : `${r.coverage.pct}%`}
                      {r.coverage.detail && <span className="block text-[11.5px] text-[var(--ds-ink3)]">{r.coverage.detail}</span>}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {r.blocked.count ?? "—"}
                      {r.blocked.detail && <span className="block text-[11.5px] text-[var(--ds-ink3)]">{r.blocked.detail}</span>}
                    </td>
                    <td className="py-2 pr-3 text-[var(--ds-ink2)]">{r.focusNext || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Drawer open={drawer} onClose={() => setDrawer(false)} wide>
        {drawer && (
          <QaUploadDrawer
            month={month}
            lumiReader={lumiReader}
            onClose={() => setDrawer(false)}
            onConfirmed={(m) => {
              setDrawer(false);
              if (m === month) void load(m);
              else setMonth(m);
            }}
          />
        )}
      </Drawer>
    </section>
  );
}

function QaUploadDrawer({ month, lumiReader, onClose, onConfirmed }: { month: string; lumiReader: boolean; onClose: () => void; onConfirmed: (month: string) => void }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [withLumi, setWithLumi] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  /** page → project id, or SKIP. */
  const [placed, setPlaced] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);

  async function read(f: File | undefined) {
    if (!f) return;
    setReading(f.name);
    setFileError(null);
    const fd = new FormData();
    fd.append("file", f);
    fd.append("month", month);
    if (withLumi) fd.append("reader", "lumi");
    const res = await fetch("/api/qa-reports/preview", { method: "POST", body: fd });
    const body = await res.json().catch(() => null);
    setReading(null);
    if (fileInput.current) fileInput.current.value = "";
    if (!res.ok) return setFileError(readApiError(body, "The file could not be read.").message);
    const p = body.data as Preview;
    setPreview(p);
    setPlaced(Object.fromEntries(p.projects.map((x) => [x.page, x.match.projectId ?? ""])));
  }

  const projects = preview?.projects ?? [];
  const chosen = projects.filter((p) => placed[p.page] && placed[p.page] !== SKIP);
  const unplaced = projects.filter((p) => !placed[p.page]).length;
  const dupes = chosen.length !== new Set(chosen.map((p) => placed[p.page])).size;

  async function confirm() {
    if (!preview) return;
    if (!chosen.length) return setError("Place at least one project, or choose another file.");
    if (dupes) return setError("Two pages are placed on the same project — skip one.");
    setSaving(true);
    setError(null);
    const res = await fetch("/api/qa-reports/confirm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        qaReportId: preview.qaReportId,
        projects: chosen.map((p) => ({
          projectId: placed[p.page],
          description: p.description,
          rag: p.rag,
          overallRaw: p.overallRaw,
          dimensions: p.dimensions.filter((d) => ["Scope", "Schedule", "Quality", "Stakeholders"].includes(d.name)),
          environments: p.environments,
          issues: p.issues,
          coverage: p.coverage,
          blocked: p.blocked,
          areas: p.areas,
          areasNote: p.areasNote,
          focusNext: p.focusNext,
          achievements: p.achievements,
          risks: p.risks,
          plan: p.plan,
        })),
      }),
    });
    const body = await res.json().catch(() => null);
    setSaving(false);
    if (!res.ok) return setError(readApiError(body, "Couldn't confirm the QA report.").message);
    onConfirmed(preview.month);
  }

  const input = <input ref={fileInput} type="file" accept=".pdf,.docx,.xlsx,.pptx" className="sr-only" aria-label="QA report file" onChange={(e) => void read(e.target.files?.[0])} />;

  if (!preview) {
    return (
      <DrawerFrame
        header={<DrawerHeader step="QA Report" title="Upload the Monthly QA Report" subtitle={monthLabel(month)} />}
        footer={
          <DrawerFooter>
            <button type="button" onClick={onClose} className={SECONDARY}>
              Cancel
            </button>
          </DrawerFooter>
        }
      >
        <DrawerText>QUBIT reads each project&apos;s page: overall status, Scope, Schedule, Quality and Stakeholders, environments, issues, coverage, blocked items, the focus for next month, risks and plan. You check each project before it&apos;s saved.</DrawerText>
        {input}
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          disabled={reading !== null}
          className={cn("flex flex-col items-center gap-2 rounded-[var(--ds-radius-kv)] border border-dashed border-[var(--ds-line)] bg-[var(--ds-surface2)] px-4 py-8 text-center transition-colors hover:border-[var(--ds-brand)] disabled:cursor-not-allowed disabled:opacity-60", FOCUS)}
        >
          {reading ? <Loader2 className="size-5 animate-spin text-[var(--ds-ink3)]" aria-hidden /> : <Upload className="size-5 text-[var(--ds-ink3)]" aria-hidden />}
          <span className="text-[13px] font-semibold text-[var(--ds-ink)]">{reading ? `Reading ${reading}${withLumi ? " with Lumi" : ""}…` : "Choose a File"}</span>
          <span className="text-[12px] text-[var(--ds-ink3)]">The QA team&apos;s PDF (one page per project), or Word, Excel or PowerPoint</span>
        </button>
        {fileError && <FieldError>{fileError}</FieldError>}
        {lumiReader && (
          <label className="flex items-start gap-2 text-[13px] text-[var(--ds-ink)]">
            <input type="checkbox" checked={withLumi} onChange={(e) => setWithLumi(e.target.checked)} disabled={reading !== null} className="mt-0.5" />
            <span>
              Read with Lumi AI
              <span className="block text-[12px] text-[var(--ds-ink3)]">For another layout or a scan. QUBIT already asks Lumi when it can&apos;t read the file itself.</span>
            </span>
          </label>
        )}
      </DrawerFrame>
    );
  }

  return (
    <DrawerFrame
      header={<DrawerHeader step="QA Report" title={preview.fileName} subtitle={`${monthLabel(preview.month)} · ${projects.length} ${projects.length === 1 ? "project" : "projects"} read${preview.extractor === "lumi" ? " by Lumi AI" : ""}${unplaced ? ` · ${unplaced} to place` : ""}`} />}
      footer={
        <DrawerFooter note={`${chosen.length} of ${projects.length} placed`}>
          <button type="button" onClick={onClose} className={SECONDARY}>
            Cancel
          </button>
          <button type="button" onClick={() => void confirm()} disabled={saving} className={`${PRIMARY} gap-2`}>
            {saving && <Loader2 className="size-3.5 animate-spin" aria-hidden />} Confirm QA Report
          </button>
        </DrawerFooter>
      }
    >
      {error && <Banner tone="bad">{error}</Banner>}
      {(preview.preparedBy || preview.asAt) && (
        <Kv
          rows={[
            ...(preview.preparedBy ? ([["Prepared by", preview.preparedBy]] as [string, string][]) : []),
            ...(preview.asAt ? ([["As at", preview.asAt]] as [string, string][]) : []),
          ]}
        />
      )}
      {preview.warnings.length > 0 && <Banner tone="warn">{preview.warnings.join(" · ")}</Banner>}
      <DrawerSection title="Projects in the Report">
        <ul className="m-0 flex list-none flex-col p-0">
          {projects.map((p) => (
            <li key={p.page} className="flex flex-col gap-1.5 border-b border-dotted border-[var(--ds-line)] py-2.5 last:border-b-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <b className="block text-[13px] font-semibold text-[var(--ds-ink)]">{p.project}</b>
                  <span className="text-[12px] text-[var(--ds-ink3)]">{[p.description, p.environments.map((e) => `${e.name}: ${e.value}`).join(" · ")].filter(Boolean).join(" · ")}</span>
                </div>
                {p.rag ? <HealthPill value={p.rag} className="flex-none" /> : <Chip tone="muted">{p.overallRaw || "Not rated"}</Chip>}
              </div>
              <span className="text-[12px] text-[var(--ds-ink2)]">
                {[
                  p.dimensions.map((d) => `${d.name} ${d.rag ?? d.raw}`).join(" · "),
                  p.issues.open !== null ? `${p.issues.open} open${p.issues.openText ? ` (${p.issues.openText})` : ""}` : "",
                  p.coverage.pct !== null ? `${p.coverage.label || "Coverage"} ${p.coverage.pct}%` : "",
                  p.blocked.count !== null ? `${p.blocked.count} blocked` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {p.warnings.map((w) => (
                <span key={w} className="text-[12px] text-[var(--ds-warn-text)]">
                  {w}
                </span>
              ))}
              <label className="flex items-center gap-2 text-[12px] text-[var(--ds-ink3)]">
                Project
                <SelectField
                  size="sm"
                  className="w-auto"
                  value={placed[p.page] ?? ""}
                  onValueChange={(v) => setPlaced((x) => ({ ...x, [p.page]: v }))}
                  options={[
                    { value: "", label: "Choose a project…" },
                    ...preview.options.map((o) => ({ value: o.id, label: `${o.code} · ${o.name}` })),
                    { value: SKIP, label: "Leave out" },
                  ]}
                />
                {p.match.confidence === "suggested" && placed[p.page] === p.match.projectId && <Chip tone="warn">Suggested — check it</Chip>}
              </label>
            </li>
          ))}
        </ul>
      </DrawerSection>
    </DrawerFrame>
  );
}
