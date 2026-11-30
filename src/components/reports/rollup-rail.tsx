"use client";

import { useState } from "react";
import { RollupFormSchema } from "@/lib/workspace-schema";
import { readApiError } from "@/lib/form-errors";
import { FieldError } from "@/components/ui/drawer";
import { useFieldErrors } from "@/components/forms/use-field-errors";
import { useRouter } from "next/navigation";
import { Check, Download, FileText, Loader2, Presentation, Send, Sparkles } from "lucide-react";
import { LocalTime } from "@/components/reports/local-time";
import { ReportEmailButton } from "@/components/reports/report-email-button";
import { RecipientsDialog, type RecipientJson } from "@/components/reports/recipients-dialog";
import { CARD, CARD_BG, FIELD_INVALID, PRIMARY, QUIET, SECONDARY, ragChipStyle, ragFill } from "@/lib/surface";

/**
 * Milestone B — the Head's roll-up rail: the week's spread, the one line for the
 * executive, Approve (which assembles the rows live and freezes them — there is no
 * separate build step), then the CSV. The UNSENT_CHECKINS handshake is the one the old
 * RollupStrip had: a legacy confirmed-but-unsent row asks for an explicit "approve anyway".
 * Milestone D adds the Approved footer: Email to executives (the recipients list, editable
 * by the Head), Download PDF (the portfolio digest) and the CSV.
 */

export interface RollupJson {
  status: "Draft" | "Approved" | "None";
  narrative: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  total: number;
  ragCounts: { green: number; amber: number; red: number; computed: number };
  emailedAt: string | null;
  emailedCount: number;
}

export interface RailExportProps {
  recipients: RecipientJson[];
  canEditRecipients: boolean;
  emailEnabled: boolean;
  pdfAvailable: boolean;
  /** A Teams channel is connected and the viewer is the Head: approval posts there, and they can post again. */
  teamsConnected?: boolean;
}

export function RollupRail({
  isoWeek,
  isCurrent,
  canApprove,
  rollup,
  exports,
}: {
  isoWeek: string;
  isCurrent: boolean;
  canApprove: boolean;
  rollup: RollupJson;
  exports: RailExportProps;
}) {
  const router = useRouter();
  const [recipients, setRecipients] = useState(exports.recipients);
  const [editing, setEditing] = useState(false);
  const [narrative, setNarrative] = useState(rollup.narrative ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [teamsNote, setTeamsNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [posting, setPosting] = useState(false);

  const postToTeams = async () => {
    setPosting(true);
    setTeamsNote(null);
    const res = await fetch("/api/rollup/teams", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ week: isoWeek }) });
    const payload = await res.json().catch(() => null);
    setPosting(false);
    setTeamsNote(res.ok ? { tone: "ok", text: "Posted to Teams." } : { tone: "bad", text: payload?.data?.error ?? payload?.error?.message ?? "Couldn't post to Teams." });
  };
  const [needsAck, setNeedsAck] = useState(false);
  // Plan Phase 4: the drafted summary pre-fills the line; the previous text stays undoable.
  const [drafting, setDrafting] = useState(false);
  const [draftNote, setDraftNote] = useState<string | null>(null);
  const [beforeDraft, setBeforeDraft] = useState<string | null>(null);
  // docs/08 § Errors: the line's problem shows on the field; Approve stays enabled except while sending.
  const fe = useFieldErrors({ schema: RollupFormSchema, values: { narrative }, idPrefix: "rollup" });
  const n = isoWeek.split("-W")[1];
  const approved = rollup.status === "Approved";
  const c = rollup.ragCounts;
  const sum = c.green + c.amber + c.red || 1;

  const approve = async () => {
    setError(null);
    if (!fe.validate()) return;
    setBusy(true);
    const res = await fetch("/api/rollup/approve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ narrative: narrative.trim(), acknowledgeUnsent: needsAck }),
    });
    setBusy(false);
    if (res.ok) {
      setNeedsAck(false);
      const done = (await res.json().catch(() => null)) as { teams?: { posted: boolean; error: string | null } | null } | null;
      if (done?.teams) setTeamsNote(done.teams.posted ? { tone: "ok", text: "Posted to Teams." } : { tone: "bad", text: `Approved, but not posted to Teams: ${done.teams.error ?? "unknown error"}` });
      router.refresh();
      return;
    }
    const payload = await res.json().catch(() => null);
    const err = payload?.error;
    if (err?.code === "UNSENT_CHECKINS") setNeedsAck(true);
    const { message, fields } = readApiError(payload, "Could not approve. Try again.");
    if (fields.narrative) fe.setServerErrors({ narrative: fields.narrative });
    else setError(message);
  };

  const draft = async () => {
    setError(null);
    setDrafting(true);
    const res = await fetch("/api/rollup/summary", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ week: isoWeek }) });
    setDrafting(false);
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      setError(readApiError(payload, "Could not draft the summary. Try again.").message);
      return;
    }
    const { text, engine, via, reason } = payload.data as { text: string; engine: "ai" | "rules"; via?: "lumi" | "local"; reason?: "off" | "cap" | "failed" | "rejected" };
    setBeforeDraft(narrative);
    setNarrative(text);
    const why = reason === "cap" ? " (today's AI limit is used)" : reason === "failed" ? " (the AI didn't answer)" : reason === "rejected" ? " (the AI's draft didn't pass the checks)" : "";
    setDraftNote(engine === "ai" ? `Drafted by ${via === "lumi" ? "Lumi AI" : "Q"} from this week's updates. Check it, then edit before you approve.` : `Drafted from this week's updates${why}. Edit before you approve.`);
  };

  return (
    <section className={`${CARD} overflow-hidden`} style={CARD_BG} aria-labelledby="rollup-rail">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--hair2)] p-[14px_16px]">
        <h2 id="rollup-rail" className="whitespace-nowrap text-[15px] font-semibold text-[var(--qink)]">
          Week {n} roll-up
        </h2>
        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold" style={ragChipStyle(approved ? "Green" : "Amber")}>
          {approved && <Check className="size-3" aria-hidden />}
          {approved ? "Approved" : "Draft"}
        </span>
      </div>
      <div className="flex flex-col gap-3.5 p-[14px_16px]">
        <div className="flex flex-col gap-1.5">
          <div className="flex h-2.5 overflow-hidden rounded-full bg-[var(--wash2)]" role="img" aria-label={`${c.green} green, ${c.amber} amber, ${c.red} red`}>
            <span style={{ width: `${(c.green / sum) * 100}%`, ...ragFill("Green") }} />
            <span style={{ width: `${(c.amber / sum) * 100}%`, ...ragFill("Amber") }} />
            <span style={{ width: `${(c.red / sum) * 100}%`, ...ragFill("Red") }} />
          </div>
          <div className="flex flex-wrap gap-3 text-[12px] text-[var(--ink3)]">
            <span>
              <b className="text-[var(--qink)]">{c.green}</b> Green
            </span>
            <span>
              <b className="text-[var(--qink)]">{c.amber}</b> Amber
            </span>
            <span>
              <b className="text-[var(--qink)]">{c.red}</b> Red
            </span>
            <span className="ml-auto text-[var(--ink4)]">{c.computed} computed</span>
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label htmlFor={fe.idOf("narrative")} className="block text-[11.5px] font-semibold text-[var(--ink4)]">
              The week in one line, for the executive
            </label>
            {!approved && canApprove && (
              <button type="button" onClick={() => void draft()} disabled={drafting || busy} className={`${QUIET} inline-flex items-center gap-1`}>
                {drafting ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Sparkles className="size-3" aria-hidden />}
                {drafting ? "Drafting…" : "Draft Summary"}
              </button>
            )}
          </div>
          {approved || !canApprove ? (
            <>
              {rollup.narrative ? (
                <blockquote className="whitespace-pre-line text-[13.5px] leading-[1.5] text-[var(--qink)]">“{rollup.narrative}”</blockquote>
              ) : (
                <p className="text-[12.5px] italic text-[var(--ink5)]">No narrative</p>
              )}
              {approved && (
                <p className="mt-1.5 text-[12px] text-[var(--ink4)]">
                  Signed by {rollup.approvedByName ?? "the Head"}
                  {rollup.approvedAt && (
                    <>
                      {" "}
                      · <LocalTime iso={rollup.approvedAt} format="date-time" />
                    </>
                  )}
                </p>
              )}
              {!approved && !isCurrent && <p className="mt-1.5 text-[12px] text-[var(--ink4)]">Not approved — the week closed without a signed roll-up.</p>}
            </>
          ) : (
            <>
              <textarea placeholder="What the executive should know this week"
                {...fe.bind("narrative")}
                rows={narrative.includes("\n") ? 7 : 3}
                maxLength={1000}
                value={narrative}
                onChange={(e) => setNarrative(e.target.value)}
                className={`w-full resize-none rounded-[8px] border border-[var(--input)] bg-background px-3 py-2.5 text-[13px] leading-[1.5] text-foreground focus:border-[var(--ds-ink)] focus:ring-1 focus:ring-[var(--ds-ink)] focus:ring-offset-0 focus:outline-none ${FIELD_INVALID}`}
              />
              {fe.errors.narrative && (
                <div className="mt-1.5">
                  <FieldError id={`${fe.idOf("narrative")}-error`}>{fe.errors.narrative}</FieldError>
                </div>
              )}
              {draftNote && (
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[12px] text-[var(--ink4)]">
                  {draftNote}
                  {beforeDraft !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        setNarrative(beforeDraft);
                        setBeforeDraft(null);
                        setDraftNote(null);
                      }}
                      className={QUIET}
                    >
                      Undo
                    </button>
                  )}
                </p>
              )}
            </>
          )}
        </div>

        {approved ? (
          <div className="flex flex-col gap-2.5">
            {exports.teamsConnected && (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => void postToTeams()} disabled={posting} className={`${SECONDARY} gap-2`}>
                  {posting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Send className="size-3.5" aria-hidden />} Post to Teams
                </button>
                {teamsNote && <span className={`text-[12px] ${teamsNote.tone === "ok" ? "text-[var(--ds-ok-text)]" : "text-[var(--ds-bad-text)]"}`}>{teamsNote.text}</span>}
              </div>
            )}
            {exports.canEditRecipients && (
              <ReportEmailButton
                request={{ template: "digest", week: isoWeek }}
                what={`the Week ${n} PDF`}
                recipients={recipients.length}
                emailEnabled={exports.emailEnabled}
                pdfAvailable={exports.pdfAvailable}
                initial={{ emailedAt: rollup.emailedAt, count: rollup.emailedCount }}
                onSent={() => router.refresh()}
              />
            )}
            <div className="flex flex-wrap gap-2">
              {exports.pdfAvailable ? (
                <a href={`/api/reports/export?template=digest&week=${isoWeek}`} download className={`${SECONDARY} flex-1 justify-center gap-2`}>
                  <FileText className="size-3.5" aria-hidden /> Download PDF
                </a>
              ) : (
                <a href={`/api/reports/export?template=digest&week=${isoWeek}&format=html`} target="_blank" rel="noreferrer" className={`${SECONDARY} flex-1 justify-center gap-2`} title="PDF rendering isn't available here — print this view instead">
                  <FileText className="size-3.5" aria-hidden /> Print view
                </a>
              )}
              <a href={`/api/reports/export?template=digest&week=${isoWeek}&format=pptx`} download className={`${SECONDARY} gap-2`} title="The roll-up as a PowerPoint deck">
                <Presentation className="size-3.5" aria-hidden /> PowerPoint
              </a>
              <a href={`/api/rollup/export?week=${isoWeek}`} download className={`${SECONDARY} gap-2`}>
                <Download className="size-3.5" aria-hidden /> CSV
              </a>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <ul className="flex flex-wrap items-center gap-1.5" aria-label="Roll-up recipients">
                {recipients.length === 0 && <li className="text-[11.5px] italic text-[var(--ink5)]">No recipients yet</li>}
                {recipients.slice(0, 3).map((r) => (
                  <li key={r.id} className="rounded-full bg-[var(--wash2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink3)]" title={r.email}>
                    {r.name ?? r.email}
                  </li>
                ))}
                {recipients.length > 3 && <li className="rounded-full bg-[var(--wash2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink4)]">+{recipients.length - 3}</li>}
              </ul>
              {exports.canEditRecipients && (
                <button type="button" onClick={() => setEditing(true)} className={QUIET}>
                  Edit recipients
                </button>
              )}
            </div>
            {exports.canEditRecipients && <RecipientsDialog open={editing} onOpenChange={setEditing} onChange={setRecipients} />}
          </div>
        ) : canApprove ? (
          <div className="flex flex-col gap-2">
            <button type="button" onClick={() => void approve()} disabled={busy} className={`${PRIMARY} w-full justify-center`}>
              {busy ? "Approving…" : needsAck ? "Approve anyway (include unsent)" : "Approve roll-up"}
            </button>
            <p className="text-center text-[12px] text-[var(--ink4)]">
              Freezes the {rollup.total} lines above as this week&apos;s record. Missing projects go in as computed status.
            </p>
          </div>
        ) : (
          !isCurrent && (
            <div className="flex flex-wrap gap-2">
              <a href={`/api/reports/export?template=digest&week=${isoWeek}${exports.pdfAvailable ? "" : "&format=html"}`} {...(exports.pdfAvailable ? { download: true } : { target: "_blank", rel: "noreferrer" })} className={`${SECONDARY} flex-1 justify-center gap-2`}>
                <FileText className="size-3.5" aria-hidden /> {exports.pdfAvailable ? "Download PDF" : "Print view"}
              </a>
              <a href={`/api/reports/export?template=digest&week=${isoWeek}&format=pptx`} download className={`${SECONDARY} gap-2`} title="The roll-up as a PowerPoint deck">
                <Presentation className="size-3.5" aria-hidden /> PowerPoint
              </a>
              <a href={`/api/rollup/export?week=${isoWeek}`} download className={`${SECONDARY} gap-2`}>
                <Download className="size-3.5" aria-hidden /> CSV
              </a>
            </div>
          )
        )}
        {error && (
          <p role="alert" className="text-[11px] text-[var(--bad)]">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
