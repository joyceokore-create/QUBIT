import { NextResponse } from "next/server";
import { QaConflictError } from "@/server/qa-conflicts";

// Shared error mapping for the /api/qa-conflicts routes. Not a route itself.
const STATUS: Record<QaConflictError["code"], number> = { FORBIDDEN: 403, NOT_FOUND: 404, VALIDATION: 400, CLOSED: 409 };

export function conflictFail(e: unknown): NextResponse {
  if (e instanceof QaConflictError) return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: STATUS[e.code] });
  throw e;
}
