export interface EquityPoint {
  date: string;
  equity: number;
}

export interface BacktestMetrics {
  startDate: string;
  endDate: string;
  totalInvestedUsd: number;
  endingValueUsd: number;
  totalReturnPct: number;
  cagrPct: number;
  maxDrawdownPct: number; // negative percentage e.g. -18.5
  sharpeRatio: number;
  numTrades: number;
}

export function computeMaxDrawdownPct(curve: EquityPoint[]): number {
  let peak = -Infinity;
  let maxDd = 0;
  for (const pt of curve) {
    if (pt.equity > peak) peak = pt.equity;
    if (peak > 0) {
      const dd = (pt.equity - peak) / peak;
      if (dd < maxDd) maxDd = dd;
    }
  }
  return Number((maxDd * 100).toFixed(2));
}

export function computeMetrics(params: {
  curve: EquityPoint[];
  totalInvestedUsd: number;
  numTrades: number;
}): BacktestMetrics {
  const { curve, totalInvestedUsd, numTrades } = params;
  if (curve.length === 0) {
    return {
      startDate: "",
      endDate: "",
      totalInvestedUsd,
      endingValueUsd: 0,
      totalReturnPct: 0,
      cagrPct: 0,
      maxDrawdownPct: 0,
      sharpeRatio: 0,
      numTrades,
    };
  }

  const start = curve[0]!;
  const end = curve[curve.length - 1]!;
  const days = Math.max(
    1,
    (Date.parse(`${end.date}T00:00:00Z`) - Date.parse(`${start.date}T00:00:00Z`)) / 86_400_000
  );
  const years = Math.max(days / 365.25, 1 / 365.25);

  const endingValueUsd = Number(end.equity.toFixed(2));
  const totalReturn = totalInvestedUsd > 0 ? end.equity / totalInvestedUsd - 1 : 0;
  const cagr =
    totalInvestedUsd > 0 && end.equity > 0
      ? Math.pow(end.equity / totalInvestedUsd, 1 / years) - 1
      : 0;

  // Daily returns for annualized Sharpe (assuming 252 trading days, 0% excess approx)
  const rets: number[] = [];
  for (let i = 1; i < curve.length; i++) {
    const prev = curve[i - 1]!.equity;
    const curr = curve[i]!.equity;
    if (prev > 0) rets.push((curr - prev) / prev);
  }
  const mean = rets.length > 0 ? rets.reduce((a, b) => a + b, 0) / rets.length : 0;
  const variance =
    rets.length > 1
      ? rets.reduce((a, r) => a + (r - mean) ** 2, 0) / (rets.length - 1)
      : 0;
  const std = Math.sqrt(variance);
  const sharpe = std > 0 ? (mean / std) * Math.sqrt(252) : 0;

  return {
    startDate: start.date,
    endDate: end.date,
    totalInvestedUsd: Number(totalInvestedUsd.toFixed(2)),
    endingValueUsd,
    totalReturnPct: Number((totalReturn * 100).toFixed(2)),
    cagrPct: Number((cagr * 100).toFixed(2)),
    maxDrawdownPct: computeMaxDrawdownPct(curve),
    sharpeRatio: Number(sharpe.toFixed(2)),
    numTrades,
  };
}
