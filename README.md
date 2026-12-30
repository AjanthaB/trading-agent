# Steady — AI-Assisted Autonomous Investing App

Personal, single-user investing app for **US index ETFs (Alpaca)** and **crypto (Binance via CCXT)** with rules-based strategies, strict risk limits, Gemini daily market research, and Telegram notifications/approvals.

## Architecture

- **Stocks (85% of monthly budget + $100 initial):**
  - **Core (70%):** Weekly Smart DCA into `VOO` (60%) / `QQQ` (20%) / `VXUS` (20%), buy-only, initial $100 spread over the first 4 weeks.
  - **Satellite (30%):** `S1` (200-day trend filter) + `S2` (dual momentum), switching between equities and `SGOV`. `S3` (RSI-2 dip buying) is built and tested but disabled by default.
- **Crypto (15% of monthly budget + existing Binance holdings):**
  - **C-DCA:** Accrues $7.50/month and buys underweight `BTC` (60%) / `ETH` (40%) once ≥ $5 is available.
  - **C1:** Per-coin 200-day trend filter (±3% band, 2-day confirmation) moving between held coins and `USDT`.
  - **Holdings Manager:** Classifies Binance coins (`core`, `eligible`, `wind_down`, `stable`, `dust`), trims eligible alts above 25% weight, winds down illiquid/small alts, and requires one-time Telegram approval before the first sale of each existing coin.
- **AI (Gemini 2.5 Flash):** Advisory only — writes daily briefs, flags high-severity events (can pause buys, **never** blocks sells), and explains each trade in plain language.
- **No Redis:** Neon Postgres (`job_runs`, `orders.clientOrderId`, `settings.killSwitch`) + in-memory TTL cache.
- **Hosting:** Vercel Hobby (`fra1` Frankfurt) + Neon Free (`aws-eu-central-1`).

## Quick Start

```bash
cp .env.example .env
bun install
bun run typecheck
bun test
bun run dev
```

## Safety Rules (Hard-Coded)

- Spot only — no margin, futures, leverage, shorting, or options.
- Paper mode by default; live trading requires ≥30 days of paper trading, password, TOTP 2FA, and typed confirmation phrase.
- Binance Ed25519 keys verified at startup — withdrawals, margin, and futures must be disabled.
- Global kill switch in dashboard and via Telegram `/stop` (`/resume <totp>` requires 2FA).

## Generate Binance Ed25519 Key Pair

```bash
bun run gen:binance-key
```

## Local / VPS Scheduler (Alternative to Vercel Cron)

```bash
bun run scheduler:local
```
# trading-agent
# trading-agent
