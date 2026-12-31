import { NextResponse } from "next/server";
import { z } from "zod";
import { tryGetDb, settings, users, auditLog } from "@steady/db";
import { eq } from "drizzle-orm";
import { decryptSecret } from "@steady/shared";
import { verifyTwoFactorCode } from "@/lib/auth";
import { requireOwnerSession } from "@/lib/require-owner";
import { setDemoKillSwitch } from "@/lib/state";

const schema = z.object({
  active: z.boolean(),
  reason: z.string().max(240).optional(),
  totpCode: z.string().optional(),
});

export async function POST(req: Request) {
  const auth = await requireOwnerSession();
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const db = tryGetDb();

  // Resuming from kill switch requires TOTP 2FA when a user account exists in DB
  if (!parsed.data.active && db) {
    const userRows = await db.select().from(users).limit(1);
    const user = userRows[0];
    if (user) {
      const code = parsed.data.totpCode ?? "";
      const secret = decryptSecret(user.totpSecretEnc);
      if (!verifyTwoFactorCode(secret, code)) {
        return NextResponse.json(
          { error: "Valid 6-digit TOTP code required to clear kill switch." },
          { status: 403 }
        );
      }
    }
  }

  const reason = parsed.data.active
    ? parsed.data.reason ?? "Triggered manually from dashboard"
    : null;

  if (db) {
    try {
      await db
        .update(settings)
        .set({
          killSwitch: parsed.data.active,
          killSwitchReason: reason,
          killSwitchUpdatedAt: new Date(),
        })
        .where(eq(settings.id, 1));
      await db.insert(auditLog).values({
        actor: auth.email,
        action: parsed.data.active ? "kill_switch_on" : "kill_switch_off",
        details: { reason },
      });
    } catch {
      // Fallback to in-memory toggle if schema not pushed
    }
  }

  setDemoKillSwitch(parsed.data.active, reason);
  return NextResponse.json({ ok: true, killSwitch: parsed.data.active, reason });
}
