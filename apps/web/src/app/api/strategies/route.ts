import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwnerSession } from "@/lib/require-owner";
import { setDemoStrategyEnabled } from "@/lib/state";

const schema = z.object({
  id: z.string().min(1),
  enabled: z.boolean(),
});

export async function POST(req: Request) {
  const auth = await requireOwnerSession();
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }
  setDemoStrategyEnabled(parsed.data.id, parsed.data.enabled);
  return NextResponse.json({ ok: true, id: parsed.data.id, enabled: parsed.data.enabled });
}
