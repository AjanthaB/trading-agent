"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import type { AppState } from "@/lib/state";

const CLASS_STYLE: Record<string, string> = {
  core: "bg-emerald-500/15 text-emerald-300",
  eligible: "bg-sky-500/15 text-sky-300",
  wind_down: "bg-amber-500/15 text-amber-300",
  stable: "bg-slate-500/20 text-slate-300",
  dust: "bg-zinc-700/40 text-zinc-400",
};

export default function HoldingsPage() {
  const [state, setState] = useState<AppState | null>(null);

  useEffect(() => {
    fetch("/api/state", { cache: "no-store" })
      .then((r) => r.json())
      .then(setState);
  }, []);

  return (
    <AppShell mode={state?.mode} killSwitch={state?.killSwitch}>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-white">Holdings &amp; Crypto Classification</h1>
          <p className="text-sm text-gray-400">
            Imported Binance coins are classified into Core, Eligible Alt, Wind-Down, Stable, or Dust (&lt;$5).
          </p>
        </div>

        <div className="card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs uppercase text-gray-400">
                <th className="pb-3 pr-4">Symbol</th>
                <th className="pb-3 pr-4">Broker</th>
                <th className="pb-3 pr-4">Class</th>
                <th className="pb-3 pr-4">Qty</th>
                <th className="pb-3 pr-4">Price</th>
                <th className="pb-3 pr-4">Value</th>
                <th className="pb-3">First-Sale Approval</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {(state?.holdings ?? []).map((h) => (
                <tr key={`${h.broker}-${h.symbol}`}>
                  <td className="py-3 pr-4 font-medium text-white">{h.symbol}</td>
                  <td className="py-3 pr-4 capitalize text-gray-400">{h.broker}</td>
                  <td className="py-3 pr-4">
                    {h.coinClass ? (
                      <span className={`badge ${CLASS_STYLE[h.coinClass] ?? "bg-surfaceAlt text-gray-300"}`}>
                        {h.coinClass}
                      </span>
                    ) : (
                      <span className="badge bg-indigo-500/15 text-indigo-300">ETF</span>
                    )}
                  </td>
                  <td className="py-3 pr-4 font-mono text-xs text-gray-300">{h.quantity}</td>
                  <td className="py-3 pr-4 text-gray-300">${h.priceUsd.toFixed(2)}</td>
                  <td className="py-3 pr-4 font-medium text-white">${h.valueUsd.toFixed(2)}</td>
                  <td className="py-3 text-xs text-gray-400">
                    {h.assetClass === "equity"
                      ? "N/A (Core/Satellite)"
                      : h.coinClass === "dust"
                        ? "Ignored (<$5)"
                        : h.firstSaleApproved
                          ? "Approved"
                          : "Pending first sell"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
