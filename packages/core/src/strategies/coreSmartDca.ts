import Decimal from "decimal.js";
import { z } from "zod";
import { sliceBarsAsOf, sma } from "../indicators";
import type { BarsBySymbol, OrderIntent, PositionEntry } from "../types";

export const coreSmartDcaConfigSchema = z.object({
  weights: z.record(z.string(), z.number().positive()).default({
    VOO: 0.6,
    QQQ: 0.2,
    VXUS: 0.2,
  }),
  baseWeeklyUsd: z.number().positive().default(8.08),
  minOrderUsd: z.number().positive().default(1),
  maxOrderUsd: z.number().positive().default(40),
  minMultiplier: z.number().positive().default(0.5),
  maxMultiplier: z.number().positive().default(1.5),
});

export type CoreSmartDcaConfig = z.infer<typeof coreSmartDcaConfigSchema>;

export interface CoreSmartDcaInput {
  bars: BarsBySymbol;
  asOf: string;
  positions: Record<string, PositionEntry>;
  budgetAvailableUsd: Decimal;
  /** Optional initial $100 tranche for weeks 0..3 */
  initialTrancheUsd?: Decimal;
  vix?: number;
  /** Map of symbol -> Gemini sentiment [-1, 1] */
  aiSentiment?: Record<string, number>;
  cfg: CoreSmartDcaConfig;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function computeDcaMultiplier(params: {
  price: number;
  sma200: number | null;
  vix?: number;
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
    } else if (params.price > params.sma200 * 1.2) {
      trendMult = 0.85;
    }
  }

  let fearMult = 1.0;
  if (params.vix !== undefined) {
    if (params.vix >= 30) fearMult = 1.2;
    else if (params.vix <= 13) fearMult = 0.9;
  }

  const rawAi = clamp(params.aiSentimentScore ?? 0, -1, 1);
  // Maps [-1, 1] linearly to [0.9, 1.1]
  const aiMult = 1.0 + rawAi * 0.1;

  const minM = params.minMultiplier ?? 0.5;
  const maxM = params.maxMultiplier ?? 1.5;
  const rawTotal = trendMult * fearMult * aiMult;
  const multiplier = Number(clamp(rawTotal, minM, maxM).toFixed(4));

  return { multiplier, trendMult, fearMult, aiMult };
}

/**
 * Pure, deterministic Core Smart DCA strategy (strictly buy-only).
 * Allocates the weekly amount (plus optional initial tranche) to the most
 * underweight ETF first so the portfolio stays balanced without selling.
 */
export function decideCoreSmartDca(input: CoreSmartDcaInput): OrderIntent[] {
  const cfg = coreSmartDcaConfigSchema.parse(input.cfg);
  const symbols = Object.keys(cfg.weights);
  if (symbols.length === 0) return [];

  // Normalize weights to sum to 1
  const weightSum = symbols.reduce((acc, s) => acc + (cfg.weights[s] ?? 0), 0);
  const normWeights: Record<string, number> = {};
  for (const s of symbols) {
    normWeights[s] = (cfg.weights[s] ?? 0) / weightSum;
  }

  // Compute current market values and target gaps
  let totalValue = new Decimal(0);
  const prices: Record<string, number> = {};
  const sma200Map: Record<string, number | null> = {};
  const values: Record<string, Decimal> = {};

  for (const s of symbols) {
    const history = sliceBarsAsOf(input.bars[s] ?? [], input.asOf);
    const closes = history.map((b) => b.close);
    const latestPrice = closes[closes.length - 1];
    if (latestPrice === undefined || latestPrice <= 0) continue;
    prices[s] = latestPrice;
    sma200Map[s] = sma(closes, 200);
    const qty = input.positions[s]?.quantity ?? new Decimal(0);
    const val = qty.mul(latestPrice);
    values[s] = val;
    totalValue = totalValue.plus(val);
  }

  const tradableSymbols = symbols.filter((s) => prices[s] !== undefined);
  if (tradableSymbols.length === 0) return [];

  // Pick the most underweight symbol relative to target weight
  let chosen = tradableSymbols[0]!;
  let maxUnderweight = -Infinity;
  for (const s of tradableSymbols) {
    const currentWeight = totalValue.gt(0)
      ? (values[s] ?? new Decimal(0)).div(totalValue).toNumber()
      : 0;
    const gap = (normWeights[s] ?? 0) - currentWeight;
    if (gap > maxUnderweight) {
      maxUnderweight = gap;
      chosen = s;
    }
  }

  const price = prices[chosen]!;
  const sma200 = sma200Map[chosen] ?? null;
  const aiScore = input.aiSentiment?.[chosen] ?? input.aiSentiment?.["VOO"] ?? 0;

  const mult = computeDcaMultiplier({
    price,
    sma200,
    vix: input.vix,
    aiSentimentScore: aiScore,
    minMultiplier: cfg.minMultiplier,
    maxMultiplier: cfg.maxMultiplier,
  });

  const basePlusTranche = new Decimal(cfg.baseWeeklyUsd).plus(
    input.initialTrancheUsd ?? new Decimal(0)
  );
  const desired = basePlusTranche.mul(mult.multiplier).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  const capped = Decimal.min(
    desired,
    input.budgetAvailableUsd,
    new Decimal(cfg.maxOrderUsd)
  ).toDecimalPlaces(2, Decimal.ROUND_DOWN);

  if (capped.lt(cfg.minOrderUsd)) return [];

  return [
    {
      strategyId: "core_dca",
      sleeve: "core",
      assetClass: "equity",
      symbol: chosen,
      side: "buy",
      notionalUsd: capped,
      orderType: "market",
      leverage: 1,
      reason: `Smart DCA weekly buy of most underweight ETF (${chosen}, target ${Math.round(
        (normWeights[chosen] ?? 0) * 100
      )}%) at ${mult.multiplier}x multiplier.`,
      decisionContext: {
        asOf: input.asOf,
        symbol: chosen,
        price,
        sma200,
        vix: input.vix ?? null,
        aiSentimentScore: aiScore,
        multiplier: mult.multiplier,
        trendMult: mult.trendMult,
        fearMult: mult.fearMult,
        aiMult: mult.aiMult,
        baseWeeklyUsd: cfg.baseWeeklyUsd,
        initialTrancheUsd: input.initialTrancheUsd?.toNumber() ?? 0,
        underweightGap: Number(maxUnderweight.toFixed(4)),
      },
    },
  ];
}
