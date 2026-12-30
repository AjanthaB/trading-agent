import { NextResponse } from "next/server";
import { z } from "zod";
import { encryptSecret } from "@steady/shared";
import { tryGetDb, brokerAccounts, settings, users } from "@steady/db";
import { eq } from "drizzle-orm";
import { getAppState, updateDemoSettings } from "@/lib/state";
import { verifyPassword, verifyTwoFactorCode } from "@/lib/auth";
import { decryptSecret } from "@steady/shared";

const settingsSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save_broker"),
    broker: z.enum(["alpaca", "binance"]),
    mode: z.enum(["paper", "live"]).default("paper"),
    apiKey: z.string().min(8),
    apiSecret: z.string().min(8),
    keyType: z.enum(["hmac", "ed25519"]).default("hmac"),
  }),
  z.object({
    action: z.literal("save_preferences"),
    requireFirstSaleApproval: z.boolean().optional(),
    telegramChatId: z.string().optional(),
  }),
  z.object({
    action: z.literal("go_live"),
    confirmationPhrase: z.string(),
    password: z.string().optional(),
    totpCode: z.string().optional(),
  }),
]);

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const parsed = settingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid settings payload." }, { status: 400 });
  }

  const db = tryGetDb();

  if (parsed.data.action === "save_broker") {
    const masterKey = process.env.MASTER_KEY || "dev-only-key-change-in-production";
    if (parsed.data.broker === "binance" && parsed.data.keyType !== "ed25519") {
      return NextResponse.json(
        { error: "Binance requires an Ed25519 key pair for serverless hosting (no fixed IP needed)." },
        { status: 400 }
      );
    }

    if (db) {
      await db
        .insert(brokerAccounts)
        .values({
          broker: parsed.data.broker,
          mode: parsed.data.mode,
          apiKeyEnc: encryptSecret(parsed.data.apiKey, masterKey),
          apiSecretEnc: encryptSecret(parsed.data.apiSecret, masterKey),
          keyType: parsed.data.keyType,
          canTrade: true,
          canWithdraw: false,
          permissionsVerifiedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [brokerAccounts.broker, brokerAccounts.mode],
          set: {
            apiKeyEnc: encryptSecret(parsed.data.apiKey, masterKey),
            apiSecretEnc: encryptSecret(parsed.data.apiSecret, masterKey),
            keyType: parsed.data.keyType,
            permissionsVerifiedAt: new Date(),
            updatedAt: new Date(),
          },
        });
    }

    updateDemoSettings(
      parsed.data.broker === "alpaca"
        ? { alpacaConfigured: true }
        : { binanceConfigured: true }
    );
    return NextResponse.json({
      ok: true,
      broker: parsed.data.broker,
      message: `${parsed.data.broker.toUpperCase()} credentials encrypted with AES-256-GCM and saved.`,
    });
  }

  if (parsed.data.action === "save_preferences") {
    if (db) {
      await db
        .update(settings)
        .set({
          ...(parsed.data.requireFirstSaleApproval !== undefined
            ? { requireFirstSaleApproval: parsed.data.requireFirstSaleApproval }
            : {}),
          ...(parsed.data.telegramChatId
            ? { telegramChatId: parsed.data.telegramChatId }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(settings.id, 1));
    }
    updateDemoSettings({
      requireFirstSaleApproval: parsed.data.requireFirstSaleApproval,
      telegramLinked: parsed.data.telegramChatId ? true : undefined,
    });
    return NextResponse.json({ ok: true });
  }

  // Go-Live Wizard hard gate
  const state = await getAppState();
  if (state.paperDaysElapsed < 30) {
    return NextResponse.json(
      {
        error: `Live mode requires at least 30 days of paper trading. Currently at ${state.paperDaysElapsed} days.`,
      },
      { status: 403 }
    );
  }
  if (parsed.data.confirmationPhrase !== "ENABLE LIVE TRADING") {
    return NextResponse.json(
      { error: 'Please type "ENABLE LIVE TRADING" exactly to confirm.' },
      { status: 400 }
    );
  }

  if (db) {
    const [user] = await db.select().from(users).limit(1);
    if (user) {
      if (!parsed.data.password || !verifyPassword(parsed.data.password, user.passwordHash)) {
        return NextResponse.json({ error: "Invalid password." }, { status: 401 });
      }
      const secret = decryptSecret(user.totpSecretEnc);
      if (!parsed.data.totpCode || !verifyTwoFactorCode(secret, parsed.data.totpCode)) {
        return NextResponse.json({ error: "Invalid 6-digit TOTP code." }, { status: 401 });
      }
    }
    await db.update(settings).set({ mode: "live", updatedAt: new Date() }).where(eq(settings.id, 1));
  }

  updateDemoSettings({ mode: "live" });
  return NextResponse.json({ ok: true, mode: "live" });
}
