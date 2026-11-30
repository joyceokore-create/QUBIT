"use client";

import type { ReactNode } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/**
 * The designed dropdown as a drop-in for a native <select> (designer, 30 Nov 2026): the same
 * string value in and out, so swapping one never changes what a form sends. Takes the
 * useFieldErrors binding as-is: `{...fe.bind("x")}` puts id / aria-invalid / aria-describedby
 * on the trigger (so <Field htmlFor> labels it and the error ring shows), and `onBlur` fires
 * when the menu closes rather than when focus moves into it, so a required field doesn't flag
 * itself mid-choice.
 *
 * An empty-string option ("No suggestion", "No owner", "All") works like the native one: it's
 * mapped to an internal sentinel because the primitive treats "" as "no selection".
 */

export interface SelectOption {
  value: string;
  label: ReactNode;
  disabled?: boolean;
}

const EMPTY = "__qubit_select_empty__";
const toInner = (v: string) => (v === "" ? EMPTY : v);
const toOuter = (v: unknown) => (v === EMPTY || v === null || v === undefined ? "" : String(v));

export function SelectField({
  value,
  onValueChange,
  options,
  placeholder,
  size = "default",
  className,
  disabled,
  required,
  name,
  id,
  onBlur,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
}: {
  value: string;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  /** Shown when the value matches no option (there's no "" option). */
  placeholder?: string;
  /** "sm" = the compact 28px control for toolbars and table footers. */
  size?: "default" | "sm";
  /** Trigger classes, e.g. a width (`w-auto`, `w-[180px]`). Full width by default. */
  className?: string;
  disabled?: boolean;
  required?: boolean;
  /** For forms read with FormData: submits the value under this name. */
  name?: string;
  id?: string;
  onBlur?: () => void;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}) {
  const items = options.map((o) => ({ value: toInner(o.value), label: o.label }));
  // A disabled "" option ("Choose a reason") is a prompt, not a value: while it's current the
  // field holds no selection (so `required` blocks submit, as the native one did) and shows
  // the prompt as its placeholder.
  const prompt = options.find((o) => o.value === "" && o.disabled);
  const known = options.some((o) => o.value === value) && !(prompt && value === "");
  const shownPlaceholder = placeholder ?? (prompt && typeof prompt.label === "string" ? prompt.label : undefined);
  return (
    <Select
      items={items}
      value={known ? toInner(value) : null}
      onValueChange={(v) => onValueChange(toOuter(v))}
      onOpenChange={(open) => {
        if (!open) onBlur?.();
      }}
      disabled={disabled}
      required={required}
    >
      {/* Submitted by FormData with the outer value ("" stays ""), never the sentinel. */}
      {name ? <input type="hidden" name={name} value={value} disabled={disabled} /> : null}
      <SelectTrigger
        id={id}
        size={size}
        className={className}
        aria-invalid={ariaInvalid || undefined}
        aria-describedby={ariaDescribedBy}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
      >
        <SelectValue placeholder={shownPlaceholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value || EMPTY} value={toInner(o.value)} disabled={o.disabled}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
