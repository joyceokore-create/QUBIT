"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, RefreshCw, SlidersHorizontal } from "lucide-react";
import { Drawer, DrawerFooter, DrawerFrame, DrawerHeader, DrawerText, FIELD_INPUT } from "@/components/ui/drawer";
import { Banner } from "@/components/ui/panel";
import { Chip } from "@/components/ui/status-pill";
import { readApiError } from "@/lib/form-errors";
import { monthLabel } from "@/lib/iso-month";
import { KPIS, validTarget, type KpiBand, type KpiDef } from "@/lib/kpi-catalogue";
import { CARD, CARD_BG, PRIMARY, QUIET, SECONDARY, THEAD, TROW } from "@/lib/surface";
import { cn } from "@/lib/utils";

/**
 * QA plan C — Reports › KPIs. The month's scorecard in four tables (PM reporting, Delivery,
 * Quality, Governance), each value coloured by its band with the change from last month.
 * Heads and Executives only (the API checks kpi:read); a Head (kpi:manage) also sets the
 * tenant's targets and recomputes. CSV and PDF export the month as shown.
 */

interface Cell {
  value: number | null;
  display: string;
  band: KpiBand | null;
  detail: string;
  delta: number | null;
}
interface Row {
  scopeType: string;
  scopeId: string;
  label: string;
  cells: Record<string, Cell>;
}
interface Card {
  month: string;
  months: string[];
  computedAt: string | null;
  canManage: boolean;
  areas: { area: string; label: string; kpis: KpiDef[]; rows: Row[] }[];
  targets: Record<string, { green: number; amber: number }>;
}

const BAND_TONE: Record<KpiBand, "ok" | "warn" | "bad"> = { Green: "ok", Amber: "warn", Red: "bad" };
const SCOPE_WORD: Record<string, string> = { tenant: "Organisation", portfolio: "Portfolio", person: "PM", project: "Project" };

function deltaText(def: KpiDef, delta: number | null): { text: string; good: boolean } | null {
  if (delta === null || def.unit === "rag" || Math.abs(delta) < 0.05) return null;
  const n = Math.round(Math.abs(delta) * 10) / 10;
  const unit = def.unit === "pct" ? " pts" : def.unit === "days" ? (n === 1 ? " day" : " days") : "";
  return { text: `${delta > 0 ? "▲" : "▼"} ${def.unit === "pct" ? Math.round(Math.abs(delta)) : n}${unit}`, good: def.better === "higher" ? delta > 0 : delta < 0 };
}

export function KpiScorecard({ pdfAvailable, timeZone }: { pdfAvailable: boolean; timeZone: string }) {
  const [card, setCard] = useState<Card | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [targets, setTargets] = useState(false);

  const load = useCallback(async (m: string | null) => {
    setError(null);
    const res = await fetch(`/api/kpis${m ? `?month=${encodeURIComponent(m)}` : ""}`);
    const body = await res.json().catch(() => null);
    if (!res.ok) return setError(readApiError(body, "Couldn't load the KPIs.").message);
    setCard(body.data as Card);
  }, []);
  useEffect(() => {
    void load(month);
  }, [load, month]);

  async function recompute() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/kpis/recompute", { method: "POST" });
    const body = await res.json().catch(() => null);
    setBusy(false);
    if (!res.ok) return setError(readApiError(body, "Couldn't recompute the KPIs.").message);
    void load(month);
  }

  if (!card) return error ? <Banner tone="bad">{error}</Banner> : null;
  const m = card.month;
  const empty = card.areas.every((a) => a.rows.length === 0);
  const updated = card.computedAt ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(card.computedAt)) : null;

  return (
    <div className="flex flex-col gap-5">
      <section className={`${CARD} overflow-hidden`} style={CARD_BG} aria-labelledby="kpi-head">
        <div className="flex flex-wrap items-end justify-between gap-3 px-[18px] py-4">
          <div className="min-w-0">
            <h2 id="kpi-head" className="text-[16px] font-bold text-[var(--ds-ink)]">
              KPIs · {monthLabel(m)}
            </h2>
            <p className="text-[12px] text-[var(--ds-ink3)]">
              Worked out nightly from what people submitted: weekly updates, QA&apos;s report, roll-ups and decisions.
              {updated ? ` Last updated ${updated}.` : ""} Heads and Executives only.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="kpi-month">
              Month
            </label>
            <select id="kpi-month" value={m} onChange={(e) => setMonth(e.target.value)} className={cn(FIELD_INPUT, "w-auto")}>
              {card.months.map((x) => (
                <option key={x} value={x}>
                  {monthLabel(x)}
                </option>
              ))}
            </select>
            <a href={`/api/kpis?month=${m}&format=csv`} className={`${SECONDARY} gap-2`}>
              <Download className="size-3.5" aria-hidden /> CSV
            </a>
            {pdfAvailable && (
              <a href={`/api/kpis?month=${m}&format=pdf`} className={`${SECONDARY} gap-2`}>
                <Download className="size-3.5" aria-hidden /> PDF
              </a>
            )}
            {card.canManage && (
              <>
                <button type="button" className={`${SECONDARY} gap-2`} onClick={() => setTargets(true)}>
                  <SlidersHorizontal className="size-3.5" aria-hidden /> Targets
                </button>
                <button type="button" className={`${PRIMARY} gap-2`} disabled={busy} onClick={() => void recompute()}>
                  {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <RefreshCw className="size-3.5" aria-hidden />} Recompute Now
                </button>
              </>
            )}
          </div>
        </div>
        {error && (
          <div className="px-[18px] pb-3">
            <Banner tone="bad">{error}</Banner>
          </div>
        )}
        {empty && (
          <p className="px-[18px] pb-4 text-[13px] text-[var(--ds-ink2)]">
            No KPIs for {monthLabel(m)} yet. They appear after the nightly run{card.canManage ? ", or press Recompute Now" : ""}.
          </p>
        )}
      </section>

      {card.areas
        .filter((a) => a.rows.length > 0)
        .map((a) => (
          <section key={a.area} className={`${CARD} overflow-hidden`} style={CARD_BG} aria-labelledby={`kpi-${a.area}`}>
            <h3 id={`kpi-${a.area}`} className="px-[18px] pb-2 pt-4 text-[14px] font-bold text-[var(--ds-ink)]">
              {a.label}
            </h3>
            <div className="overflow-x-auto px-[18px] pb-4">
              <table className="w-full min-w-[720px] border-collapse">
                <thead className={THEAD}>
                  <tr>
                    <th>Who / What</th>
                    {a.kpis.map((k) => (
                      <th key={k.code} title={k.help}>
                        {k.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {a.rows.map((r) => (
                    <tr key={`${r.scopeType}:${r.scopeId}`} className={TROW}>
                      <td>
                        <span className="font-semibold text-[var(--ds-ink)]">{r.label}</span>
                        <span className="block text-[11.5px] text-[var(--ds-ink3)]">{SCOPE_WORD[r.scopeType] ?? r.scopeType}</span>
                      </td>
                      {a.kpis.map((k) => {
                        const c = r.cells[k.code];
                        if (!c) return <td key={k.code} className="text-[var(--ds-ink3)]">—</td>;
                        const d = deltaText(k, c.delta);
                        return (
                          <td key={k.code} title={c.detail || undefined} className="tabular-nums">
                            {c.band ? <Chip tone={BAND_TONE[c.band]}>{c.display}</Chip> : <span>{c.display}</span>}
                            {d && <span className={cn("ml-1.5 text-[11.5px]", d.good ? "text-[var(--ds-ok-text)]" : "text-[var(--ds-bad-text)]")}>{d.text}</span>}
                            {c.detail && <span className="block text-[11.5px] text-[var(--ds-ink3)]">{c.detail}</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}

      {card.canManage && (
        <Drawer open={targets} onClose={() => setTargets(false)} wide>
          {targets && (
            <TargetsDrawer
              targets={card.targets}
              onClose={() => setTargets(false)}
              onSaved={() => void load(month)}
            />
          )}
        </Drawer>
      )}
    </div>
  );
}

function TargetsDrawer({ targets, onClose, onSaved }: { targets: Card["targets"]; onClose: () => void; onSaved: () => void }) {
  return (
    <DrawerFrame
      header={<DrawerHeader step="KPIs" title="Targets" subtitle="Where Green and Amber start for each KPI" />}
      footer={
        <DrawerFooter>
          <button type="button" onClick={onClose} className={SECONDARY}>
            Done
          </button>
        </DrawerFooter>
      }
    >
      <DrawerText hint>Higher-is-better KPIs are Green at or above Green, Amber at or above Amber. Lower-is-better KPIs read the other way. Anything else is Red.</DrawerText>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {KPIS.filter((k) => k.unit !== "rag").map((k) => (
          <TargetRow key={k.code} def={k} target={targets[k.code] ?? null} onSaved={onSaved} />
        ))}
      </ul>
    </DrawerFrame>
  );
}

function TargetRow({ def, target, onSaved }: { def: KpiDef; target: { green: number; amber: number } | null; onSaved: () => void }) {
  const [green, setGreen] = useState(String(target?.green ?? def.green));
  const [amber, setAmber] = useState(String(target?.amber ?? def.amber));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save(body: unknown) {
    setBusy(true);
    setError(null);
    setSaved(false);
    const res = await fetch("/api/kpis/targets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const payload = await res.json().catch(() => null);
    setBusy(false);
    if (!res.ok) return setError(readApiError(payload, "Couldn't save the target.").message);
    setSaved(true);
    onSaved();
  }

  function submit() {
    const g = Number(green);
    const a = Number(amber);
    const problem = green.trim() === "" || amber.trim() === "" ? "Enter two numbers, zero or more." : validTarget(def, g, a);
    if (problem) return setError(problem);
    void save({ kpi: def.code, green: g, amber: a });
  }

  function reset() {
    setGreen(String(def.green));
    setAmber(String(def.amber));
    void save({ kpi: def.code, reset: true });
  }

  return (
    <li className="flex flex-col gap-1.5 border-b border-dotted border-[var(--ds-line)] pb-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-[13px] text-[var(--ds-ink)]">{def.label}</b>
        <span className="text-[11.5px] text-[var(--ds-ink3)]">{def.better === "higher" ? "Higher is better" : "Lower is better"}</span>
        {target && <Chip tone="info">Custom</Chip>}
      </div>
      <p className="text-[12px] text-[var(--ds-ink3)]">{def.help}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--ds-ink2)]">
          Green
          <input type="number" min={0} max={def.unit === "pct" ? 100 : undefined} step="any" value={green} onChange={(e) => setGreen(e.target.value)} className={cn(FIELD_INPUT, "w-20")} />
        </label>
        <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--ds-ink2)]">
          Amber
          <input type="number" min={0} max={def.unit === "pct" ? 100 : undefined} step="any" value={amber} onChange={(e) => setAmber(e.target.value)} className={cn(FIELD_INPUT, "w-20")} />
        </label>
        <button type="button" className={SECONDARY} disabled={busy} onClick={submit}>
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : "Save"}
        </button>
        {target && (
          <button type="button" className={QUIET} disabled={busy} onClick={reset}>
            Use Default ({def.green} / {def.amber})
          </button>
        )}
        {saved && <span className="text-[12px] text-[var(--ds-ok-text)]">Saved</span>}
      </div>
      {error && <Banner tone="bad">{error}</Banner>}
    </li>
  );
}
