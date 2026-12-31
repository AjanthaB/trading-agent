import { NextResponse } from "next/server";
import { requireOwnerSession } from "@/lib/require-owner";
import { getAppState } from "@/lib/state";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireOwnerSession();
  if (!auth.ok) return auth.response;

  const state = await getAppState();
  return NextResponse.json(state);
}
