"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogTrigger } from "@/components/ui/drawer-dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/drawer";
import { useFieldErrors } from "@/components/forms/use-field-errors";
import { NewProgrammeFormSchema } from "@/lib/portfolio-schema";
import { AdminFormDialog } from "@/components/admin/admin-form-dialog";
import { useAdminMutation } from "@/components/admin/use-admin-mutation";
import { Chip } from "@/components/wizard/wizard-shell";

// M-P1b (docs/26 §5.2) — programme creation is deliberately ONE card: it exists to
// group. If you're reaching for more fields here, the thing you want is a project.
// M-W1a: opened from the programmes INDEX it has no fixed parent — pass `portfolios`
// and the dialog grows a parent select instead.
export function NewProgrammeDialog({
  portfolioId,
  portfolios,
}: {
  portfolioId?: string;
  portfolios?: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Exploring");
  const [parentId, setParentId] = useState(portfolioId ?? "");
  const { busy, error, setError, mutate } = useAdminMutation();

  // docs/08 § Errors: Name and the parent portfolio show their problems on the field.
  const fe = useFieldErrors({ schema: NewProgrammeFormSchema, values: { name, portfolioId: parentId }, idPrefix: "pg", paths: { portfolioId: "portfolioId" } });

  async function submit() {
    setError(null);
    if (!fe.validate()) return;
    await mutate(
      "/api/programmes",
      "POST",
      { name: name.trim(), portfolioId: parentId, category },
      {
        fallback: "Could not create the programme.",
        onFieldErrors: (fields) => fe.setServerErrors(fields, ["portfolioId", "name"]),
        onSuccess: () => {
          fe.reset();
          setOpen(false);
          setName("");
          setCategory("Exploring");
        },
      },
    );
  }

  return (
    <AdminFormDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) {
          setError(null);
          fe.reset();
        }
      }}
      title="New Programme"
      description="A grouping inside this portfolio — it inherits the portfolio's markets and report recipients."
      error={error}
      busy={busy}
      submitLabel="Create Programme"
      onSubmit={submit}
      trigger={
        <DialogTrigger render={<Button variant="outline" size="sm" />}>
          <Plus /> New Programme
        </DialogTrigger>
      }
    >
      <div className="flex flex-col gap-3">
        {portfolios && (
          <Field label="Parent Portfolio" htmlFor={fe.idOf("portfolioId")} error={fe.errors.portfolioId}>
            <select
              {...fe.bind("portfolioId")}
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
              className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm aria-invalid:border-[var(--ds-bad)]"
            >
              <option value="">— pick —</option>
              {portfolios.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Name" htmlFor={fe.idOf("name")} error={fe.errors.name}>
          <Input placeholder="e.g. Core Banking Modernisation" {...fe.bind("name")} required value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <div>
          <span className="text-[11px] font-semibold tracking-[0.6px] text-[var(--ink4)] uppercase">Category</span>
          <div className="mt-2">
            {["Approved", "Exploring", "Shelved"].map((c) => (
              <Chip key={c} on={category === c} onClick={() => setCategory(c)}>
                {c}
              </Chip>
            ))}
          </div>
        </div>
      </div>
    </AdminFormDialog>
  );
}
