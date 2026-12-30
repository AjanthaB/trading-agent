import Decimal from "decimal.js";
import { z } from "zod";
import { sliceBarsAsOf, smaAtOffset } from "../indicators";
import type { BarsBySymbol, OrderIntent, PositionEntry } from "../types";

export const trendFilter200ConfigSchema = z.object({
  riskSymbol: z.string().default("VOO"),
  safeSymbol: z.string().default("SGOV"),
  maPeriod: z.number().int().positive().default(200),
  bandPct: z.number().positive().default(0.02), // ±2% band
  confirmDays: z.number().int().positive().default(2),
  minOrderUsd: z.number().positive().default(1),
});

export type TrendFilter200Config = z.infer<typeof trendFilter200ConfigSchema>;

/**
 * S1: 200-day Trend Filter (Faber).
 * - Risk asset closes >2% above 200DMA for 2 consecutive days → hold risk asset (VOO).
 * - Risk asset closes >2% below 200DMA for 2 consecutive days → sell risk asset, hold SGOV.
 */
export function decideTrendFilter200(input: {
  bars: BarsBySymbol;
  asOf: string;
  positions: Record<string, PositionEntry>;
  cash: Decimal;
  cfg?: Partial<TrendFilter200Config>;
}): OrderIntent[] {
  const cfg = trendFilter200ConfigSchema.parse(input.cfg ?? {});
  const riskBars = sliceBarsAsOf(input.bars[cfg.riskSymbol] ?? [], input.asOf);
  const safeBars = sliceBarsAsOf(input.bars[cfg.safeSymbol] ?? [], input.asOf);

  const closes = riskBars.map((b) => b.close);
  if (closes.length < cfg.maPeriod + cfg.confirmDays - 1) return [];

  let allAbove = true;
  let allBelow = true;
  let latestClose = 0;
  let latestMa = 0;

  for (let offset = 0; offset < cfg.confirmDays; offset++) {
    const close = closes[closes.length - 1 - offset];
    const ma = smaAtOffset(closes, cfg.maPeriod, offset);
    if (close === undefined || ma === null || ma <= 0) return [];
    if (offset === 0) {
      latestClose = close;
      latestMa = ma;
    }
    if (close <= ma * (1 + cfg.bandPct)) allAbove = false;
    if (close >= ma * (1 - cfg.bandPct)) allBelow = false;
  }

  const safePrice = safeBars[safeBars.length - 1]?.close ?? 100;
  const riskPos = input.positions[cfg.riskSymbol];
  const safePos = input.positions[cfg.safeSymbol];
  const riskVal = riskPos ? riskPos.quantity.mul(latestClose) : new Decimal(0);
  const safeVal = safePos ? safePos.quantity.mul(safePrice) : new Decimal(0);
  const intents: OrderIntent[] = [];

  if (allAbove) {
    if (safeVal.gte(cfg.minOrderUsd)) {
      intents.push({
        strategyId: "s1_trend200",
        sleeve: "satellite",
        assetClass: "equity",
        symbol: cfg.safeSymbol,
        side: "sell",
        notionalUsd: safeVal.toDecimalPlaces(2, Decimal.ROUND_DOWN),
        sellAll: true,
        orderType: "market",
        leverage: 1,
        reason: `S1 risk-on: ${cfg.riskSymbol} closed >${Math.round(cfg.bandPct * 100)}% above ${cfg.maPeriod}DMA for ${cfg.confirmDays} days. Exiting ${cfg.safeSymbol}.`,
        decisionContext: { asOf: input.asOf, close: latestClose, sma200: latestMa, signal: "risk_on" },
      });
    }
    if (riskVal.lt(cfg.minOrderUsd) && input.cash.gte(cfg.minOrderUsd)) {
      intents.push({
        strategyId: "s1_trend200",
        sleeve: "satellite",
        assetClass: "equity",
        symbol: cfg.riskSymbol,
        side: "buy",
        notionalUsd: input.cash.toDecimalPlaces(2, Decimal.ROUND_DOWN),
        orderType: "market",
        leverage: 1,
        reason: `S1 risk-on: buying ${cfg.riskSymbol} above ${cfg.maPeriod}DMA (+${(((latestClose - latestMa) / latestMa) * 100).toFixed(1)}%).`,
        decisionContext: { asOf: input.asOf, close: latestClose, sma200: latestMa, signal: "risk_on" },
      });
    }
  } else if (allBelow) {
    if (riskVal.gte(cfg.minOrderUsd)) {
      intents.push({
        strategyId: "s1_trend200",
        sleeve: "satellite",
        assetClass: "equity",
        symbol: cfg.riskSymbol,
        side: "sell",
        notionalUsd: riskVal.toDecimalPlaces(2, Decimal.ROUND_DOWN),
        sellAll: true,
        orderType: "market",
        leverage: 1,
        reason: `S1 risk-off: ${cfg.riskSymbol} closed >${Math.round(cfg.bandPct * 100)}% below ${cfg.maPeriod}DMA for ${cfg.confirmDays} days. Rotating to ${cfg.safeSymbol}.`,
        decisionContext: { asOf: input.asOf, close: latestClose, sma200: latestMa, signal: "risk_off" },
      });
    }
    if (safeVal.lt(cfg.minOrderUsd) && input.cash.gte(cfg.minOrderUsd)) {
      intents.push({
        strategyId: "s1_trend200",
        sleeve: "satellite",
        assetClass: "equity",
        symbol: cfg.safeSymbol,
        side: "buy",
        notionalUsd: input.cash.toDecimalPlaces(2, Decimal.ROUND_DOWN),
        orderType: "market",
        leverage: 1,
        reason: `S1 risk-off: parking cash in ${cfg.safeSymbol} (T-bills).`,
        decisionContext: { asOf: input.asOf, close: latestClose, sma200: latestMa, signal: "risk_off" },
      });
    }
  } else if (riskVal.lt(cfg.minOrderUsd) && safeVal.lt(cfg.minOrderUsd) && input.cash.gte(cfg.minOrderUsd)) {
    // Initial deployment into whichever side of the MA we are currently on
    const target = latestClose >= latestMa ? cfg.riskSymbol : cfg.safeSymbol;
    intents.push({
      strategyId: "s1_trend200",
      sleeve: "satellite",
      assetClass: "equity",
      symbol: target,
      side: "buy",
      notionalUsd: input.cash.toDecimalPlaces(2, Decimal.ROUND_DOWN),
      orderType: "market",
      leverage: 1,
      reason: `S1 initial allocation into ${target} based on ${cfg.maPeriod}DMA trend.`,
      decisionContext: { asOf: input.asOf, close: latestClose, sma200: latestMa, signal: "initial" },
    });
  }

  return intents;
}
