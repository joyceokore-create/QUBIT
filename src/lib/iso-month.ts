import { isoWeekId } from "@/lib/iso-week";

/**
 * QA plan — calendar months for the monthly QA report ("2026-11"). Week-keyed data (the PMs'
 * check-ins) counts toward a month by ISO convention: the weeks whose Thursday falls in it,
 * so every ISO week belongs to exactly one month.
 */

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function isValidMonth(month: string): boolean {
  return MONTH.test(month);
}

/** The month a date falls in, in the tenant's zone (UTC when none is given). */
export function monthId(date: Date, timeZone = "UTC"): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")!.value;
  const m = parts.find((p) => p.type === "month")!.value;
  return `${y}-${m}`;
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** "November 2026". */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return `${NAMES[m - 1]} ${y}`;
}

/** The ISO weeks that belong to the month (their Thursday is in it), oldest first. */
export function isoWeeksOfMonth(month: string): string[] {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const weeks: string[] = [];
  for (let d = new Date(Date.UTC(y, m - 1, 1)); d.getUTCMonth() === m - 1; d = new Date(d.getTime() + 86_400_000)) {
    if (d.getUTCDay() === 4) weeks.push(isoWeekId(d));
  }
  return weeks;
}

/** The month an ISO week belongs to (its Thursday's month) — the inverse of isoWeeksOfMonth. */
export function monthOfIsoWeek(isoWeek: string): string {
  const [y, w] = isoWeek.split("-W").map(Number) as [number, number];
  const jan4 = new Date(Date.UTC(y, 0, 4));
  const thursday = new Date(jan4.getTime() + ((w - 1) * 7 + (3 - ((jan4.getUTCDay() + 6) % 7))) * 86_400_000);
  return `${thursday.getUTCFullYear()}-${String(thursday.getUTCMonth() + 1).padStart(2, "0")}`;
}
