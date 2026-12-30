"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Wallet,
  Sparkles,
  SlidersHorizontal,
  LineChart,
  ReceiptText,
  ShieldAlert,
  Settings,
  Power,
  LogOut,
} from "lucide-react";

const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/holdings", label: "Holdings", icon: Wallet },
  { href: "/research", label: "AI Research", icon: Sparkles },
  { href: "/strategies", label: "Strategies", icon: SlidersHorizontal },
  { href: "/backtest", label: "Backtest", icon: LineChart },
  { href: "/orders", label: "Orders", icon: ReceiptText },
  { href: "/risk", label: "Risk & Guard", icon: ShieldAlert },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function AppShell({
  children,
  mode = "paper",
  killSwitch = false,
  onToggleKillSwitch,
}: {
  children: React.ReactNode;
  mode?: "paper" | "live";
  killSwitch?: boolean;
  onToggleKillSwitch?: () => void;
}) {
  const pathname = usePathname();

  return (
    <div className="flex min-h-screen bg-canvas text-gray-100">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-border bg-surface md:flex">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent font-bold text-black">
              S
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight text-white">Steady</div>
              <div className="text-[11px] text-gray-400">Autonomous ETF &amp; Crypto</div>
            </div>
          </div>
          <span
            className={`badge ${
              mode === "live"
                ? "bg-red-500/20 text-red-400 border border-red-500/30"
                : "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
            }`}
          >
            {mode.toUpperCase()}
          </span>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  active
                    ? "bg-surfaceAlt text-white"
                    : "text-gray-400 hover:bg-surfaceAlt/60 hover:text-gray-200"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="space-y-2 border-t border-border p-3">
          {onToggleKillSwitch && (
            <button
              onClick={onToggleKillSwitch}
              className={`w-full gap-2 ${killSwitch ? "btn-primary" : "btn-danger"}`}
            >
              <Power className="h-4 w-4" />
              {killSwitch ? "Resume Trading" : "Kill Switch"}
            </button>
          )}
          <Link href="/login" className="btn-secondary w-full gap-2">
            <LogOut className="h-4 w-4" />
            Account
          </Link>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-border bg-surface px-4 py-3 md:hidden">
          <span className="font-semibold text-white">Steady</span>
          <span
            className={`badge ${
              mode === "live"
                ? "bg-red-500/20 text-red-400"
                : "bg-emerald-500/15 text-emerald-400"
            }`}
          >
            {mode.toUpperCase()}
          </span>
        </header>

        {killSwitch && (
          <div className="border-b border-red-500/40 bg-red-950/60 px-6 py-2.5 text-sm font-medium text-red-200">
            Global Kill Switch is ACTIVE — all new orders are blocked and open orders cancelled.
          </div>
        )}

        <main className="mx-auto w-full max-w-6xl flex-1 p-5 md:p-8">{children}</main>
      </div>
    </div>
  );
}
