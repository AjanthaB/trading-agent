import Decimal from "decimal.js";
import { z } from "zod";
import { rsi, sliceBarsAsOf, sma } from "../indicators";
import type { BarsBySymbol, OrderIntent, PositionEntry } from "../types";

export const rsi2DipConfigSchema = z.object({
  symbol: z.string().default("VOO"),
  safeSymbol: z.string().default("SGOV"),
  trendMaPeriod: z.number().int().positive().default(200),
  exitMaPeriod: z.number().int().positive().default(5),
  rsiPeriod: z.number().int().positive().default(2),
  entryRsiThreshold: z.number().positive().default(10),
  maxHoldDays: z.number().int().positive().default(10),
  stopLossPct: z.number().positive().default(0.08), // -8% stop loss
  minOrderUsd: z.number().positive().default(1),
});

export type Rsi2DipConfig = z.infer<typeof rsi2DipConfigSchema>;

/**
 * S3: RSI(2) Dip Buying (Connors) — built and tested, disabled by default.
 * Entry: close > 200DMA AND RSI(2) < 10.
 * Exit: close > 5DMA OR held >= 10 trading days OR drawdown <= -8% from cost basis.
 */
export function decideRsi2Dip(input: {
  bars: BarsBySymbol;
  asOf: string;
  positions: Record<string, PositionEntry>;
  cash: Decimal;
  daysHeld?: number;
  cfg?: Partial<Rsi2DipConfig>;
}): OrderIntent[] {
  const cfg = rsi2DipConfigSchema.parse(input.cfg ?? {});
  const history = sliceBarsAsOf(input.bars[cfg.symbol] ?? [], input.asOf);
  const closes = history.map((b) => b.close);
  if (closes.length < cfg.trendMaPeriod + 1) return [];

  const latestClose = closes[closes.length - 1]!;
  const sma200 = sma(closes, cfg.trendMaPeriod);
  const sma5 = sma(closes, cfg.exitMaPeriod);
  const rsi2 = rsi(closes, cfg.rsiPeriod);
  if (sma200 === null || sma5 === null || rsi2 === null) return [];

  const pos = input.positions[cfg.symbol];
  const holdingVal = pos ? pos.quantity.mul(latestClose) : new Decimal(0);

  if (holdingVal.gte(cfg.minOrderUsd) && pos) {
    const avgEntry = pos.costBasisUsd.div(pos.quantity).toNumber();
    const pnlPct = avgEntry > 0 ? (latestClose - avgEntry) / avgEntry : 0;
    const hitExitMa = latestClose > sma5;
    const hitTimeStop = (input.daysHeld ?? 0) >= cfg.maxHoldDays;
    const hitStopLoss = pnlPct <= -cfg.stopLossPct;

    if (hitExitMa || hitTimeStop || hitStopLoss) {
      const trigger = hitStopLoss ? "stop_loss" : hitTimeStop ? "time_stop" : "mean_reversion";
      return [
        {
          strategyId: "s3_rsi2",
          sleeve: "satellite",
          assetClass: "equity",
          symbol: cfg.symbol,
          side: "sell",
          notionalUsd: holdingVal.toDecimalPlaces(2, Decimal.ROUND_DOWN),
          sellAll: true,
          orderType: "market",
          leverage: 1,
          reason: `S3 exit (${trigger}): selling ${cfg.symbol} at $${latestClose.toFixed(2)} (PnL ${(pnlPct * 100).toFixed(1)}%, 5DMA $${sma5.toFixed(2)}).`,
          decisionContext: { asOf: input.asOf, trigger, close: latestClose, sma5, rsi2, pnlPct, daysHeld: input.daysHeld ?? 0 },
        },
      ];
    }
    return [];
  }

  // Entry condition: uptrend + sharp short-term oversold dip
  if (latestClose > sma200 && rsi2 < cfg.entryRsiThreshold && input.cash.gte(cfg.minOrderUsd)) {
    return [
      {
        strategyId: "s3_rsi2",
        sleeve: "satellite",
        assetClass: "equity",
        symbol: cfg.symbol,
        side: "buy",
        notionalUsd: input.cash.toDecimalPlaces(2, Decimal.ROUND_DOWN),
        orderType: "market",
        leverage: 1,
        reason: `S3 dip entry: ${cfg.symbol} is above 200DMA ($${sma200.toFixed(2)}) with RSI(2)=${rsi2.toFixed(1)} (<${cfg.entryRsiThreshold}).`,
        decisionContext: { asOf: input.asOf, close: latestClose, sma200, sma5, rsi2 },
      },
    ];
  }

  return [];
}
