import { NextResponse } from "next/server";
import { z } from "zod";
import { buildTotpUri, encryptSecret, generateTotpSecret } from "@steady/shared";
import { tryGetDb, users, settings } from "@steady/db";
import { createSignedSessionToken, hashPassword, SESSION_COOKIE_NAME } from "@/lib/auth";

const setupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = setupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Valid email and password (8+ chars) required." }, { status: 400 });
  }

  const totpSecret = generateTotpSecret();
  const totpUri = buildTotpUri({ secret: totpSecret, account: parsed.data.email });

  const db = tryGetDb();
  if (db) {
    const existing = await db.select().from(users).limit(1);
    if (existing.length > 0) {
      return NextResponse.json({ error: "Single-user account is already configured." }, { status: 409 });
    }
    const masterKey = process.env.MASTER_KEY || "dev-only-key-change-in-production";
    await db.insert(users).values({
      email: parsed.data.email,
      passwordHash: hashPassword(parsed.data.password),
      totpSecretEnc: encryptSecret(totpSecret, masterKey),
      totpEnabled: true,
    });
    await db.insert(settings).values({ id: 1 }).onConflictDoNothing();
  }

  const token = createSignedSessionToken(parsed.data.email);
  const res = NextResponse.json({
    ok: true,
    email: parsed.data.email,
    totpSecret,
    totpUri,
    databasePersisted: Boolean(db),
  });
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 7 * 24 * 60 * 60,
  });
  return res;
}
