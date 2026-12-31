import { Bot, InlineKeyboard } from "grammy";
import { verifyTotp, decryptSecret } from "@steady/shared";
import { tryGetDb, settings, users, approvals } from "@steady/db";
import { eq } from "drizzle-orm";
import { decideDemoApproval, getAppState, setDemoKillSwitch } from "./state";

let cachedBot: Bot | null = null;
let cachedToken: string | null = null;

export function getTelegramBot(token = process.env.TELEGRAM_BOT_TOKEN): Bot | null {
  if (!token || token.trim().length === 0) return null;
  if (cachedBot && cachedToken === token) return cachedBot;

  const bot = new Bot(token);

  bot.use(async (ctx, next) => {
    const allowedChatId = process.env.TELEGRAM_CHAT_ID?.trim();
    const incomingChatId = String(ctx.chat?.id ?? ctx.from?.id ?? "");
    if (!allowedChatId || incomingChatId !== allowedChatId) {
      return;
    }
    await next();
  });

  bot.command("status", async (ctx) => {
    const state = await getAppState();
    const lines = [
      `Steady (${state.mode.toUpperCase()})`,
      `Kill Switch: ${state.killSwitch ? "ACTIVE (STOPPED)" : "OFF (running)"}`,
      `Total: $${state.totalValueUsd.toFixed(2)} (Invested: $${state.totalInvestedUsd.toFixed(2)})`,
      `Stocks: $${state.stocksValueUsd.toFixed(2)} | Crypto: $${state.cryptoValueUsd.toFixed(2)}`,
      `Cash: $${state.cashUsd.toFixed(2)}`,
      `Regime: ${state.latestBrief.regime}`,
    ];
    await ctx.reply(lines.join("\n"));
  });

  bot.command("stop", async (ctx) => {
    const db = tryGetDb();
    if (db) {
      await db
        .update(settings)
        .set({
          killSwitch: true,
          killSwitchReason: "Triggered via Telegram /stop",
          killSwitchUpdatedAt: new Date(),
        })
        .where(eq(settings.id, 1));
    }
    setDemoKillSwitch(true, "Triggered via Telegram /stop");
    await ctx.reply("KILL SWITCH ACTIVATED. Open orders cancelled and all new trading stopped. Use /resume <6-digit-TOTP> to resume.");
  });

  bot.command("resume", async (ctx) => {
    const code = ctx.match?.trim() ?? "";
    if (!/^\d{6}$/.test(code)) {
      await ctx.reply("Usage: /resume <6-digit-TOTP-code>");
      return;
    }

    const db = tryGetDb();
    if (db) {
      const userRows = await db.select().from(users).limit(1);
      const user = userRows[0];
      if (!user) {
        await ctx.reply("No account configured yet.");
        return;
      }
      const secret = decryptSecret(user.totpSecretEnc);
      if (!verifyTotp(secret, code)) {
        await ctx.reply("Invalid TOTP code. Kill switch remains ACTIVE.");
        return;
      }
      await db
        .update(settings)
        .set({
          killSwitch: false,
          killSwitchReason: null,
          killSwitchUpdatedAt: new Date(),
        })
        .where(eq(settings.id, 1));
    }
    setDemoKillSwitch(false, null);
    await ctx.reply("Kill switch cleared. Trading resumed.");
  });

  bot.on("callback_query:data", async (ctx) => {
    const data = ctx.callbackQuery.data;
    const [action, id] = data.split(":");
    if (!id || (action !== "approve" && action !== "reject")) {
      await ctx.answerCallbackQuery({ text: "Unknown action" });
      return;
    }
    const status = action === "approve" ? "approved" : "rejected";
    const db = tryGetDb();
    if (db) {
      await db
        .update(approvals)
        .set({ status, decidedAt: new Date() })
        .where(eq(approvals.id, id));
    }
    decideDemoApproval(id, status);
    await ctx.answerCallbackQuery({ text: `Sale ${status}` });
    await ctx.editMessageText(`First-sale request ${id}: ${status.toUpperCase()}.`);
  });

  cachedBot = bot;
  cachedToken = token;
  return bot;
}

export async function sendTelegramAlert(message: string, approvalId?: string): Promise<boolean> {
  const bot = getTelegramBot();
  const state = await getAppState();
  const chatId = process.env.TELEGRAM_CHAT_ID || (state.telegramLinked ? "" : "");
  if (!bot || !chatId) return false;

  const extra = approvalId
    ? {
        reply_markup: new InlineKeyboard()
          .text("Approve First Sale", `approve:${approvalId}`)
          .text("Reject", `reject:${approvalId}`),
      }
    : undefined;
  await bot.api.sendMessage(chatId, message, extra);
  return true;
}
