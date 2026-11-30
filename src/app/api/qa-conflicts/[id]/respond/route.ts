import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/api-guard";
import { respondQaConflict } from "@/server/qa-conflicts";
import { conflictFail } from "../../_http";

// POST /api/qa-conflicts/[id]/respond { action: "explain" | "agree", note? } — the project's PM answers QA.
export const dynamic = "force-dynamic";

const Body = z.object({ action: z.enum(["explain", "agree"]), note: z.string().max(1000).nullable().optional() });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireSession();
  if ("response" in guard) return guard.response;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { code: "VALIDATION", message: "Choose explain or agree." } }, { status: 400 });
  try {
    await respondQaConflict(guard.ctx, (await params).id, parsed.data);
    return NextResponse.json({ data: { ok: true } });
  } catch (e) {
    return conflictFail(e);
  }
}
