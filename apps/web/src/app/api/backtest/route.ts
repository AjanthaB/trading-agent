import { NextResponse } from "next/server";
import { z } from "zod";
import { generateSyntheticDataset, runWalkForward, type StrategyId } from "@steady/core";
import { requireOwnerSession } from "@/lib/require-owner";

const schema = z.object({
  strategyId: z
    .enum(["core_dca", "s1_trend200", "s2_dual_momentum", "s3_rsi2", "c1_trend200"])
    .default("s1_trend200"),
  initialCapitalUsd: z.number().min(100).max(1_000_000).default(1000),
});

export async function POST(req: Request) {
  const auth = await requireOwnerSession();
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid backtest parameters" }, { status: 400 });
  }

  const kind = parsed.data.strategyId.startsWith("c") ? "crypto" : "equity";
  const bars = generateSyntheticDataset(kind);
  const report = runWalkForward({
    strategyId: parsed.data.strategyId as StrategyId,
    bars,
    initialCapitalUsd: parsed.data.initialCapitalUsd,
  });

  // Downsample curve to <= 180 points for fast chart rendering
  const stride = Math.max(1, Math.floor(report.fullPeriod.curve.length / 180));
  const chartPoints = report.fullPeriod.curve
    .filter((_, idx) => idx % stride === 0 || idx === report.fullPeriod.curve.length - 1)
    .map((pt) => {
      const bench = report.fullPeriod.benchmarkCurve.find((b) => b.date === pt.date);
      return {
        date: pt.date,
        strategy: pt.equity,
        benchmark: bench?.equity ?? pt.equity,
      };
    });

  return NextResponse.json({
    strategyId: report.strategyId,
    splitDate: report.splitDate,
    metrics: report.fullPeriod.metrics,
    benchmark: report.fullPeriod.benchmarkBuyAndHold,
    inSample: report.inSample.metrics,
    outOfSample: report.outOfSample.metrics,
    gate: report.gate,
    tradesCount: report.fullPeriod.trades.length,
    chartPoints,
  });
}
