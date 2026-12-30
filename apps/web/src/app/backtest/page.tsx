"use client";

import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { DualLineChart } from "@/components/DualLineChart";

interface BacktestResponse {
  strategyId: string;
  splitDate: string;
  metrics: {
    endingValueUsd: number;
    totalReturnPct: number;
    cagrPct: number;
    maxDrawdownPct: number;
    sharpeRatio: number;
  };
  benchmark: {
    endingValueUsd: number;
    totalReturnPct: number;
    cagrPct: number;
    maxDrawdownPct: number;
  };
  outOfSample: {
    totalReturnPct: number;
    maxDrawdownPct: number;
  };
  gate: {
    passed: boolean;
    reasons: string[];
  };
  tradesCount: number;
  chartPoints: Array<{ date: string; strategy: number; benchmark: number }>;
}

export default function BacktestPage() {
  const [strategyId, setStrategyId] = useState("s1_trend200");
  const [capital, setCapital] = useState("1000");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<BacktestResponse | null>(null);

  async function run() {
    setLoading(true);
    try {
      const res = await fetch("/api/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          strategyId,
          initialCapitalUsd: Number(capital) || 1000,
        }),
      });
      if (res.ok) setResult(await res.json());
    } finally {
      setLoading(false);
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-white">Backtest &amp; Walk-Forward Validator</h1>
          <p className="text-sm text-gray-400">
            Strict no-lookahead simulation (signals computed from previous day close). Includes 2008/2020/2022 crash windows for equities and 2018/2022 bears for crypto.
          </p>
        </div>

        <div className="card flex flex-wrap items-end gap-4">
          <div className="min-w-[220px] flex-1">
            <label className="mb-1 block text-xs text-gray-400">Strategy</label>
            <select
              className="input"
              value={strategyId}
              onChange={(e) => setStrategyId(e.target.value)}
            >
              <option value="s1_trend200">S1: 200-Day Trend Filter (VOO/SGOV)</option>
              <option value="s2_dual_momentum">S2: Dual Momentum (VOO/VXUS/SGOV)</option>
              <option value="s3_rsi2">S3: RSI(2) Dip Buying (VOO)</option>
              <option value="core_dca">Core Smart DCA (VOO/QQQ/VXUS)</option>
              <option value="c1_trend200">C1: Crypto 200DMA Filter (BTC/USDT)</option>
            </select>
          </div>
          <div className="w-40">
            <label className="mb-1 block text-xs text-gray-400">Initial Capital ($)</label>
            <input
              type="number"
              className="input"
              value={capital}
              onChange={(e) => setCapital(e.target.value)}
            />
          </div>
          <button onClick={run} disabled={loading} className="btn-primary">
            {loading ? "Running..." : "Run Backtest"}
          </button>
        </div>

        {result && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="card">
                <div className="text-xs text-gray-400">Ending Value</div>
                <div className="mt-1 text-xl font-semibold text-white">
                  ${result.metrics.endingValueUsd.toFixed(2)}
                </div>
                <div className="text-xs text-emerald-400">
                  +{result.metrics.totalReturnPct}% ({result.metrics.cagrPct}% CAGR)
                </div>
              </div>
              <div className="card">
                <div className="text-xs text-gray-400">Max Drawdown</div>
                <div className="mt-1 text-xl font-semibold text-white">
                  {result.metrics.maxDrawdownPct}%
                </div>
                <div className="text-xs text-gray-400">
                  vs B&amp;H {result.benchmark.maxDrawdownPct}%
                </div>
              </div>
              <div className="card">
                <div className="text-xs text-gray-400">Out-of-Sample Return</div>
                <div className="mt-1 text-xl font-semibold text-white">
                  {result.outOfSample.totalReturnPct}%
                </div>
                <div className="text-xs text-gray-400">Split: {result.splitDate}</div>
              </div>
              <div className="card">
                <div className="text-xs text-gray-400">Enablement Gate</div>
                <div
                  className={`mt-1 text-xl font-semibold ${
                    result.gate.passed ? "text-emerald-400" : "text-amber-400"
                  }`}
                >
                  {result.gate.passed ? "PASSED" : "REVIEW"}
                </div>
                <div className="text-xs text-gray-400">
                  {result.tradesCount} trades · Sharpe {result.metrics.sharpeRatio}
                </div>
              </div>
            </div>

            <div className="card">
              <DualLineChart
                data={result.chartPoints.map((p) => ({
                  date: p.date,
                  primary: p.strategy,
                  secondary: p.benchmark,
                }))}
                primaryLabel={result.strategyId}
                secondaryLabel="Buy & Hold"
                height={260}
              />
            </div>

            {result.gate.reasons.length > 0 && (
              <div className="card border-amber-500/30 bg-amber-950/20 text-xs text-amber-200">
                <div className="font-medium">Gate Notes:</div>
                <ul className="mt-1 list-disc pl-4">
                  {result.gate.reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}
