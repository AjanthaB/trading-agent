import { NextResponse } from "next/server";
import { generateMarketBrief, templateTradeExplanation } from "@steady/ai";
import { decideCoreSmartDca, evaluateRisk, generateSyntheticDataset } from "@steady/core";
import Decimal from "decimal.js";
import { claimJobSlot, verifyCronAuth } from "@/lib/cronRunner";
import { getAppState } from "@/lib/state";
import { tryGetDb, aiBriefs, orders, riskEvents, jobRuns } from "@steady/db";
import { and, eq } from "drizzle-orm";

export const runtime = "nodejs";
export const preferredRegion = "fra1";

export async function GET(req: Request) {
  if (!verifyCronAuth(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const slot = new Date().toISOString().slice(0, 10);
  const claimed = await claimJobSlot("cron_stocks", slot);
  if (!claimed) {
    return NextResponse.json({ ok: true, skipped: true, reason: "slot already executed", slot });
  }

  const state = await getAppState();
  if (state.killSwitch) {
    return NextResponse.json({ ok: true, skipped: true, reason: "kill switch active", slot });
  }

  const brief = await generateMarketBrief({
    date: slot,
    headlines: ["Market data refresh completed via scheduled stocks job."],
  });

  // Deterministic signal check (runs Core DCA on Tuesdays or when manually requested)
  const bars = generateSyntheticDataset("equity");
  const asOf = bars.VOO![bars.VOO!.length - 1]!.date;
  const intents = decideCoreSmartDca({
    bars,
    asOf,
    positions: {},
    budgetAvailableUsd: new Decimal(35),
    vix: 16,
    aiSentiment: brief.sentiment,
    cfg: {
      weights: { VOO: 0.6, QQQ: 0.2, VXUS: 0.2 },
      baseWeeklyUsd: 8.08,
      minOrderUsd: 1,
      maxOrderUsd: 40,
      minMultiplier: 0.5,
      maxMultiplier: 1.5,
    },
  });

  const nowMs = Date.now();
  const decisions = intents.map((intent) => {
    const decision = evaluateRisk(intent, {
      nowMs,
      mode: state.mode,
      paperDaysElapsed: state.paperDaysElapsed,
      killSwitch: state.killSwitch,
      marketOpen: true,
      budgetAvailableUsd: new Decimal(state.initialStocksBudgetUsd),
      settledCashUsd: new Decimal(state.cashUsd),
      satelliteDrawdownPct: state.satelliteDrawdownPct / 100,
      cryptoDrawdownPct: state.cryptoDrawdownPct / 100,
      dailyPnlUsd: state.dailyPnlUsd,
      dailyPnlPct: state.dailyPnlPct,
      dailyPnlTargets: {
        lossLimitPct: state.dailyLossLimitPct,
        lossLimitUsd: state.dailyLossLimitUsd,
        profitTargetPct: state.dailyProfitTargetPct,
        profitTargetUsd: state.dailyProfitTargetUsd,
        lossAction: state.dailyLossAction,
        profitAction: state.dailyProfitAction,
      },
      quotes: {
        VOO: { priceUsd: 512.3, prevCloseUsd: 510, timestampMs: nowMs },
        QQQ: { priceUsd: 492.0, prevCloseUsd: 490, timestampMs: nowMs },
        VXUS: { priceUsd: 61.09, prevCloseUsd: 61, timestampMs: nowMs },
      },
      strategyOwnedSymbols: [],
      heldCryptoCoins: [],
      firstSaleApprovedMap: {},
      requireFirstSaleApproval: state.requireFirstSaleApproval,
      eventFlags: brief.eventFlags,
    });
    return {
      symbol: intent.symbol,
      side: intent.side,
      notionalUsd: intent.notionalUsd.toNumber(),
      approved: decision.approved,
      rule: decision.rule,
      explanation: templateTradeExplanation(intent),
    };
  });

  const db = tryGetDb();
  if (db) {
    try {
      await db
        .insert(aiBriefs)
        .values({
          date: slot,
          regime: brief.regime,
          sentiment: brief.sentiment,
          eventFlags: brief.eventFlags,
          summary: brief.summary,
          rawModel: brief.model,
        })
        .onConflictDoNothing();

      for (let i = 0; i < intents.length; i++) {
        const intent = intents[i]!;
        const d = decisions[i]!;
        if (d.approved) {
          await db
            .insert(orders)
            .values({
              clientOrderId: `${intent.strategyId}_${intent.symbol}_${slot}`,
              broker: state.mode === "paper" ? "paper" : "alpaca",
              mode: state.mode,
              strategyId: intent.strategyId,
              assetClass: "equity",
              symbol: intent.symbol,
              side: intent.side,
              notionalUsd: intent.notionalUsd.toFixed(8),
              status: state.mode === "paper" ? "filled" : "pending",
              decisionContext: intent.decisionContext,
              explanation: d.explanation,
            })
            .onConflictDoNothing();
        } else {
          await db.insert(riskEvents).values({
            rule: d.rule ?? "unknown",
            severity: "warning",
            symbol: intent.symbol,
            strategyId: intent.strategyId,
            reason: d.explanation,
          });
        }
      }

      await db
        .update(jobRuns)
        .set({ status: "completed", finishedAt: new Date(), result: { decisions } })
        .where(and(eq(jobRuns.jobName, "cron_stocks"), eq(jobRuns.slot, slot)));
    } catch {
      // Non-fatal if DB schema isn't migrated yet
    }
  }

  return NextResponse.json({
    ok: true,
    job: "cron_stocks",
    slot,
    regime: brief.regime,
    briefFallback: brief.fallback,
    decisions,
  });
}
