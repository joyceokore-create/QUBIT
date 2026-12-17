import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-guard";
import { can } from "@/lib/rbac";
import { BodyTooLargeError, readTextCapped } from "@/lib/body-limit";
import { importAbsenceCsv } from "@/server/connectors/hr-absence";

// POST /api/absences/import — the CSV file bridge (docs/16 §5 adapter mode 2). Body is
// the raw CSV text: `email,type,start,end[,ref]`. Same write gate as manual entry.
// The response reports rejected rows and unknown people rather than failing whole.
// Capped at 1 MB (a leave export is a few KB).
const MAX_BYTES = 1024 * 1024;

export async function POST(req: Request) {
  const guard = await requirePermission("dashboard:read");
  if ("response" in guard) return guard.response;
  if (!(can(guard.ctx, "iam:manage") || can(guard.ctx, "project:update"))) {
    return NextResponse.json({ error: { code: "FORBIDDEN" } }, { status: 403 });
  }
  let text: string;
  try {
    text = await readTextCapped(req, MAX_BYTES);
  } catch (e) {
    if (e instanceof BodyTooLargeError) return NextResponse.json({ error: { code: "TOO_LARGE", message: "The file is over 1 MB. Export only the leave rows." } }, { status: 413 });
    throw e;
  }
  if (!text.trim()) {
    return NextResponse.json({ error: { code: "VALIDATION", message: "The file is empty." } }, { status: 400 });
  }
  return NextResponse.json(await importAbsenceCsv(guard.ctx, text));
}
