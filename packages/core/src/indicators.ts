import Decimal from "decimal.js";
import type { Bar } from "./types";

/**
 * Filters bars strictly up to and including `asOf` (YYYY-MM-DD) to prevent lookahead bias.
 */
export function sliceBarsAsOf(bars: Bar[], asOf: string): Bar[] {
  return bars.filter((b) => b.date <= asOf);
}

/**
 * Simple Moving Average of the last `period` values.
 * Returns null if fewer than `period` values are available.
 */
export function sma(values: number[], period: number): number | null {
  if (period <= 0 || values.length < period) return null;
  let sum = new Decimal(0);
  const start = values.length - period;
  for (let i = start; i < values.length; i++) {
    const v = values[i];
    if (v === undefined) return null;
    sum = sum.plus(v);
  }
  return sum.div(period).toNumber();
}

/**
 * Returns the SMA at a negative offset (e.g. offsetFromEnd=1 gives yesterday's SMA).
 */
export function smaAtOffset(
  values: number[],
  period: number,
  offsetFromEnd: number
): number | null {
  if (offsetFromEnd < 0) return null;
  const end = values.length - offsetFromEnd;
  if (end < period) return null;
  return sma(values.slice(0, end), period);
}

/**
 * Wilder's Relative Strength Index (RSI).
 * Returns null if fewer than `period + 1` closes are available.
 */
export function rsi(closes: number[], period: number): number | null {
  if (period <= 0 || closes.length < period + 1) return null;

  let avgGain = new Decimal(0);
  let avgLoss = new Decimal(0);

  for (let i = 1; i <= period; i++) {
    const curr = closes[i]!;
    const prev = closes[i - 1]!;
    const diff = new Decimal(curr).minus(prev);
    if (diff.gt(0)) avgGain = avgGain.plus(diff);
    else avgLoss = avgLoss.plus(diff.abs());
  }

  avgGain = avgGain.div(period);
  avgLoss = avgLoss.div(period);

  for (let i = period + 1; i < closes.length; i++) {
    const curr = closes[i]!;
    const prev = closes[i - 1]!;
    const diff = new Decimal(curr).minus(prev);
    const gain = diff.gt(0) ? diff : new Decimal(0);
    const loss = diff.lt(0) ? diff.abs() : new Decimal(0);
    avgGain = avgGain.mul(period - 1).plus(gain).div(period);
    avgLoss = avgLoss.mul(period - 1).plus(loss).div(period);
  }

  if (avgLoss.isZero()) return 100;
  const rs = avgGain.div(avgLoss);
  return new Decimal(100).minus(new Decimal(100).div(rs.plus(1))).toNumber();
}

/**
 * Trailing return over `lookbackDays` bars: (close[-1] / close[-1 - lookbackDays]) - 1.
 */
export function trailingReturn(closes: number[], lookbackDays: number): number | null {
  if (lookbackDays <= 0 || closes.length <= lookbackDays) return null;
  const latest = closes[closes.length - 1]!;
  const earlier = closes[closes.length - 1 - lookbackDays]!;
  if (earlier <= 0) return null;
  return new Decimal(latest).div(earlier).minus(1).toNumber();
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}
