"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/drawer-dialog";
import { Field } from "@/components/ui/drawer";
import { Banner } from "@/components/ui/panel";
import { SelectField } from "@/components/ui/select-field";
import { useFieldErrors } from "@/components/forms/use-field-errors";
import { readApiError } from "@/lib/form-errors";
import { RecipientsFormSchema } from "@/lib/recipient-schema";
import { PRIMARY, QUIET, SECONDARY } from "@/lib/surface";

/**
 * Milestone D — the Head edits the roll-up distribution list: current rows (remove ×),
 * a person from the executive seats, or an address typed in. The server owns validation
 * and the audit row; this re-fetches after every change so the chips can't drift.
 */

export interface RecipientJson {
  id: string;
  email: string;
  name: string | null;
  userId: string | null;
}

interface Candidate {
  userId: string;
  name: string;
  email: string;
  roles: string[];
}

const INPUT = `h-9 rounded-[8px] border border-[var(--input)] bg-background px-3 text-[13px] text-foreground focus:border-[var(--ds-ink)] focus:ring-1 focus:ring-[var(--ds-ink)] focus:ring-offset-0 focus:outline-none`;

export function RecipientsDialog({ open, onOpenChange, onChange }: { open: boolean; onOpenChange: (o: boolean) => void; onChange: (rows: RecipientJson[]) => void }) {
  const [rows, setRows] = useState<RecipientJson[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [pick, setPick] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // docs/08 § Errors: each add form shows its problem on its own field; Add stays enabled.
  const fe = useFieldErrors({ schema: RecipientsFormSchema, values: { userId: pick, email }, idPrefix: "recipient" });

  const load = async () => {
    const res = await fetch("/api/rollup/recipients");
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      setError(body?.error?.message ?? "Could not load the list.");
      return;
    }
    setRows(body.data.recipients);
    setCandidates(body.data.candidates);
    onChange(body.data.recipients);
  };

  useEffect(() => {
    if (open) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const add = async (payload: { userId?: string; email?: string }) => {
    setError(null);
    if (!fe.validate([payload.userId !== undefined ? "userId" : "email"])) return;
    setBusy(true);
    const res = await fetch("/api/rollup/recipients", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const body = await res.json().catch(() => null);
    setBusy(false);
    if (!res.ok) {
      const { message, fields } = readApiError(body, "Could not add that recipient.");
      if (Object.keys(fields).length > 0) fe.setServerErrors(fields);
      else setError(message);
      return;
    }
    setPick("");
    setEmail("");
    fe.reset();
    await load();
  };

  const remove = async (id: string) => {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/rollup/recipients?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) {
      setError("Could not remove that recipient.");
      return;
    }
    await load();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Roll-Up Recipients</DialogTitle>
          <DialogDescription>Who gets the weekly roll-up when you press Email to executives. The PDF is internal and confidential.</DialogDescription>
        </DialogHeader>

        {error && <Banner tone="bad">{error}</Banner>}
        <ul className="flex flex-col" aria-label="Current recipients">
          {rows.length === 0 && <li className="py-2 text-[12.5px] italic text-[var(--ink5)]">Nobody yet — add the executives below.</li>}
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-2 border-t border-[var(--hair2)] py-2 text-[13px] first:border-0">
              <span className="min-w-0 flex-1 truncate">
                <span className="font-semibold text-[var(--qink)]">{r.name ?? r.email}</span>
                {r.name && <span className="text-[var(--ink4)]"> · {r.email}</span>}
              </span>
              <button type="button" onClick={() => void remove(r.id)} disabled={busy} aria-label={`Remove ${r.name ?? r.email}`} className={`${QUIET} px-1`}>
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>

        <form
          className="flex flex-col gap-2"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void add({ userId: pick });
          }}
        >
          <Field label="Add a Person" htmlFor={fe.idOf("userId")} error={fe.errors.userId}>
          <div className="flex gap-2">
            <SelectField
              {...fe.bind("userId")}
              value={pick}
              onValueChange={setPick}
              className="min-w-0 flex-1"
              options={[
                { value: "", label: candidates.length ? "Choose from the executive seats…" : "Everyone eligible is already listed" },
                ...candidates.map((c) => ({ value: c.userId, label: `${c.name} · ${c.roles.join(", ")}` })),
              ]}
            />
            <button type="submit" disabled={busy} className={SECONDARY}>
              Add
            </button>
          </div>
          </Field>
        </form>

        <form
          className="flex flex-col gap-2"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void add({ email: email.trim() });
          }}
        >
          <Field label="Add an Email Address" htmlFor={fe.idOf("email")} error={fe.errors.email}>
          <div className="flex gap-2">
            <input {...fe.bind("email")} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.example" className={`${INPUT} min-w-0 flex-1`} />
            <button type="submit" disabled={busy} className={PRIMARY}>
              Add
            </button>
          </div>
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}
