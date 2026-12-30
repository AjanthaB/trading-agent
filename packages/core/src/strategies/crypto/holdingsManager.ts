import Decimal from "decimal.js";
import { classifyCoin } from "./classifier";
import { evaluateCryptoTrendSignal, type CryptoTrend200Config } from "./cryptoTrend200";
import type { BarsBySymbol, CoinMarket, Holding, OrderIntent } from "../../types";

export interface HoldingsManagerConfig {
  maxEligibleWeightPct: number; // default 0.25 (25% of crypto total)
  trimCooldownDays: number; // default 30 days
  windDownMaxDays: number; // default 90 days
  minOrderUsd: number; // default 5 (Binance min)
  trendCfg?: CryptoTrend200Config;
}

export const DEFAULT_HOLDINGS_MANAGER_CONFIG: HoldingsManagerConfig = {
  maxEligibleWeightPct: 0.25,
  trimCooldownDays: 30,
  windDownMaxDays: 90,
  minOrderUsd: 5,
};

function daysBetween(startDate: string, endDate: string): number {
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.floor((end - start) / 86_400_000);
}

/**
 * Coordinates existing imported Binance coins:
 * - Classifies each holding (core / eligible / wind_down / stable / dust).
 * - Wind-down coins: never re-bought; sold to USDT on first C1 sell signal OR after 90 days.
 * - Eligible alts: trimmed down to 25% of crypto total at most once every 30 days.
 * - Core & Eligible coins: exited to USDT on C1 sell signal.
 */
export function evaluateHoldingsManager(params: {
  holdings: Holding[];
  markets: Record<string, CoinMarket>;
  bars: BarsBySymbol;
  asOf: string;
  cfg?: Partial<HoldingsManagerConfig>;
}): {
  classified: Holding[];
  intents: OrderIntent[];
} {
  const cfg: HoldingsManagerConfig = {
    ...DEFAULT_HOLDINGS_MANAGER_CONFIG,
    ...params.cfg,
  };

  const classified = params.holdings.map((h) => ({
    ...h,
    coinClass: classifyCoin(h, params.markets[h.asset]),
  }));

  const totalCryptoUsd = classified.reduce(
    (sum, h) => sum.plus(h.coinClass === "dust" ? 0 : h.valueUsd),
    new Decimal(0)
  );

  const intents: OrderIntent[] = [];

  for (const h of classified) {
    if (h.coinClass === "stable" || h.coinClass === "dust") continue;
    if (h.valueUsd.lt(cfg.minOrderUsd)) continue;

    const trend = evaluateCryptoTrendSignal(params.bars, h.asset, params.asOf, cfg.trendCfg);

    // 1. Wind-down coins: exit on first C1 sell signal OR after windDownMaxDays (90 days)
    if (h.coinClass === "wind_down") {
      const heldDays = h.firstSeenDate ? daysBetween(h.firstSeenDate, params.asOf) : 0;
      const shouldExitByTime = heldDays >= cfg.windDownMaxDays;
      const shouldExitByTrend = trend.signal === "below";

      if (shouldExitByTrend || shouldExitByTime) {
        intents.push({
          strategyId: "crypto_holdings_manager",
          sleeve: "crypto",
          assetClass: "crypto",
          symbol: h.asset,
          side: "sell",
          notionalUsd: h.valueUsd.toDecimalPlaces(2, Decimal.ROUND_DOWN),
          sellAll: true,
          isExistingCoinSale: true,
          orderType: "market",
          leverage: 1,
          reason: shouldExitByTrend
            ? `Wind-down coin ${h.asset} triggered 200DMA sell signal. Selling to USDT (proceeds rotate to BTC/ETH).`
            : `Wind-down coin ${h.asset} reached ${heldDays}-day limit (>= ${cfg.windDownMaxDays}d). Selling to USDT.`,
          decisionContext: {
            asOf: params.asOf,
            symbol: h.asset,
            coinClass: "wind_down",
            trigger: shouldExitByTrend ? "c1_sell" : "max_days",
            heldDays,
            close: trend.latestClose,
            sma200: trend.sma200,
          },
        });
      }
      continue;
    }

    // 2. Core & Eligible: exit on C1 sell signal
    if (trend.signal === "below") {
      intents.push({
        strategyId: "c1_trend200",
        sleeve: "crypto",
        assetClass: "crypto",
        symbol: h.asset,
        side: "sell",
        notionalUsd: h.valueUsd.toDecimalPlaces(2, Decimal.ROUND_DOWN),
        sellAll: true,
        isExistingCoinSale: true,
        orderType: "market",
        leverage: 1,
        reason: `C1 trend exit for ${h.asset}: closed >3% below 200DMA for 2 days. Selling to USDT.`,
        decisionContext: {
          asOf: params.asOf,
          symbol: h.asset,
          coinClass: h.coinClass,
          signal: trend.signal,
          close: trend.latestClose,
          sma200: trend.sma200,
          pctFromMa: trend.pctFromMa,
        },
      });
      continue;
    }

    // 3. Eligible alt concentration trim (>25% of crypto total, max once per 30 days)
    if (h.coinClass === "eligible" && totalCryptoUsd.gt(0)) {
      const weight = h.valueUsd.div(totalCryptoUsd).toNumber();
      const daysSinceTrim = h.lastTrimmedDate
        ? daysBetween(h.lastTrimmedDate, params.asOf)
        : Infinity;

      if (weight > cfg.maxEligibleWeightPct && daysSinceTrim >= cfg.trimCooldownDays) {
        const targetValue = totalCryptoUsd.mul(cfg.maxEligibleWeightPct);
        const excess = h.valueUsd.minus(targetValue).toDecimalPlaces(2, Decimal.ROUND_DOWN);
        if (excess.gte(cfg.minOrderUsd)) {
          intents.push({
            strategyId: "crypto_holdings_manager",
            sleeve: "crypto",
            assetClass: "crypto",
            symbol: h.asset,
            side: "sell",
            notionalUsd: excess,
            isExistingCoinSale: true,
            isConcentrationTrim: true,
            orderType: "market",
            leverage: 1,
            reason: `Concentration trim: ${h.asset} is ${(weight * 100).toFixed(1)}% of crypto portfolio (cap ${Math.round(cfg.maxEligibleWeightPct * 100)}%). Trimming $${excess.toFixed(2)}.`,
            decisionContext: {
              asOf: params.asOf,
              symbol: h.asset,
              coinClass: "eligible",
              weightPct: Number((weight * 100).toFixed(2)),
              maxWeightPct: cfg.maxEligibleWeightPct * 100,
              excessUsd: excess.toNumber(),
            },
          });
        }
      }
    }
  }

  return { classified, intents };
}
