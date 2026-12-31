import { NextResponse } from "next/server";
import { neonAuth } from "@/lib/neon-auth-server";

export function getOwnerEmail(): string | null {
  const raw = process.env.OWNER_EMAIL?.trim().toLowerCase();
  return raw && raw.length > 0 ? raw : null;
}

export function isOwnerEmail(email: string | null | undefined): boolean {
  const ownerEmail = getOwnerEmail();
  if (!ownerEmail || !email) return false;
  return email.trim().toLowerCase() === ownerEmail;
}

export function isOwnerSignupAllowed(): boolean {
  return process.env.ALLOW_OWNER_SIGNUP === "true";
}

export type OwnerSessionResult =
  | { ok: true; email: string; userId: string }
  | { ok: false; response: NextResponse };

export async function requireOwnerSession(): Promise<OwnerSessionResult> {
  if (!getOwnerEmail()) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "OWNER_EMAIL is not configured" },
        { status: 503 }
      ),
    };
  }

  let data: { user?: { id?: string; email?: string | null } } | null = null;
  try {
    const result = await neonAuth.getSession();
    data = result?.data ?? null;
  } catch {
    data = null;
  }

  const email = data?.user?.email;
  if (!email) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  if (!isOwnerEmail(email)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }

  return {
    ok: true,
    email,
    userId: data?.user?.id ?? "",
  };
}
