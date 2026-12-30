"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import type { AppState } from "@/lib/state";

export default function SettingsPage() {
  const [state, setState] = useState<AppState | null>(null);
  const [alpacaKey, setAlpacaKey] = useState("");
  const [alpacaSecret, setAlpacaSecret] = useState("");
  const [binanceKey, setBinanceKey] = useState("");
  const [binancePem, setBinancePem] = useState("");
  const [telegramChatId, setTelegramChatId] = useState("");
  const [confirmPhrase, setConfirmPhrase] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function refresh() {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (res.ok) setState(await res.json());
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function postSettings(payload: Record<string, unknown>) {
    setMsg(null);
    setErr(null);
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error ?? "Request failed");
      return;
    }
    setMsg(data.message ?? "Saved.");
    void refresh();
  }

  return (
    <AppShell mode={state?.mode} killSwitch={state?.killSwitch}>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-white">Settings &amp; Go-Live Wizard</h1>
          <p className="text-sm text-gray-400">
            API keys are encrypted with AES-256-GCM before storage. Binance requires an Ed25519 key pair (run <code className="text-emerald-400">bun run gen:binance-key</code>).
          </p>
        </div>

        {msg && <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/30 p-3 text-sm text-emerald-300">{msg}</div>}
        {err && <div className="rounded-lg border border-red-500/30 bg-red-950/30 p-3 text-sm text-red-300">{err}</div>}

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="card space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Alpaca (US ETFs)</h2>
              <span className="badge bg-surfaceAlt text-gray-300">
                {state?.alpacaConfigured ? "Configured" : "Not set"}
              </span>
            </div>
            <input
              className="input"
              placeholder="APCA API Key ID (Paper first)"
              value={alpacaKey}
              onChange={(e) => setAlpacaKey(e.target.value)}
            />
            <input
              className="input"
              type="password"
              placeholder="APCA Secret Key"
              value={alpacaSecret}
              onChange={(e) => setAlpacaSecret(e.target.value)}
            />
            <button
              className="btn-primary"
              onClick={() =>
                postSettings({
                  action: "save_broker",
                  broker: "alpaca",
                  mode: "paper",
                  apiKey: alpacaKey,
                  apiSecret: alpacaSecret,
                  keyType: "hmac",
                })
              }
            >
              Save Encrypted Alpaca Key
            </button>
          </div>

          <div className="card space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Binance (Ed25519 Spot Only)</h2>
              <span className="badge bg-surfaceAlt text-gray-300">
                {state?.binanceConfigured ? "Configured" : "Not set"}
              </span>
            </div>
            <input
              className="input"
              placeholder="Binance API Key"
              value={binanceKey}
              onChange={(e) => setBinanceKey(e.target.value)}
            />
            <textarea
              className="input h-24 font-mono text-xs"
              placeholder="-----BEGIN PRIVATE KEY----- (Ed25519)"
              value={binancePem}
              onChange={(e) => setBinancePem(e.target.value)}
            />
            <button
              className="btn-primary"
              onClick={() =>
                postSettings({
                  action: "save_broker",
                  broker: "binance",
                  mode: "paper",
                  apiKey: binanceKey,
                  apiSecret: binancePem,
                  keyType: "ed25519",
                })
              }
            >
              Save Encrypted Ed25519 Key
            </button>
          </div>
        </div>

        <div className="card space-y-3">
          <h2 className="text-sm font-semibold text-white">Telegram &amp; Approval Preferences</h2>
          <div className="flex flex-wrap gap-3">
            <input
              className="input max-w-xs"
              placeholder="Telegram Chat ID"
              value={telegramChatId}
              onChange={(e) => setTelegramChatId(e.target.value)}
            />
            <button
              className="btn-secondary"
              onClick={() => postSettings({ action: "save_preferences", telegramChatId })}
            >
              Save Telegram Link
            </button>
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-300">
            <input
              type="checkbox"
              checked={state?.requireFirstSaleApproval ?? true}
              onChange={(e) =>
                postSettings({
                  action: "save_preferences",
                  requireFirstSaleApproval: e.target.checked,
                })
              }
            />
            Require one-time Telegram approval before the first sale of each existing Binance coin
          </label>
        </div>

        <div className="card border-red-500/30 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Go-Live Wizard</h2>
            <span className="badge bg-surfaceAlt text-gray-300">
              Paper Days: {state?.paperDaysElapsed ?? 0} / 30 required
            </span>
          </div>
          <p className="text-xs text-gray-400">
            Live trading is locked in code until at least 30 days of paper trading have completed, plus password, TOTP 2FA, and typing <code className="text-white">ENABLE LIVE TRADING</code>.
          </p>
          <div className="grid gap-3 md:grid-cols-3">
            <input
              className="input"
              placeholder="Type: ENABLE LIVE TRADING"
              value={confirmPhrase}
              onChange={(e) => setConfirmPhrase(e.target.value)}
            />
            <input
              className="input"
              type="password"
              placeholder="Account Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <input
              className="input"
              placeholder="6-digit TOTP"
              maxLength={6}
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
            />
          </div>
          <button
            className="btn-danger"
            disabled={(state?.paperDaysElapsed ?? 0) < 30}
            onClick={() =>
              postSettings({
                action: "go_live",
                confirmationPhrase: confirmPhrase,
                password,
                totpCode,
              })
            }
          >
            {(state?.paperDaysElapsed ?? 0) < 30
              ? `Locked (${30 - (state?.paperDaysElapsed ?? 0)} paper days remaining)`
              : "Switch to LIVE Trading"}
          </button>
        </div>
      </div>
    </AppShell>
  );
}
