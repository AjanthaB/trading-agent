"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { DualLineChart } from "@/components/DualLineChart";
import type { AppState } from "@/lib/state";
import { AlertTriangle, CheckCircle2, TrendingUp } from "lucide-react";

export default function DashboardPage() {
  const [state, setState] = useState<AppState | null>(null);

  async function refresh() {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (res.ok) setState(await res.json());
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function toggleKillSwitch() {
    if (!state) return;
    const res = await fetch("/api/kill-switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: !state.killSwitch }),
    });
    if (res.ok) void refresh();
  }

  async function handleApproval(id: string, decision: "approved" | "rejected") {
    await fetch("/api/approvals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, decision }),
    });
    void refresh();
  }

  const total = state?.totalValueUsd ?? 0;
  const invested = state?.totalInvestedUsd ?? 0;
  const pnl = total - invested;
  const pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
  const benchDiff = total - (state?.plainDcaBenchmarkUsd ?? total);
  const pendingApprovals = state?.approvals.filter((a) => a.status === "pending") ?? [];

  return (
    <AppShell
      mode={state?.mode ?? "paper"}
      killSwitch={state?.killSwitch ?? false}
      onToggleKillSwitch={toggleKillSwitch}
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-white">Portfolio Overview</h1>
            <p className="text-sm text-gray-400">
              Stocks 85% (Core 70 / Satellite 30) · Crypto 15% + managed Binance holdings
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs text-gray-400">
            <span
              className={`badge ${
                state?.databaseConnected
                  ? "bg-emerald-500/15 text-emerald-400"
                  : "bg-amber-500/15 text-amber-300"
              }`}
            >
              {state?.databaseConnected ? "Neon Connected" : "Demo / Paper Preview"}
            </span>
            <span className="badge bg-surfaceAlt text-gray-300">
              Paper Day {state?.paperDaysElapsed ?? 0}/30
            </span>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="card">
            <div className="text-xs text-gray-400">Total Value</div>
            <div className="mt-1 text-2xl font-semibold text-white">${total.toFixed(2)}</div>
            <div className={`mt-1 text-xs ${pnl >= 0 ? "text-emerald-400" : "text-red-400"}`}>
              {pnl >= 0 ? "+" : ""}${pnl.toFixed(2)} ({pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(1)}%) vs invested
            </div>
          </div>
          <div className="card">
            <div className="text-xs text-gray-400">Stocks (Alpaca)</div>
            <div className="mt-1 text-2xl font-semibold text-white">
              ${(state?.stocksValueUsd ?? 0).toFixed(2)}
            </div>
            <div className="mt-1 text-xs text-gray-400">
              {total > 0 ? (((state?.stocksValueUsd ?? 0) / total) * 100).toFixed(0) : 0}% of total
            </div>
          </div>
          <div className="card">
            <div className="text-xs text-gray-400">Crypto (Binance)</div>
            <div className="mt-1 text-2xl font-semibold text-white">
              ${(state?.cryptoValueUsd ?? 0).toFixed(2)}
            </div>
            <div className="mt-1 text-xs text-gray-400">
              {total > 0 ? (((state?.cryptoValueUsd ?? 0) / total) * 100).toFixed(0) : 0}% of total
            </div>
          </div>
          <div className="card">
            <div className="text-xs text-gray-400">vs Plain-DCA Benchmark</div>
            <div className={`mt-1 text-2xl font-semibold ${benchDiff >= 0 ? "text-emerald-400" : "text-red-400"}`}>
              {benchDiff >= 0 ? "+" : ""}${benchDiff.toFixed(2)}
            </div>
            <div className="mt-1 text-xs text-gray-400">
              Cash reserve: ${(state?.cashUsd ?? 0).toFixed(2)}
            </div>
          </div>
        </div>

        <div className="card flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-white">Daily P&amp;L Guardrail</span>
              <span
                className={`badge ${
                  state?.dailyPnlBreach === "loss_limit"
                    ? "bg-red-500/20 text-red-400 border border-red-500/30"
                    : state?.dailyPnlBreach === "profit_target"
                      ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                      : "bg-surfaceAlt text-gray-300"
                }`}
              >
                {state?.dailyPnlBreach === "loss_limit"
                  ? "Loss Limit Hit"
                  : state?.dailyPnlBreach === "profit_target"
                    ? "Profit Target Hit"
                    : "Within Limits"}
              </span>
            </div>
            <div className="text-xs text-gray-400">
              Today:{" "}
              <span className={(state?.dailyPnlUsd ?? 0) >= 0 ? "text-emerald-400" : "text-red-400"}>
                {(state?.dailyPnlUsd ?? 0) >= 0 ? "+" : ""}${(state?.dailyPnlUsd ?? 0).toFixed(2)} (
                {(state?.dailyPnlPct ?? 0) >= 0 ? "+" : ""}
                {(state?.dailyPnlPct ?? 0).toFixed(2)}%)
              </span>
              {" · "}Loss:{" "}
              {state?.dailyLossLimitPct != null ? `-${state.dailyLossLimitPct}%` : "off"} /{" "}
              {state?.dailyLossLimitUsd != null ? `-$${state.dailyLossLimitUsd}` : "off"}
              {" · "}Profit:{" "}
              {state?.dailyProfitTargetPct != null ? `+${state.dailyProfitTargetPct}%` : "off"} /{" "}
              {state?.dailyProfitTargetUsd != null ? `+$${state.dailyProfitTargetUsd}` : "off"}
            </div>
          </div>
          <Link href="/settings" className="btn-secondary text-xs">
            Configure Targets
          </Link>
        </div>

        {pendingApprovals.length > 0 && (
          <div className="card border-amber-500/40 bg-amber-950/20">
            <div className="flex items-center gap-2 text-sm font-medium text-amber-300">
              <AlertTriangle className="h-4 w-4" />
              First-Sale Approval Needed (Existing Crypto)
            </div>
            <div className="mt-3 space-y-3">
              {pendingApprovals.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-3"
                >
                  <div>
                    <div className="text-sm font-medium text-white">
                      SELL {a.symbol} (${a.notionalUsd.toFixed(2)})
                    </div>
                    <div className="text-xs text-gray-400">{a.reason}</div>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => handleApproval(a.id, "approved")} className="btn-primary text-xs">
                      Approve First Sale
                    </button>
                    <button onClick={() => handleApproval(a.id, "rejected")} className="btn-secondary text-xs">
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-3">
          <div className="card lg:col-span-2">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <TrendingUp className="h-4 w-4 text-emerald-400" />
                Equity Curve vs Plain DCA
              </h2>
              <Link href="/backtest" className="text-xs text-emerald-400 hover:underline">
                Open 20y Backtest →
              </Link>
            </div>
            <DualLineChart
              data={(state?.equitySeries ?? []).map((p) => ({
                date: p.date,
                primary: p.value,
                secondary: p.benchmark,
              }))}
              primaryLabel="Steady Portfolio"
              secondaryLabel="Plain DCA"
            />
          </div>

          <div className="card space-y-3">
            <h2 className="text-sm font-semibold text-white">Latest AI Brief</h2>
            <span className="badge bg-surfaceAlt uppercase text-emerald-300">
              Regime: {state?.latestBrief.regime.replace("_", " ") ?? "neutral"}
            </span>
            <p className="text-sm leading-relaxed text-gray-300">
              {state?.latestBrief.summary}
            </p>
            <div className="flex items-center gap-1.5 text-xs text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Advisory only — never generates trades
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
