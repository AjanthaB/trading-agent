import { NextResponse } from "next/server";
import { templateTradeExplanation } from "@steady/ai";
import {
  decideCryptoDca,
  evaluateHoldingsManager,
  generateSyntheticDataset,
} from "@steady/core";
import Decimal from "decimal.js";
import { claimJobSlot, verifyCronAuth } from "@/lib/cronRunner";
import { getAppState } from "@/lib/state";
import { tryGetDb, jobRuns } from "@steady/db";
import { and, eq } from "drizzle-orm";

export const runtime = "nodejs";
export const preferredRegion = "fra1";

export async function GET(req: Request) {
  if (!verifyCronAuth(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const slot = new Date().toISOString().slice(0, 10);
  const claimed = await claimJobSlot("cron_crypto", slot);
  if (!claimed) {
    return NextResponse.json({ ok: true, skipped: true, reason: "slot already executed", slot });
  }

  const state = await getAppState();
  if (state.killSwitch) {
    return NextResponse.json({ ok: true, skipped: true, reason: "kill switch active", slot });
  }

  const bars = generateSyntheticDataset("crypto");
  const asOf = bars.BTC![bars.BTC!.length - 1]!.date;

  const cryptoHoldings = state.holdings
    .filter((h) => h.assetClass === "crypto")
    .map((h) => ({
      asset: h.symbol,
      quantity: new Decimal(h.quantity),
      priceUsd: new Decimal(h.priceUsd),
      valueUsd: new Decimal(h.valueUsd),
      firstSaleApproved: h.firstSaleApproved,
    }));

  const managerRes = evaluateHoldingsManager({
    holdings: cryptoHoldings,
    markets: {
      SOL: { asset: "SOL", rank: 5, hasUsdtPair: true, vol24hUsd: 1_500_000_000, priceUsd: 185 },
      OLDCOIN: { asset: "OLDCOIN", rank: 220, hasUsdtPair: true, vol24hUsd: 1_200_000, priceUsd: 0.2 },
    },
    bars,
    asOf,
  });

  const dcaIntents = decideCryptoDca({
    bars,
    asOf,
    positions: {},
    budgetAvailableUsd: new Decimal(7.5),
    fearGreedIndex: 52,
    cfg: {
      weights: { BTC: 0.6, ETH: 0.4 },
      minOrderUsd: 5,
      maxOrderUsd: 25,
      minMultiplier: 0.5,
      maxMultiplier: 1.5,
    },
  });

  const allIntents = [...managerRes.intents, ...dcaIntents].map((i) => ({
    symbol: i.symbol,
    side: i.side,
    strategyId: i.strategyId,
    notionalUsd: i.notionalUsd.toNumber(),
    explanation: templateTradeExplanation(i),
  }));

  const db = tryGetDb();
  if (db) {
    try {
      await db
        .update(jobRuns)
        .set({ status: "completed", finishedAt: new Date(), result: { intents: allIntents } })
        .where(and(eq(jobRuns.jobName, "cron_crypto"), eq(jobRuns.slot, slot)));
    } catch {
      // Non-fatal
    }
  }

  return NextResponse.json({
    ok: true,
    job: "cron_crypto",
    slot,
    classifiedCount: managerRes.classified.length,
    intents: allIntents,
  });
}
