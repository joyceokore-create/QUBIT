import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/api-guard";
import { closeQaConflict } from "@/server/qa-conflicts";
import { conflictFail } from "../../_http";

// POST /api/qa-conflicts/[id]/close { note? } — the Head or Head of QA closes a conflict.
export const dynamic = "force-dynamic";

const Body = z.object({ note: z.string().max(500).nullable().optional() });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireSession();
  if ("response" in guard) return guard.response;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: { code: "VALIDATION", message: "Check the note." } }, { status: 400 });
  try {
    await closeQaConflict(guard.ctx, (await params).id, parsed.data);
    return NextResponse.json({ data: { ok: true } });
  } catch (e) {
    return conflictFail(e);
  }
}
