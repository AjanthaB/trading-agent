"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import type { AppState } from "@/lib/state";

export default function StrategiesPage() {
  const [state, setState] = useState<AppState | null>(null);

  async function refresh() {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (res.ok) setState(await res.json());
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function toggle(id: string, enabled: boolean) {
    await fetch("/api/strategies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, enabled }),
    });
    void refresh();
  }

  return (
    <AppShell mode={state?.mode} killSwitch={state?.killSwitch}>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-white">Strategies</h1>
          <p className="text-sm text-gray-400">
            Deterministic, versioned rules. Satellite &amp; crypto strategies require a passing backtest gate before live trading.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {(state?.strategies ?? []).map((s) => (
            <div key={s.id} className="card flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-base font-semibold text-white">{s.name}</div>
                    <div className="mt-0.5 flex gap-2">
                      <span className="badge bg-surfaceAlt uppercase text-gray-300">{s.sleeve}</span>
                      <span
                        className={`badge ${
                          s.backtestPassed
                            ? "bg-emerald-500/15 text-emerald-400"
                            : "bg-red-500/20 text-red-400"
                        }`}
                      >
                        {s.backtestPassed ? "Gate Passed" : "Gate Blocked"}
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={() => toggle(s.id, !s.enabled)}
                    className={s.enabled ? "btn-primary text-xs" : "btn-secondary text-xs"}
                  >
                    {s.enabled ? "Enabled" : "Disabled"}
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-gray-400">{s.description}</p>
              </div>

              <div className="grid grid-cols-3 gap-2 rounded-lg bg-surfaceAlt p-3 text-xs">
                <div>
                  <div className="text-gray-500">Est. CAGR</div>
                  <div className="font-semibold text-emerald-400">{s.cagrPct}%</div>
                </div>
                <div>
                  <div className="text-gray-500">Max DD</div>
                  <div className="font-semibold text-white">{s.maxDrawdownPct}%</div>
                </div>
                <div>
                  <div className="text-gray-500">B&amp;H DD</div>
                  <div className="font-semibold text-gray-400">{s.benchmarkMaxDrawdownPct}%</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
