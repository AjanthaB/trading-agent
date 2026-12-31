"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import type { AppState } from "@/lib/state";

const HARD_RULES = [
  { rule: "Spot only", stocks: "No margin, shorts, options", crypto: "No margin, futures, leverage" },
  { rule: "Max single order", stocks: "$40 ($1 min)", crypto: "$25 buy ($5 min); sells uncapped" },
  { rule: "Drawdown breaker", stocks: "Satellite −15% pauses buys", crypto: "Crypto −35% pauses buys (sells OK)" },
  { rule: "Daily P&L targets", stocks: "Optional % / USD limits (Core safe)", crypto: "Optional % / USD limits (sells OK)" },
  { rule: "Data freshness", stocks: "< 15 min, ±5% prev close", crypto: "< 5 min, ±8% 3-source median" },
  { rule: "AI high-severity flag", stocks: "Pauses buys only", crypto: "Pauses buys only (never blocks sells)" },
  { rule: "Cash / API safety", stocks: "T+1 settled cash, market hours", crypto: "Ed25519 key; withdrawals/margin OFF" },
  { rule: "Live mode gate", stocks: "≥30d paper + password + TOTP", crypto: "≥30d paper + password + TOTP" },
];

export default function RiskPage() {
  const [state, setState] = useState<AppState | null>(null);

  useEffect(() => {
    fetch("/api/state", { cache: "no-store" })
      .then((r) => r.json())
      .then(setState);
  }, []);

  const satDd = Math.abs(state?.satelliteDrawdownPct ?? 0);
  const cryDd = Math.abs(state?.cryptoDrawdownPct ?? 0);

  return (
    <AppShell mode={state?.mode} killSwitch={state?.killSwitch}>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-white">Risk Engine &amp; Drawdown Breakers</h1>
          <p className="text-sm text-gray-400">
            Hard-coded rules enforced on every order before reaching Alpaca or Binance.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="card space-y-2">
            <div className="flex justify-between text-sm">
              <span className="font-medium text-white">Satellite Drawdown Breaker</span>
              <span className="text-gray-300">{state?.satelliteDrawdownPct ?? 0}% / −15%</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-surfaceAlt">
              <div
                className="h-full bg-emerald-500"
                style={{ width: `${Math.min(100, (satDd / 15) * 100)}%` }}
              />
            </div>
          </div>
          <div className="card space-y-2">
            <div className="flex justify-between text-sm">
              <span className="font-medium text-white">Crypto Drawdown Breaker</span>
              <span className="text-gray-300">{state?.cryptoDrawdownPct ?? 0}% / −35%</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-surfaceAlt">
              <div
                className="h-full bg-amber-500"
                style={{ width: `${Math.min(100, (cryDd / 35) * 100)}%` }}
              />
            </div>
          </div>
        </div>

        <div className="card overflow-x-auto">
          <h2 className="mb-3 text-sm font-semibold text-white">Hard Safety Rules</h2>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs uppercase text-gray-400">
                <th className="pb-2 pr-4">Rule</th>
                <th className="pb-2 pr-4">Stocks (Alpaca)</th>
                <th className="pb-2">Crypto (Binance)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60 text-xs">
              {HARD_RULES.map((r) => (
                <tr key={r.rule}>
                  <td className="py-2.5 pr-4 font-medium text-white">{r.rule}</td>
                  <td className="py-2.5 pr-4 text-gray-300">{r.stocks}</td>
                  <td className="py-2.5 text-gray-300">{r.crypto}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card space-y-3">
          <h2 className="text-sm font-semibold text-white">Recent Risk Events</h2>
          {(state?.riskEvents ?? []).map((ev) => (
            <div key={ev.id} className="rounded-lg border border-border bg-surfaceAlt p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-white">
                  {ev.rule} {ev.symbol ? `· ${ev.symbol}` : ""}
                </span>
                <span className="text-gray-400">{ev.createdAt.slice(0, 10)}</span>
              </div>
              <p className="mt-1 text-gray-300">{ev.reason}</p>
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
