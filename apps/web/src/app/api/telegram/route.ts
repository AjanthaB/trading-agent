import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getTelegramBot } from "@/lib/telegram";

export const runtime = "nodejs";
export const preferredRegion = "fra1";

export async function POST(req: Request) {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!expectedSecret) {
    return NextResponse.json(
      { error: "TELEGRAM_WEBHOOK_SECRET not configured" },
      { status: 503 }
    );
  }

  const provided = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expectedSecret, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const bot = getTelegramBot();
  if (!bot) {
    return NextResponse.json({ ok: false, error: "TELEGRAM_BOT_TOKEN not configured" }, { status: 503 });
  }

  try {
    const update = await req.json();
    await bot.init();
    await bot.handleUpdate(update);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to handle update" },
      { status: 500 }
    );
  }
}
