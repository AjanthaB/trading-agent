"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import type { AppState } from "@/lib/state";

export default function ResearchPage() {
  const [state, setState] = useState<AppState | null>(null);

  useEffect(() => {
    fetch("/api/state", { cache: "no-store" })
      .then((r) => r.json())
      .then(setState);
  }, []);

  const brief = state?.latestBrief;

  return (
    <AppShell mode={state?.mode} killSwitch={state?.killSwitch}>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-white">Gemini Daily Market Research</h1>
          <p className="text-sm text-gray-400">
            Advisory only: nudges Smart DCA multiplier by ±10% and can pause buys on high-severity events (never blocks sells).
          </p>
        </div>

        <div className="card space-y-4">
          <div className="flex items-center justify-between">
            <div className="text-sm font-medium text-gray-300">Brief Date: {brief?.date}</div>
            <span className="badge bg-emerald-500/15 uppercase text-emerald-300">
              {brief?.regime.replace("_", " ")}
            </span>
          </div>
          <p className="text-sm leading-relaxed text-gray-200">{brief?.summary}</p>
        </div>

        <div className="card space-y-4">
          <h2 className="text-sm font-semibold text-white">Asset Sentiment Scores (−1 to +1)</h2>
          <div className="space-y-3">
            {Object.entries(brief?.sentiment ?? {}).map(([sym, score]) => {
              const pct = ((score + 1) / 2) * 100;
              return (
                <div key={sym} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-white">{sym}</span>
                    <span className={score >= 0 ? "text-emerald-400" : "text-red-400"}>
                      {score >= 0 ? "+" : ""}{score.toFixed(2)}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-surfaceAlt">
                    <div
                      className={`h-full ${score >= 0 ? "bg-emerald-500" : "bg-red-500"}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="card space-y-3">
          <h2 className="text-sm font-semibold text-white">Active Event Flags</h2>
          {(brief?.eventFlags ?? []).length === 0 ? (
            <p className="text-sm text-gray-400">No high- or low-severity events currently flagged.</p>
          ) : (
            brief?.eventFlags.map((f, idx) => (
              <div key={idx} className="rounded-lg border border-border bg-surfaceAlt p-3 text-sm">
                <div className="flex items-center gap-2">
                  <span
                    className={`badge ${
                      f.severity === "high"
                        ? "bg-red-500/20 text-red-400"
                        : "bg-amber-500/15 text-amber-300"
                    }`}
                  >
                    {f.severity}
                  </span>
                  <span className="font-medium text-white">{f.scope}</span>
                  <span className="text-xs text-gray-400">({f.type})</span>
                </div>
                <p className="mt-1 text-xs text-gray-300">{f.note}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </AppShell>
  );
}
