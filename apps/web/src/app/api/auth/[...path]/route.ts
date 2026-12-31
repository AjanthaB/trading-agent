import { NextResponse } from "next/server";
import { neonAuth } from "@/lib/neon-auth-server";
import { isOwnerEmail, isOwnerSignupAllowed } from "@/lib/require-owner";

const handlers = neonAuth.handler();

export const { GET, PUT, PATCH, DELETE } = handlers;

export async function POST(
  req: Request,
  ctx: { params: Promise<{ path: string[] }> }
) {
  const { path } = await ctx.params;
  const joined = path.join("/").toLowerCase();

  if (joined.startsWith("sign-up")) {
    const body = (await req.clone().json().catch(() => null)) as {
      email?: string;
    } | null;
    if (!isOwnerSignupAllowed() || !isOwnerEmail(body?.email)) {
      return NextResponse.json(
        { error: "Sign-up is disabled for this private instance." },
        { status: 403 }
      );
    }
  } else if (joined.startsWith("sign-in")) {
    const body = (await req.clone().json().catch(() => null)) as {
      email?: string;
    } | null;
    if (!isOwnerEmail(body?.email)) {
      return NextResponse.json(
        { error: "Access restricted to the account owner." },
        { status: 403 }
      );
    }
  }

  return handlers.POST(req, ctx);
}
