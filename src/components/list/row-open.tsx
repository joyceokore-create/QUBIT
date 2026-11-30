import { ChevronRight } from "lucide-react";

/**
 * The "this row opens" cue for tables whose rows are clickable (designer, 30 Nov 2026): a
 * narrow last column with a grey chevron, so people can tell a row leads somewhere. Every
 * clickable-row table uses these two, so the cue looks the same everywhere and can be changed
 * in one place (e.g. to an eye icon).
 */

/** Header cell for the cue column (screen readers hear "Open"). */
export function RowOpenHead() {
  return (
    <th scope="col" className="w-8">
      <span className="sr-only">Open</span>
    </th>
  );
}

/** Body cell with the chevron. */
export function RowOpenCell() {
  return (
    <td>
      <ChevronRight className="size-4 text-[var(--ds-ink3)]" aria-hidden />
    </td>
  );
}
