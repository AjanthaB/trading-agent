import { NextResponse } from "next/server";
import { CORE_CRYPTO_SYMBOLS, evaluateDailyPnl, STOCK_WHITELIST } from "@steady/core";
import { tryGetDb, orders, riskEvents, jobRuns, portfolioSnapshots } from "@steady/db";
import { and, eq } from "drizzle-orm";
import { claimJobSlot, verifyCronAuth } from "@/lib/cronRunner";
import { getAppState } from "@/lib/state";
import { sendTelegramAlert } from "@/lib/telegram";

export const runtime = "nodejs";
export const preferredRegion = "fra1";

const CORE_STOCK_SET = new Set<string>(["VOO", "QQQ", "VXUS"]);
const CORE_CRYPTO_SET = new Set<string>(CORE_CRYPTO_SYMBOLS);
const SATELLITE_SET = new Set<string>(
  STOCK_WHITELIST.filter((s) => !CORE_STOCK_SET.has(s))
);

export async function GET(req: Request) {
  if (!verifyCronAuth(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const slot = new Date().toISOString().slice(0, 10);
  const state = await getAppState();

  const status = evaluateDailyPnl({
    baselineValueUsd: state.dailyBaselineValueUsd,
    currentValueUsd: state.totalValueUsd,
    targets: {
      lossLimitPct: state.dailyLossLimitPct,
      lossLimitUsd: state.dailyLossLimitUsd,
      profitTargetPct: state.dailyProfitTargetPct,
      profitTargetUsd: state.dailyProfitTargetUsd,
      lossAction: state.dailyLossAction,
      profitAction: state.dailyProfitAction,
    },
  });

  const db = tryGetDb();
  if (db) {
    try {
      const existingSnap = await db
        .select({ id: portfolioSnapshots.id })
        .from(portfolioSnapshots)
        .where(eq(portfolioSnapshots.snapshotDate, slot))
        .limit(1);
      if (existingSnap.length === 0) {
        await db.insert(portfolioSnapshots).values({
          mode: state.mode,
          stocksValueUsd: state.stocksValueUsd.toFixed(8),
          cryptoValueUsd: state.cryptoValueUsd.toFixed(8),
          cashUsd: state.cashUsd.toFixed(8),
          totalValueUsd: state.totalValueUsd.toFixed(8),
          totalInvestedUsd: state.totalInvestedUsd.toFixed(8),
          plainDcaBenchmarkUsd: state.plainDcaBenchmarkUsd.toFixed(8),
          satelliteDrawdownPct: state.satelliteDrawdownPct.toFixed(4),
          cryptoDrawdownPct: state.cryptoDrawdownPct.toFixed(4),
          snapshotDate: slot,
        });
      }
    } catch {
      // Non-fatal snapshot error
    }
  }

  let triggered = false;
  const flattenSymbols: string[] = [];

  if (status.breach !== "none") {
    const jobName = `daily_pnl_${status.breach}`;
    const claimed = await claimJobSlot(jobName, slot);

    if (claimed) {
      triggered = true;
      const rule =
        status.breach === "loss_limit"
          ? "daily_loss_limit"
          : "daily_profit_target";
      const severity = status.breach === "loss_limit" ? "critical" : "info";

      // Identify active non-core positions eligible to flatten when configured
      if (status.action === "pause_and_flatten") {
        for (const h of state.holdings) {
          if (h.valueUsd <= 0) continue;
          const isSatelliteEquity =
            h.assetClass === "equity" &&
            !CORE_STOCK_SET.has(h.symbol) &&
            SATELLITE_SET.has(h.symbol) &&
            h.symbol !== "SGOV" &&
            h.symbol !== "BIL";
          const isEligibleCrypto =
            h.assetClass === "crypto" &&
            (h.coinClass === "eligible" || h.coinClass === "wind_down") &&
            (!state.requireFirstSaleApproval || h.firstSaleApproved) &&
            !CORE_CRYPTO_SET.has(h.symbol);

          if (isSatelliteEquity || isEligibleCrypto) {
            flattenSymbols.push(h.symbol);
          }
        }
      }

      if (db) {
        try {
          await db.insert(riskEvents).values({
            rule,
            severity,
            reason: status.reason ?? `${rule} triggered`,
            context: {
              baselineValueUsd: status.baselineValueUsd,
              currentValueUsd: status.currentValueUsd,
              pnlUsd: status.pnlUsd,
              pnlPct: status.pnlPct,
              action: status.action,
              flattenSymbols,
            },
          });

          if (status.action === "pause_and_flatten") {
            for (const sym of flattenSymbols) {
              const holding = state.holdings.find((h) => h.symbol === sym);
              if (!holding) continue;
              await db
                .insert(orders)
                .values({
                  clientOrderId: `${rule}_${sym}_${slot}`,
                  broker:
                    state.mode === "paper"
                      ? "paper"
                      : holding.assetClass === "crypto"
                        ? "binance"
                        : "alpaca",
                  mode: state.mode,
                  strategyId: rule,
                  assetClass: holding.assetClass,
                  symbol: sym,
                  side: "sell",
                  notionalUsd: holding.valueUsd.toFixed(8),
                  status: state.mode === "paper" ? "filled" : "pending",
                  decisionContext: {
                    baselineValueUsd: status.baselineValueUsd,
                    currentValueUsd: status.currentValueUsd,
                    pnlUsd: status.pnlUsd,
                    pnlPct: status.pnlPct,
                  },
                  explanation: `${status.reason} Recorded ${state.mode} flatten sell for ${sym} (Core ETFs untouched).`,
                })
                .onConflictDoNothing();
            }
          }

          await db
            .update(jobRuns)
            .set({
              status: "completed",
              finishedAt: new Date(),
              result: { status, flattenSymbols },
            })
            .where(and(eq(jobRuns.jobName, jobName), eq(jobRuns.slot, slot)));
        } catch {
          // Non-fatal
        }
      }

      const alertLines = [
        `Steady Daily P&L Alert (${state.mode.toUpperCase()})`,
        status.reason ?? `${rule} hit`,
        `Baseline: $${status.baselineValueUsd.toFixed(2)} -> Current: $${status.currentValueUsd.toFixed(2)}`,
        `Today P&L: ${status.pnlUsd >= 0 ? "+" : ""}$${status.pnlUsd.toFixed(2)} (${status.pnlPct >= 0 ? "+" : ""}${status.pnlPct.toFixed(2)}%)`,
        `Action: ${status.action === "pause_and_flatten" ? `Pause buys + flatten (${flattenSymbols.join(", ") || "no eligible active positions"})` : "Pause new buys for rest of UTC day"}`,
      ];
      await sendTelegramAlert(alertLines.join("\n")).catch(() => false);
    }
  }

  return NextResponse.json({
    ok: true,
    job: "daily_pnl_check",
    slot,
    status,
    triggered,
    flattenSymbols,
  });
}
