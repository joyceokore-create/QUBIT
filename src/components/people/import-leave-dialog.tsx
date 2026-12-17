"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FileUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/drawer";
import { DialogTrigger } from "@/components/ui/drawer-dialog";
import { AdminFormDialog } from "@/components/admin/admin-form-dialog";
import { readApiError } from "@/lib/form-errors";

/**
 * The HR leave export, from the People page: a CSV of `email,type,start,end[,ref]` posted to
 * POST /api/absences/import (docs/16 §5, mode 2). Rows land as source=import; a row with the
 * same ref updates in place, so re-importing a corrected export is safe. Unknown people and
 * unreadable rows are listed, never dropped silently. Same gate as Record Leave.
 */

interface ImportResult {
  created: number;
  updated: number;
  unknownPeople: string[];
  rejected: { line: number; reason: string }[];
}

const MAX_BYTES = 1024 * 1024;

export function ImportLeaveDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setError(null);
    setResult(null);
  }, [open]);

  async function submit() {
    setError(null);
    if (!file) return setError("Choose the CSV file to import.");
    if (file.size > MAX_BYTES) return setError("The file is over 1 MB. Export only the leave rows.");
    setBusy(true);
    try {
      const res = await fetch("/api/absences/import", { method: "POST", headers: { "Content-Type": "text/csv" }, body: await file.text() });
      const payload = await res.json().catch(() => null);
      if (!res.ok) return setError(readApiError(payload, "Could not import the file.").message);
      setResult(payload as ImportResult);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminFormDialog
      open={open}
      onOpenChange={setOpen}
      title="Import Leave"
      description="A CSV from the HR system, one row per absence: email, type (Leave, Sick, Training or Other), first day, last day, and an optional reference."
      error={error}
      busy={busy}
      submitLabel={result ? "Import Another" : "Import"}
      busyLabel="Importing…"
      onSubmit={submit}
      trigger={
        <DialogTrigger render={<Button variant="outline" />}>
          <FileUp /> Import Leave
        </DialogTrigger>
      }
    >
      <Field label="CSV File" htmlFor="import-leave-file" hint="e.g. jane@example.invalid,Leave,2026-12-24,2027-01-02,HR-1042">
        <Input
          id="import-leave-file"
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setResult(null);
          }}
        />
      </Field>
      {result && (
        <div className="flex flex-col gap-1.5 text-[13px] text-[var(--ds-ink2)]" role="status">
          <p className="font-semibold text-[var(--ds-ink)]">
            {result.created} added, {result.updated} updated.
          </p>
          {result.unknownPeople.length > 0 && (
            <p>
              Not in QUBIT ({result.unknownPeople.length}): {result.unknownPeople.slice(0, 10).join(", ")}
              {result.unknownPeople.length > 10 ? "…" : ""}
            </p>
          )}
          {result.rejected.length > 0 && (
            <ul className="m-0 list-disc pl-4">
              {result.rejected.slice(0, 10).map((r) => (
                <li key={r.line}>
                  Line {r.line}: {r.reason}
                </li>
              ))}
              {result.rejected.length > 10 && <li>and {result.rejected.length - 10} more</li>}
            </ul>
          )}
        </div>
      )}
    </AdminFormDialog>
  );
}
