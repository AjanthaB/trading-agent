"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import type { AppState } from "@/lib/state";

export default function OrdersPage() {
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
          <h1 className="text-2xl font-semibold text-white">Order Log &amp; Audit Trail</h1>
          <p className="text-sm text-gray-400">
            Every order stores its idempotent clientOrderId, indicator context, and plain-language explanation.
          </p>
        </div>

        <div className="space-y-3">
          {(state?.orders ?? []).map((o) => (
            <div key={o.id} className="card space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`badge uppercase ${
                      o.side === "buy"
                        ? "bg-emerald-500/15 text-emerald-400"
                        : "bg-red-500/20 text-red-400"
                    }`}
                  >
                    {o.side}
                  </span>
                  <span className="font-semibold text-white">{o.symbol}</span>
                  <span className="text-sm text-gray-300">${o.notionalUsd.toFixed(2)}</span>
                  <span className="badge bg-surfaceAlt text-gray-300">{o.strategyId}</span>
                </div>
                <div className="flex items-center gap-2 text-xs text-gray-400">
                  <span className="badge bg-surfaceAlt uppercase text-gray-300">{o.status}</span>
                  <span>{o.createdAt.slice(0, 10)}</span>
                </div>
              </div>
              <p className="text-sm text-gray-300">{o.explanation}</p>
              <div className="font-mono text-[11px] text-gray-500">
                clientOrderId: {o.clientOrderId} · context: {JSON.stringify(o.decisionContext)}
              </div>
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
