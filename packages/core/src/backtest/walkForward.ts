import { runBacktest, type BacktestResult } from "./backtester";
import type { BarsBySymbol, StrategyId } from "../types";

export interface WalkForwardReport {
  strategyId: StrategyId;
  splitDate: string;
  inSample: BacktestResult;
  outOfSample: BacktestResult;
  fullPeriod: BacktestResult;
  gate: {
    passed: boolean;
    lowerDrawdownThanBuyHold: boolean;
    positiveNetReturn: boolean;
    walkForwardPositive: boolean;
    reasons: string[];
  };
}

/**
 * Splits historical data into in-sample and out-of-sample halves and validates
 * the strategy enablement gate:
 * 1. Full-period max drawdown lower than (or equal to) buy-and-hold
 * 2. Positive net return after fees/slippage
 * 3. Out-of-sample positive return
 */
export function runWalkForward(params: {
  strategyId: StrategyId;
  bars: BarsBySymbol;
  splitDate?: string;
  initialCapitalUsd?: number;
}): WalkForwardReport {
  const refSym =
    params.strategyId === "c_dca" || params.strategyId === "c1_trend200"
      ? "BTC"
      : "VOO";
  const dates = (params.bars[refSym] ?? []).map((b) => b.date);
  const splitDate =
    params.splitDate ?? dates[Math.floor(dates.length / 2)] ?? "2016-01-01";

  const fullPeriod = runBacktest({
    strategyId: params.strategyId,
    bars: params.bars,
    initialCapitalUsd: params.initialCapitalUsd ?? 1000,
  });

  const inSample = runBacktest({
    strategyId: params.strategyId,
    bars: params.bars,
    initialCapitalUsd: params.initialCapitalUsd ?? 1000,
    endDate: splitDate,
  });

  const outOfSample = runBacktest({
    strategyId: params.strategyId,
    bars: params.bars,
    initialCapitalUsd: params.initialCapitalUsd ?? 1000,
    startDate: splitDate,
  });

  // Note: drawdowns are negative numbers (e.g. -20 > -50 means lower drawdown!)
  const lowerDrawdownThanBuyHold =
    fullPeriod.metrics.maxDrawdownPct > fullPeriod.benchmarkBuyAndHold.maxDrawdownPct;
  const positiveNetReturn = fullPeriod.metrics.totalReturnPct > 0;
  const walkForwardPositive = outOfSample.metrics.totalReturnPct > 0;

  const reasons: string[] = [];
  if (!lowerDrawdownThanBuyHold) {
    reasons.push(
      `Max drawdown (${fullPeriod.metrics.maxDrawdownPct}%) was not lower than buy-and-hold (${fullPeriod.benchmarkBuyAndHold.maxDrawdownPct}%).`
    );
  }
  if (!positiveNetReturn) {
    reasons.push(`Net return (${fullPeriod.metrics.totalReturnPct}%) was not positive.`);
  }
  if (!walkForwardPositive) {
    reasons.push(
      `Out-of-sample return (${outOfSample.metrics.totalReturnPct}%) was not positive.`
    );
  }

  return {
    strategyId: params.strategyId,
    splitDate,
    inSample,
    outOfSample,
    fullPeriod,
    gate: {
      passed: lowerDrawdownThanBuyHold && positiveNetReturn && walkForwardPositive,
      lowerDrawdownThanBuyHold,
      positiveNetReturn,
      walkForwardPositive,
      reasons,
    },
  };
}
