"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Pencil } from "lucide-react";
import { SECONDARY } from "@/lib/surface";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/drawer";
import { Banner } from "@/components/ui/panel";
import { useFieldErrors } from "@/components/forms/use-field-errors";
import { readApiError } from "@/lib/form-errors";
import { EditProjectFormSchema } from "@/lib/project-schema";
import { StatusDot } from "@/components/status-dot";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/drawer-dialog";

// DM1.73 — shared enums; the old hardcoded ["Low","Medium","High","Critical"] list
// silently discarded whole saves when the server enum rejected the priority.
import { PROJECT_PRIORITIES, PROJECT_STATUSES } from "@/lib/project-enums";

const PRIORITIES = PROJECT_PRIORITIES;
const STATUSES = PROJECT_STATUSES;

interface EditableProject {
  id: string;
  name: string;
  description: string | null;
  status: string;
  priority: string;
  dueDate: string | null;
  budget: string | null;
  client: string | null;
  objective: string | null;
  mission: string | null;
  businessOwner: string | null;
  startDate: string | null;
}

interface EditProjectDialogProps {
  project: EditableProject;
  onUpdated: () => void;
}

export function EditProjectDialog({ project, onUpdated }: EditProjectDialogProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? "");
  const [status, setStatus] = useState(project.status);
  const [priority, setPriority] = useState(project.priority);
  const [dueDate, setDueDate] = useState(project.dueDate ? project.dueDate.slice(0, 10) : "");
  const [startDate, setStartDate] = useState(project.startDate ? project.startDate.slice(0, 10) : "");
  const [budget, setBudget] = useState(project.budget ?? "");
  const [client, setClient] = useState(project.client ?? "");
  const [businessOwner, setBusinessOwner] = useState(project.businessOwner ?? "");
  const [objective, setObjective] = useState(project.objective ?? "");
  const [mission, setMission] = useState(project.mission ?? "");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // docs/08 § Errors: Name and the date pair show their problems on the field; Save stays enabled.
  const fe = useFieldErrors({ schema: EditProjectFormSchema, values: { name, startDate, dueDate }, idPrefix: "edit-project" });

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!fe.validate()) return;
    setLoading(true);

    const res = await fetch(`/api/projects/${project.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        description: description || null,
        status,
        priority,
        dueDate: dueDate ? new Date(dueDate).toISOString() : null,
        startDate: startDate ? new Date(startDate).toISOString() : null,
        budget: budget || null,
        client: client || null,
        businessOwner: businessOwner || null,
        objective: objective || null,
        mission: mission || null,
      }),
    });
    setLoading(false);

    if (!res.ok) {
      const { message, fields } = readApiError(await res.json().catch(() => null), "Could not update the project.");
      const { _: root, ...onFields } = fields;
      if (Object.keys(onFields).length > 0) {
        fe.setServerErrors(onFields, ["name", "startDate", "dueDate"]);
        if (root) setError(root);
      } else setError(message);
      return;
    }

    setOpen(false);
    onUpdated();
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setError(null); fe.reset(); } }}>
      {/* Designer, 30 Nov 2026: a labelled secondary button, like Request to Join. */}
      <DialogTrigger render={<button type="button" className={SECONDARY} />}>
        <Pencil className="size-3.5" aria-hidden /> Edit Project
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit Project</DialogTitle>
          <DialogDescription>Changes are audited.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          {error && <Banner tone="bad">{error}</Banner>}
          <Field label="Name" htmlFor={fe.idOf("name")} error={fe.errors.name}>
            <Input placeholder="e.g. Loan Origination Portal" {...fe.bind("name")} required value={name} onChange={(e) => setName(e.target.value)} />
          </Field>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="edit-project-desc" className="text-sm font-medium text-ink-2">
              Description
            </label>
            <Input placeholder="What this project will deliver" id="edit-project-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>

          <div className="flex gap-3">
            <div className="flex flex-1 flex-col gap-1.5">
              <label htmlFor="edit-project-client" className="text-sm font-medium text-ink-2">Client</label>
              <Input placeholder="e.g. Retail Banking" id="edit-project-client" value={client} onChange={(e) => setClient(e.target.value)} />
            </div>
            <div className="flex flex-1 flex-col gap-1.5">
              <label htmlFor="edit-project-owner" className="text-sm font-medium text-ink-2">Business Owner</label>
              <Input placeholder="Who owns the outcome" id="edit-project-owner" value={businessOwner} onChange={(e) => setBusinessOwner(e.target.value)} />
            </div>
          </div>

          <div className="flex gap-3">
            <div className="flex flex-1 flex-col gap-1.5">
              <label htmlFor="edit-project-obj" className="text-sm font-medium text-ink-2">Objective</label>
              <Input placeholder="The outcome this project is for" id="edit-project-obj" value={objective} onChange={(e) => setObjective(e.target.value)} />
            </div>
            <div className="flex flex-1 flex-col gap-1.5">
              <label htmlFor="edit-project-mission" className="text-sm font-medium text-ink-2">Mission Statement</label>
              <Input placeholder="One sentence on why it matters" id="edit-project-mission" value={mission} onChange={(e) => setMission(e.target.value)} />
            </div>
          </div>

          <div className="flex gap-3">
            <div className="flex flex-1 flex-col gap-1.5">
              <span className="text-sm font-medium text-ink-2">Status</span>
              <Select value={status} onValueChange={(v) => setStatus(v ?? status)} items={STATUSES.map((s) => ({ value: s, label: s }))}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      <StatusDot status={s} className="mr-2" />
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-1 flex-col gap-1.5">
              <span className="text-sm font-medium text-ink-2">Priority</span>
              <Select value={priority} onValueChange={(v) => setPriority(v ?? priority)} items={PRIORITIES.map((p) => ({ value: p, label: p }))}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PRIORITIES.map((p) => (
                    <SelectItem key={p} value={p}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex gap-3">
            <div className="flex-1">
              <Field label="Start Date" htmlFor={fe.idOf("startDate")} error={fe.errors.startDate}>
                <Input {...fe.bind("startDate")} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </Field>
            </div>
            <div className="flex-1">
              <Field label="End Date" htmlFor={fe.idOf("dueDate")} error={fe.errors.dueDate}>
                <Input {...fe.bind("dueDate")} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </Field>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="edit-project-budget" className="text-sm font-medium text-ink-2">
              Budget
            </label>
            <Input placeholder="e.g. 12,000,000" id="edit-project-budget" value={budget} onChange={(e) => setBudget(e.target.value)} />
          </div>

          <DialogFooter>
            <Button type="submit" disabled={loading}>
              {loading ? "Saving…" : "Save Changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
