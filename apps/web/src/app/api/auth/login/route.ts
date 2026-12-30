import { NextResponse } from "next/server";
import { z } from "zod";
import { decryptSecret } from "@steady/shared";
import { tryGetDb, users } from "@steady/db";
import { eq } from "drizzle-orm";
import {
  createSignedSessionToken,
  SESSION_COOKIE_NAME,
  verifyPassword,
  verifyTwoFactorCode,
} from "@/lib/auth";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  totpCode: z.string().regex(/^\d{6}$/, "Enter a 6-digit authenticator code"),
});

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Email, password, and 6-digit TOTP code required." }, { status: 400 });
  }

  const db = tryGetDb();
  if (db) {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, parsed.data.email))
      .limit(1);
    if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
      return NextResponse.json({ error: "Invalid credentials." }, { status: 401 });
    }
    const secret = decryptSecret(user.totpSecretEnc);
    if (!verifyTwoFactorCode(secret, parsed.data.totpCode)) {
      return NextResponse.json({ error: "Invalid 2FA code." }, { status: 401 });
    }
  }

  const token = createSignedSessionToken(parsed.data.email);
  const res = NextResponse.json({ ok: true, email: parsed.data.email });
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 7 * 24 * 60 * 60,
  });
  return res;
}
