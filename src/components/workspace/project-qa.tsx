"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Panel, Banner } from "@/components/ui/panel";
import { Chip, HealthPill } from "@/components/ui/status-pill";
import { FIELD_TEXTAREA } from "@/components/ui/drawer";
import { readApiError } from "@/lib/form-errors";
import { monthLabel } from "@/lib/iso-month";
import { PRIMARY, QUIET, SECONDARY } from "@/lib/surface";
import { cn } from "@/lib/utils";

/**
 * QA plan B4 — the project's Delivery tab: QA's monthly view next to what the PM reported,
 * and where they differ. The project's PM answers each difference (explain, or agree with QA);
 * the Head or Head of QA closes it. Hidden until QA has reported on the project.
 */

interface Conflict {
  id: string;
  kind: string;
  qaValue: string;
  pmValue: string;
  detail: string;
  state: "open" | "explained" | "agreed" | "closed";
  pmResponse: string | null;
  closeNote: string | null;
  canRespond: boolean;
  canClose: boolean;
}
interface View {
  month: string;
  months: string[];
  qa: {
    qaRag: string | null;
    qaRagRaw: string;
    description: string;
    dimensions: { name: string; raw: string; rag: string | null }[];
    environments: { name: string; value: string }[];
    issues: { total: number | null; raisedText: string; open: number | null; openText: string };
    coverage: { label: string; pct: number | null; detail: string };
    blocked: { count: number | null; detail: string };
    areas: { area: string; lastMonth: string | null; thisMonth: string }[];
    focusNext: string;
    risks: string[];
    plan: string[];
  } | null;
  pm: { rag: string | null; isoWeek: string | null; narrative: string | null; gates: { name: string; state: string }[] };
  conflicts: Conflict[];
}

const KIND: Record<string, string> = { rag: "Overall status", schedule: "Schedule", environment: "Testing stage", critical_issues: "Critical issues" };
const STATE: Record<Conflict["state"], { label: string; tone: "bad" | "warn" | "ok" | "muted" }> = {
  open: { label: "Waiting on the PM", tone: "bad" },
  explained: { label: "PM explained", tone: "warn" },
  agreed: { label: "PM agrees with QA", tone: "ok" },
  closed: { label: "Closed", tone: "muted" },
};
const GATE_WORD: Record<string, string> = { Done: "Done", InProgress: "In progress", NotStarted: "Not started", Blocked: "Blocked" };

export function ProjectQa({ projectId }: { projectId: string }) {
  const [view, setView] = useState<View | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (month?: string) => {
      const res = await fetch(`/api/projects/${projectId}/qa${month ? `?month=${month}` : ""}`);
      const body = await res.json().catch(() => null);
      if (!res.ok) return setError(readApiError(body, "Couldn't load QA's report.").message);
      setView(body.data as View | null);
    },
    [projectId],
  );
  useEffect(() => {
    void load();
  }, [load]);

  if (!view) return null;
  const qa = view.qa;
  const open = view.conflicts.filter((c) => c.state !== "closed").length;
  return (
    <Panel
      title={`QA · ${monthLabel(view.month)}`}
      labelledBy="ws-qa"
      action={
        <div className="flex items-center gap-2">
          {open > 0 && <Chip tone="bad">{open === 1 ? "1 difference with QA" : `${open} differences with QA`}</Chip>}
          {view.months.length > 1 && (
            <select aria-label="QA month" value={view.month} onChange={(e) => void load(e.target.value)} className="rounded-[var(--ds-radius-control)] border border-[var(--ds-line)] bg-[var(--ds-card)] px-2 py-1 text-[12px]">
              {view.months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
          )}
        </div>
      }
    >
      {error && <Banner tone="bad">{error}</Banner>}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="flex flex-col gap-1.5">
          <h3 className="text-[12.5px] font-semibold text-[var(--ds-ink3)]">PM reported</h3>
          <div className="flex items-center gap-2">
            {view.pm.rag ? <HealthPill value={view.pm.rag} /> : <Chip tone="muted">No update this month</Chip>}
            {view.pm.isoWeek && <span className="text-[12px] text-[var(--ds-ink3)]">Week {view.pm.isoWeek.split("-W")[1]}</span>}
          </div>
          {view.pm.narrative && <p className="text-[13px] text-[var(--ds-ink)]">“{view.pm.narrative}”</p>}
          {view.pm.gates.length > 0 && (
            <p className="text-[12px] text-[var(--ds-ink2)]">
              {view.pm.gates
                .filter((g) => /sit|uat|live|prod/i.test(g.name))
                .map((g) => `${g.name}: ${GATE_WORD[g.state] ?? g.state}`)
                .join(" · ") || "No testing gates on the track."}
            </p>
          )}
        </section>
        <section className="flex flex-col gap-1.5">
          <h3 className="text-[12.5px] font-semibold text-[var(--ds-ink3)]">QA reported</h3>
          {qa && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {qa.qaRag ? <HealthPill value={qa.qaRag} /> : <Chip tone="muted">{qa.qaRagRaw || "Not rated"}</Chip>}
                {qa.dimensions.map((d) => (
                  <span key={d.name} className="text-[12px] text-[var(--ds-ink2)]">
                    {d.name} <b>{d.rag ?? d.raw}</b>
                  </span>
                ))}
              </div>
              {qa.environments.length > 0 && <p className="text-[12px] text-[var(--ds-ink2)]">{qa.environments.map((e) => `${e.name}: ${e.value}`).join(" · ")}</p>}
              <p className="text-[12px] text-[var(--ds-ink2)]">
                {[
                  qa.issues.open !== null ? `${qa.issues.open} open issues${qa.issues.openText ? ` (${qa.issues.openText})` : ""}` : "",
                  qa.coverage.pct !== null ? `${qa.coverage.label || "Coverage"} ${qa.coverage.pct}%` : "",
                  qa.blocked.count ? `${qa.blocked.count} blocked${qa.blocked.detail ? ` (${qa.blocked.detail})` : ""}` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {qa.focusNext && <p className="text-[13px] text-[var(--ds-ink)]">Next month: {qa.focusNext}</p>}
              {qa.risks.length > 0 && (
                <ul className="m-0 list-disc pl-4 text-[12.5px] text-[var(--ds-ink2)]">
                  {qa.risks.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      </div>
      {view.conflicts.length > 0 && (
        <ul className="m-0 mt-3 flex list-none flex-col gap-2 border-t border-[var(--ds-line)] p-0 pt-3">
          {view.conflicts.map((c) => (
            <ConflictRow key={c.id} c={c} onDone={() => void load(view.month)} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function ConflictRow({ c, onDone }: { c: Conflict; onDone: () => void }) {
  const [mode, setMode] = useState<"explain" | "close" | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = STATE[c.state];

  async function post(path: string, body: unknown) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/qa-conflicts/${c.id}/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const payload = await res.json().catch(() => null);
    setBusy(false);
    if (!res.ok) return setError(readApiError(payload, "Couldn't save that.").message);
    setMode(null);
    setNote("");
    onDone();
  }

  return (
    <li className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-[13px] text-[var(--ds-ink)]">{KIND[c.kind] ?? c.kind}</b>
        <span className="text-[12.5px] text-[var(--ds-ink2)]">
          QA: {c.qaValue} · PM: {c.pmValue}
        </span>
        <Chip tone={s.tone}>{s.label}</Chip>
      </div>
      <p className="text-[12.5px] text-[var(--ds-ink3)]">{c.detail}</p>
      {c.pmResponse && <p className="text-[12.5px] text-[var(--ds-ink)]">PM: “{c.pmResponse}”</p>}
      {c.state === "closed" && c.closeNote && <p className="text-[12.5px] text-[var(--ds-ink3)]">Closed: {c.closeNote}</p>}
      {error && <Banner tone="bad">{error}</Banner>}
      {mode ? (
        <div className="flex flex-col gap-2">
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            maxLength={mode === "explain" ? 1000 : 500}
            aria-label={mode === "explain" ? "Why the PM's report differs" : "Closing note"}
            placeholder={mode === "explain" ? "Why your report differs from QA's (at least 10 characters)" : "Optional note, e.g. agreed at the QA review"}
            className={cn(FIELD_TEXTAREA, "resize-y")}
          />
          <div className="flex gap-2">
            <button type="button" disabled={busy} className={`${PRIMARY} gap-2`} onClick={() => void (mode === "explain" ? post("respond", { action: "explain", note }) : post("close", { note }))}>
              {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden />} {mode === "explain" ? "Send Explanation" : "Close"}
            </button>
            <button type="button" className={SECONDARY} onClick={() => setMode(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        (c.canRespond || c.canClose) && (
          <div className="flex flex-wrap gap-2">
            {c.canRespond && (
              <>
                <button type="button" className={SECONDARY} onClick={() => setMode("explain")}>
                  Explain
                </button>
                <button type="button" className={SECONDARY} disabled={busy} onClick={() => void post("respond", { action: "agree" })}>
                  Agree with QA
                </button>
              </>
            )}
            {c.canClose && (
              <button type="button" className={QUIET} onClick={() => setMode("close")}>
                Close
              </button>
            )}
          </div>
        )
      )}
    </li>
  );
}
