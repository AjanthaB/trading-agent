import Decimal from "decimal.js";
import { z } from "zod";
import { sliceBarsAsOf, trailingReturn } from "../indicators";
import type { BarsBySymbol, OrderIntent, PositionEntry } from "../types";

export const dualMomentumConfigSchema = z.object({
  riskSymbols: z.array(z.string()).default(["VOO", "VXUS"]),
  safeSymbol: z.string().default("SGOV"),
  lookbackDays: z.number().int().positive().default(252), // ~12 months of trading days
  minOrderUsd: z.number().positive().default(1),
  /** When true, only rebalances on the first trading day of a new month */
  monthlyOnly: z.boolean().default(true),
});

export type DualMomentumConfig = z.infer<typeof dualMomentumConfigSchema>;

function isFirstTradingDayOfMonth(bars: { date: string }[], asOf: string): boolean {
  const history = bars.filter((b) => b.date <= asOf);
  if (history.length < 2) return true;
  const currMonth = history[history.length - 1]!.date.slice(0, 7);
  const prevMonth = history[history.length - 2]!.date.slice(0, 7);
  return currMonth !== prevMonth;
}

/**
 * S2: Dual Momentum (Antonacci).
 * On the 1st trading day of each month:
 * - Compare 12-month trailing return of VOO vs VXUS vs SGOV.
 * - Hold whichever equity has the higher 12m return IF it beats SGOV; else hold SGOV.
 */
export function decideDualMomentum(input: {
  bars: BarsBySymbol;
  asOf: string;
  positions: Record<string, PositionEntry>;
  cash: Decimal;
  cfg?: Partial<DualMomentumConfig>;
}): OrderIntent[] {
  const cfg = dualMomentumConfigSchema.parse(input.cfg ?? {});
  const refBars = sliceBarsAsOf(input.bars[cfg.riskSymbols[0] ?? "VOO"] ?? [], input.asOf);
  if (refBars.length <= cfg.lookbackDays) return [];

  if (cfg.monthlyOnly && !isFirstTradingDayOfMonth(refBars, input.asOf)) {
    return [];
  }

  const safeBars = sliceBarsAsOf(input.bars[cfg.safeSymbol] ?? [], input.asOf);
  const safeRet = trailingReturn(safeBars.map((b) => b.close), cfg.lookbackDays) ?? 0;

  const returns: Record<string, number> = { [cfg.safeSymbol]: safeRet };
  let bestRiskSymbol = cfg.riskSymbols[0] ?? "VOO";
  let bestRiskRet = -Infinity;

  for (const sym of cfg.riskSymbols) {
    const closes = sliceBarsAsOf(input.bars[sym] ?? [], input.asOf).map((b) => b.close);
    const ret = trailingReturn(closes, cfg.lookbackDays);
    if (ret === null) return [];
    returns[sym] = ret;
    if (ret > bestRiskRet) {
      bestRiskRet = ret;
      bestRiskSymbol = sym;
    }
  }

  const target = bestRiskRet > safeRet ? bestRiskSymbol : cfg.safeSymbol;
  const allUniverse = [...cfg.riskSymbols, cfg.safeSymbol];
  const intents: OrderIntent[] = [];

  // Sell any held symbol that is not the target
  for (const sym of allUniverse) {
    if (sym === target) continue;
    const pos = input.positions[sym];
    if (!pos || pos.quantity.lte(0)) continue;
    const symBars = sliceBarsAsOf(input.bars[sym] ?? [], input.asOf);
    const price = symBars[symBars.length - 1]?.close;
    if (!price) continue;
    const val = pos.quantity.mul(price).toDecimalPlaces(2, Decimal.ROUND_DOWN);
    if (val.gte(cfg.minOrderUsd)) {
      intents.push({
        strategyId: "s2_dual_momentum",
        sleeve: "satellite",
        assetClass: "equity",
        symbol: sym,
        side: "sell",
        notionalUsd: val,
        sellAll: true,
        orderType: "market",
        leverage: 1,
        reason: `S2 dual momentum rotation: selling ${sym} (${((returns[sym] ?? 0) * 100).toFixed(1)}% 12m) in favor of ${target} (${((returns[target] ?? 0) * 100).toFixed(1)}% 12m).`,
        decisionContext: { asOf: input.asOf, target, returns },
      });
    }
  }

  // Buy target if we have settled cash
  if (input.cash.gte(cfg.minOrderUsd)) {
    intents.push({
      strategyId: "s2_dual_momentum",
      sleeve: "satellite",
      assetClass: "equity",
      symbol: target,
      side: "buy",
      notionalUsd: input.cash.toDecimalPlaces(2, Decimal.ROUND_DOWN),
      orderType: "market",
      leverage: 1,
      reason: `S2 dual momentum buy: allocating to ${target} (${((returns[target] ?? 0) * 100).toFixed(1)}% 12m return vs ${cfg.safeSymbol} ${(safeRet * 100).toFixed(1)}%).`,
      decisionContext: { asOf: input.asOf, target, returns },
    });
  }

  return intents;
}
