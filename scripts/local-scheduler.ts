import { logger } from "@steady/shared";

/**
 * Lightweight fallback scheduler for VPS / GCP e2-micro / local Mac hosting.
 * Triggers the same protected /api/cron/* endpoints as Vercel Cron.
 *
 * Usage: APP_URL=http://localhost:3000 CRON_SECRET=... bun run scheduler:local
 */
const appUrl = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
const cronSecret = process.env.CRON_SECRET ?? "";

async function trigger(path: string): Promise<void> {
  try {
    const res = await fetch(`${appUrl}${path}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${cronSecret}`,
      },
    });
    const text = await res.text();
    logger.info("Triggered cron endpoint", { path, status: res.status, body: text.slice(0, 300) });
  } catch (err) {
    logger.error("Failed to trigger cron endpoint", {
      path,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

let lastCryptoSlot = "";
let lastStocksSlot = "";

function tick(): void {
  const now = new Date();
  const slotDate = now.toISOString().slice(0, 10);
  const hour = now.getUTCHours();
  const min = now.getUTCMinutes();
  const day = now.getUTCDay(); // 0=Sun..6=Sat

  // 00:30 UTC daily -> crypto
  if (hour === 0 && min === 30 && lastCryptoSlot !== slotDate) {
    lastCryptoSlot = slotDate;
    void trigger("/api/cron/crypto");
  }

  // 15:30 UTC Mon-Fri -> stocks
  if (day >= 1 && day <= 5 && hour === 15 && min === 30 && lastStocksSlot !== slotDate) {
    lastStocksSlot = slotDate;
    void trigger("/api/cron/stocks");
  }
}

logger.info("Local scheduler started", { appUrl, schedule: "crypto 00:30 UTC daily, stocks 15:30 UTC Mon-Fri" });
tick();
setInterval(tick, 30_000);
