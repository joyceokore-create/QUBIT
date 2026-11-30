import { NextResponse } from "next/server";
import { QaReportError } from "@/server/qa-reports";
import { ParseError } from "@/server/status-report/parse";

// Shared error mapping for the /api/qa-reports routes. Not a route itself.
const STATUS: Record<QaReportError["code"], number> = { FORBIDDEN: 403, BAD_MONTH: 400, NOT_FOUND: 404, VALIDATION: 400 };

export function qaFail(e: unknown): NextResponse {
  if (e instanceof QaReportError) return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: STATUS[e.code] });
  if (e instanceof ParseError) return NextResponse.json({ error: { code: "UNREADABLE", message: e.message } }, { status: 422 });
  throw e;
}
