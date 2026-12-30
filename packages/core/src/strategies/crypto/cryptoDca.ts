import Decimal from "decimal.js";
import { z } from "zod";
import { sliceBarsAsOf, sma } from "../../indicators";
import { clamp } from "../coreSmartDca";
import type { BarsBySymbol, OrderIntent, PositionEntry } from "../../types";

export const cryptoDcaConfigSchema = z.object({
  weights: z.record(z.string(), z.number().positive()).default({
    BTC: 0.6,
    ETH: 0.4,
  }),
  minOrderUsd: z.number().min(5).default(5),
  maxOrderUsd: z.number().positive().default(25),
  minMultiplier: z.number().positive().default(0.5),
  maxMultiplier: z.number().positive().default(1.5),
});

export type CryptoDcaConfig = z.infer<typeof cryptoDcaConfigSchema>;

export interface CryptoDcaInput {
  bars: BarsBySymbol;
  asOf: string;
  positions: Record<string, PositionEntry>;
  budgetAvailableUsd: Decimal;
  /** Crypto Fear & Greed Index (0..100) */
  fearGreedIndex?: number;
  aiSentiment?: Record<string, number>;
  cfg: CryptoDcaConfig;
}

export function computeCryptoDcaMultiplier(params: {
  price: number;
  sma200: number | null;
  fearGreedIndex?: number;
  aiSentimentScore?: number;
  minMultiplier?: number;
  maxMultiplier?: number;
}): {
  multiplier: number;
  trendMult: number;
  fearMult: number;
  aiMult: number;
} {
  let trendMult = 1.0;
  if (params.sma200 !== null && params.sma200 > 0) {
    if (params.price < params.sma200) {
      trendMult = 1.25;
    } else if (params.price > params.sma200 * 1.5) {
      trendMult = 0.75;
    }
  }

  let fearMult = 1.0;
  if (params.fearGreedIndex !== undefined) {
    if (params.fearGreedIndex <= 20) fearMult = 1.2;
    else if (params.fearGreedIndex >= 80) fearMult = 0.8;
  }

  const rawAi = clamp(params.aiSentimentScore ?? 0, -1, 1);
  const aiMult = 1.0 + rawAi * 0.1;

  const minM = params.minMultiplier ?? 0.5;
  const maxM = params.maxMultiplier ?? 1.5;
  const multiplier = Number(clamp(trendMult * fearMult * aiMult, minM, maxM).toFixed(4));
  return { multiplier, trendMult, fearMult, aiMult };
}

/**
 * C-DCA: Accrues $7.50/month and buys the most underweight of BTC/ETH
 * ONLY once at least $5 (Binance minimum notional) is available.
 */
export function decideCryptoDca(input: CryptoDcaInput): OrderIntent[] {
  const cfg = cryptoDcaConfigSchema.parse(input.cfg);
  if (input.budgetAvailableUsd.lt(cfg.minOrderUsd)) {
    return [];
  }

  const symbols = Object.keys(cfg.weights);
  if (symbols.length === 0) return [];
  const weightSum = symbols.reduce((acc, s) => acc + (cfg.weights[s] ?? 0), 0);

  let totalValue = new Decimal(0);
  const prices: Record<string, number> = {};
  const sma200Map: Record<string, number | null> = {};
  const values: Record<string, Decimal> = {};

  for (const s of symbols) {
    const closes = sliceBarsAsOf(input.bars[s] ?? [], input.asOf).map((b) => b.close);
    const price = closes[closes.length - 1];
    if (price === undefined || price <= 0) continue;
    prices[s] = price;
    sma200Map[s] = sma(closes, 200);
    const qty = input.positions[s]?.quantity ?? new Decimal(0);
    const val = qty.mul(price);
    values[s] = val;
    totalValue = totalValue.plus(val);
  }

  const tradable = symbols.filter((s) => prices[s] !== undefined);
  if (tradable.length === 0) return [];

  let chosen = tradable[0]!;
  let maxGap = -Infinity;
  for (const s of tradable) {
    const target = (cfg.weights[s] ?? 0) / weightSum;
    const current = totalValue.gt(0)
      ? (values[s] ?? new Decimal(0)).div(totalValue).toNumber()
      : 0;
    const gap = target - current;
    if (gap > maxGap) {
      maxGap = gap;
      chosen = s;
    }
  }

  const price = prices[chosen]!;
  const sma200 = sma200Map[chosen] ?? null;
  const aiScore = input.aiSentiment?.[chosen] ?? 0;

  const mult = computeCryptoDcaMultiplier({
    price,
    sma200,
    fearGreedIndex: input.fearGreedIndex,
    aiSentimentScore: aiScore,
    minMultiplier: cfg.minMultiplier,
    maxMultiplier: cfg.maxMultiplier,
  });

  // Spend accrued cash scaled by multiplier, always staying >= minOrderUsd if available >= minOrderUsd
  const scaled = input.budgetAvailableUsd
    .mul(mult.multiplier)
    .toDecimalPlaces(2, Decimal.ROUND_DOWN);
  const capped = Decimal.min(
    Decimal.max(scaled, new Decimal(cfg.minOrderUsd)),
    input.budgetAvailableUsd,
    new Decimal(cfg.maxOrderUsd)
  ).toDecimalPlaces(2, Decimal.ROUND_DOWN);

  if (capped.lt(cfg.minOrderUsd)) return [];

  return [
    {
      strategyId: "c_dca",
      sleeve: "crypto",
      assetClass: "crypto",
      symbol: chosen,
      side: "buy",
      notionalUsd: capped,
      orderType: "market",
      leverage: 1,
      reason: `Crypto DCA buy of underweight ${chosen} ($${capped.toFixed(2)}) at ${mult.multiplier}x multiplier.`,
      decisionContext: {
        asOf: input.asOf,
        symbol: chosen,
        price,
        sma200,
        fearGreedIndex: input.fearGreedIndex ?? null,
        aiSentimentScore: aiScore,
        multiplier: mult.multiplier,
        trendMult: mult.trendMult,
        fearMult: mult.fearMult,
        aiMult: mult.aiMult,
        availableUsd: input.budgetAvailableUsd.toNumber(),
      },
    },
  ];
}
