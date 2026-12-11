"use client";

import { ChevronDown, Settings2 } from "lucide-react";
import { FOCUS, ragFill } from "@/lib/surface";
import { SelectField } from "@/components/ui/select-field";

/**
 * docs/38 — the workspace's market switch: the product ("All") and each market it ships
 * to, as chips with the market's RAG dot. Past six the rest fold into a native select so
 * the title row never wraps into a wall of chips. Written to `?market=` by the workspace
 * so links and reloads keep the selection.
 */

export interface SwitchMarket {
  orgUnitId: string;
  code: string;
  flag: string | null;
  rag?: "Green" | "Amber" | "Red";
}

const MAX_CHIPS = 6;

export function MarketSwitch({
  label,
  markets,
  value,
  onChange,
  onManage,
}: {
  /** Wording: "Market" (default). */
  label: string;
  markets: SwitchMarket[];
  /** null = the product. */
  value: string | null;
  onChange: (orgUnitId: string | null) => void;
  /** docs/38 — opens the markets panel (add / retire, lead, status, note, set-up). */
  onManage?: () => void;
}) {
  if (markets.length === 0 && !onManage) return null;
  const shown = markets.slice(0, MAX_CHIPS);
  const rest = markets.slice(MAX_CHIPS);
  const restSelected = rest.find((i) => i.orgUnitId === value) ?? null;
  const chip = (on: boolean) =>
    `inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-[12px] font-semibold transition-colors ${FOCUS} ${
      on ? "border-[var(--qink)] bg-[var(--qink)] text-[var(--qcard)]" : "border-[var(--border)] text-[var(--ink3)] hover:border-[var(--ink4)] hover:text-[var(--qink)]"
    }`;

  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`${label} switch`}>
      <button type="button" onClick={() => onChange(null)} aria-pressed={value === null} className={chip(value === null)}>
        All
      </button>
      {shown.map((i) => {
        const on = value === i.orgUnitId;
        return (
          <button key={i.orgUnitId} type="button" onClick={() => onChange(i.orgUnitId)} aria-pressed={on} className={chip(on)} title={i.code}>
            {i.rag && <span className="size-[7px] rounded-full" style={ragFill(i.rag)} aria-hidden />}
            {i.flag ? `${i.flag} ` : ""}
            {i.code}
          </button>
        );
      })}
      {rest.length > 0 && (
        <label className={`${chip(Boolean(restSelected))} relative cursor-pointer pr-7`}>
          <span>{restSelected ? `${restSelected.flag ? `${restSelected.flag} ` : ""}${restSelected.code}` : `+${rest.length} more`}</span>
          <ChevronDown className="pointer-events-none absolute right-2 size-3.5" aria-hidden />
          <SelectField
            aria-label={`More ${label.toLowerCase()}s`}
            value={restSelected?.orgUnitId ?? ""}
            onValueChange={(v) => onChange(v || null)}
            className="absolute inset-0 h-auto w-full cursor-pointer opacity-0"
            options={[{ value: "", label: "All" }, ...rest.map((i) => ({ value: i.orgUnitId, label: `${i.flag ? `${i.flag} ` : ""}${i.code}` }))]}
          />
        </label>
      )}
      {onManage && (
        <button type="button" onClick={onManage} className={`${chip(false)} gap-1 text-[var(--ink4)]`} title={`Manage ${label.toLowerCase()}s — add, retire, lead, status, set-up`}>
          <Settings2 className="size-3.5" aria-hidden />
          {markets.length === 0 ? `Add ${label.toLowerCase()}s` : "Manage"}
        </button>
      )}
    </div>
  );
}
