import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-guard";
import { BodyTooLargeError, MULTIPART_OVERHEAD_BYTES, readFormDataCapped } from "@/lib/body-limit";
import { FILE_MAX_BYTES } from "@/server/status-report/parse";
import { previewQaReport } from "@/server/qa-reports";
import { qaFail } from "../_http";

// POST /api/qa-reports/preview (multipart: file, month?, reader?) — read the monthly QA report
// and match its projects. Stores the file once; writes no project data. Lumi may read it, so
// allow the time a scan needs.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  const guard = await requirePermission("qa_report:write");
  if ("response" in guard) return guard.response;
  let form: FormData | null;
  try {
    form = await readFormDataCapped(req, FILE_MAX_BYTES + MULTIPART_OVERHEAD_BYTES);
  } catch (e) {
    if (e instanceof BodyTooLargeError) return NextResponse.json({ error: { code: "TOO_LARGE", message: "The file is larger than 5 MB." } }, { status: 413 });
    throw e;
  }
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: { code: "VALIDATION", message: "Choose the QA report file first." } }, { status: 400 });
  if (file.size > FILE_MAX_BYTES) return NextResponse.json({ error: { code: "TOO_LARGE", message: "The file is larger than 5 MB." } }, { status: 413 });
  const month = form?.get("month");
  try {
    const preview = await previewQaReport(guard.ctx, Buffer.from(await file.arrayBuffer()), file.name, { month: typeof month === "string" ? month : null, reader: form?.get("reader") === "lumi" ? "lumi" : "auto" });
    return NextResponse.json({ data: preview });
  } catch (e) {
    return qaFail(e);
  }
}
