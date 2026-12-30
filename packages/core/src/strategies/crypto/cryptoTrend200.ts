import Decimal from "decimal.js";
import { z } from "zod";
import { sliceBarsAsOf, smaAtOffset } from "../../indicators";
import type { BarsBySymbol, CoinClass, OrderIntent } from "../../types";

export const cryptoTrend200ConfigSchema = z.object({
  maPeriod: z.number().int().positive().default(200),
  bandPct: z.number().positive().default(0.03), // ±3% band
  confirmDays: z.number().int().positive().default(2),
  minOrderUsd: z.number().min(5).default(5),
});

export type CryptoTrend200Config = z.infer<typeof cryptoTrend200ConfigSchema>;

export type TrendSignalState = "above" | "below" | "neutral";

/**
 * Evaluates C1 200-day trend signal for a single coin using strictly bars <= asOf.
 */
export function evaluateCryptoTrendSignal(
  bars: BarsBySymbol,
  symbol: string,
  asOf: string,
  cfg: CryptoTrend200Config = { maPeriod: 200, bandPct: 0.03, confirmDays: 2, minOrderUsd: 5 }
): {
  signal: TrendSignalState;
  latestClose: number | null;
  sma200: number | null;
  pctFromMa: number | null;
} {
  const history = sliceBarsAsOf(bars[symbol] ?? [], asOf);
  const closes = history.map((b) => b.close);
  if (closes.length < cfg.maPeriod + cfg.confirmDays - 1) {
    return { signal: "neutral", latestClose: null, sma200: null, pctFromMa: null };
  }

  let allAbove = true;
  let allBelow = true;
  let latestClose: number | null = null;
  let latestSma: number | null = null;

  for (let offset = 0; offset < cfg.confirmDays; offset++) {
    const close = closes[closes.length - 1 - offset];
    const ma = smaAtOffset(closes, cfg.maPeriod, offset);
    if (close === undefined || ma === null || ma <= 0) {
      return { signal: "neutral", latestClose: null, sma200: null, pctFromMa: null };
    }
    if (offset === 0) {
      latestClose = close;
      latestSma = ma;
    }
    if (close <= ma * (1 + cfg.bandPct)) allAbove = false;
    if (close >= ma * (1 - cfg.bandPct)) allBelow = false;
  }

  const pctFromMa =
    latestClose !== null && latestSma !== null && latestSma > 0
      ? (latestClose - latestSma) / latestSma
      : null;

  if (allAbove) return { signal: "above", latestClose, sma200: latestSma, pctFromMa };
  if (allBelow) return { signal: "below", latestClose, sma200: latestSma, pctFromMa };
  return { signal: "neutral", latestClose, sma200: latestSma, pctFromMa };
}

/**
 * Generates C1 order intent for one coin given its current class and holding value.
 * - Wind-down coins are NEVER re-bought.
 * - Core & Eligible coins sell to USDT on `below`, and re-buy from reserved USDT on `above`.
 */
export function decideCryptoTrendForCoin(params: {
  symbol: string;
  coinClass: CoinClass;
  holdingValueUsd: Decimal;
  availableUsdtForCoin: Decimal;
  bars: BarsBySymbol;
  asOf: string;
  isExistingCoin?: boolean;
  cfg?: CryptoTrend200Config;
}): OrderIntent[] {
  const cfg = cryptoTrend200ConfigSchema.parse(params.cfg ?? {});
  if (params.coinClass === "stable" || params.coinClass === "dust") return [];

  const evalRes = evaluateCryptoTrendSignal(params.bars, params.symbol, params.asOf, cfg);

  if (evalRes.signal === "below" && params.holdingValueUsd.gte(cfg.minOrderUsd)) {
    return [
      {
        strategyId: "c1_trend200",
        sleeve: "crypto",
        assetClass: "crypto",
        symbol: params.symbol,
        side: "sell",
        notionalUsd: params.holdingValueUsd.toDecimalPlaces(2, Decimal.ROUND_DOWN),
        sellAll: true,
        isExistingCoinSale: params.isExistingCoin ?? false,
        orderType: "market",
        leverage: 1,
        reason: `C1 trend exit: ${params.symbol} closed >${Math.round(cfg.bandPct * 100)}% below ${cfg.maPeriod}DMA for ${cfg.confirmDays} consecutive days. Rotating to USDT.`,
        decisionContext: {
          asOf: params.asOf,
          symbol: params.symbol,
          coinClass: params.coinClass,
          signal: evalRes.signal,
          close: evalRes.latestClose,
          sma200: evalRes.sma200,
          pctFromMa: evalRes.pctFromMa,
        },
      },
    ];
  }

  // Never re-buy wind-down coins
  if (params.coinClass === "wind_down") return [];

  if (
    evalRes.signal === "above" &&
    params.holdingValueUsd.lt(cfg.minOrderUsd) &&
    params.availableUsdtForCoin.gte(cfg.minOrderUsd)
  ) {
    return [
      {
        strategyId: "c1_trend200",
        sleeve: "crypto",
        assetClass: "crypto",
        symbol: params.symbol,
        side: "buy",
        notionalUsd: params.availableUsdtForCoin.toDecimalPlaces(2, Decimal.ROUND_DOWN),
        orderType: "market",
        leverage: 1,
        reason: `C1 trend re-entry: ${params.symbol} closed >${Math.round(cfg.bandPct * 100)}% above ${cfg.maPeriod}DMA for ${cfg.confirmDays} consecutive days.`,
        decisionContext: {
          asOf: params.asOf,
          symbol: params.symbol,
          coinClass: params.coinClass,
          signal: evalRes.signal,
          close: evalRes.latestClose,
          sma200: evalRes.sma200,
          pctFromMa: evalRes.pctFromMa,
        },
      },
    ];
  }

  return [];
}
