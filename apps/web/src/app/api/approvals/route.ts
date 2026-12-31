import { NextResponse } from "next/server";
import { z } from "zod";
import { tryGetDb, approvals } from "@steady/db";
import { eq } from "drizzle-orm";
import { requireOwnerSession } from "@/lib/require-owner";
import { decideDemoApproval } from "@/lib/state";

const schema = z.object({
  id: z.string().min(1),
  decision: z.enum(["approved", "rejected"]),
});

export async function POST(req: Request) {
  const auth = await requireOwnerSession();
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid approval payload" }, { status: 400 });
  }

  const db = tryGetDb();
  if (db) {
    try {
      await db
        .update(approvals)
        .set({ status: parsed.data.decision, decidedAt: new Date() })
        .where(eq(approvals.id, parsed.data.id));
    } catch {
      // Fall through to demo update
    }
  }

  decideDemoApproval(parsed.data.id, parsed.data.decision);
  return NextResponse.json({ ok: true, id: parsed.data.id, status: parsed.data.decision });
}
