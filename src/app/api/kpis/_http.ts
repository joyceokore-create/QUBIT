import { NextResponse } from "next/server";
import { KpiError } from "@/server/kpis";

// Shared error mapping for the /api/kpis routes. Not a route itself.
const STATUS: Record<KpiError["code"], number> = { FORBIDDEN: 403, BAD_MONTH: 400, VALIDATION: 400 };

export function kpiFail(e: unknown): NextResponse {
  if (e instanceof KpiError) return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: STATUS[e.code] });
  throw e;
}
