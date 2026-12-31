import { evaluateDailyPnl, type CoinClass, type DailyPnlAction, type EventFlag } from "@steady/core";
import { hasDatabaseConfigured, tryGetDb, settings, orders, holdings, aiBriefs, riskEvents, approvals, brokerAccounts, users, portfolioSnapshots } from "@steady/db";
import { asc, desc, eq } from "drizzle-orm";

export interface DashboardHolding {
  assetClass: "equity" | "crypto";
  broker: string;
  symbol: string;
  quantity: number;
  priceUsd: number;
  valueUsd: number;
  coinClass?: CoinClass | null;
  firstSaleApproved: boolean;
}

export interface DashboardOrder {
  id: string;
  clientOrderId: string;
  broker: string;
  mode: "paper" | "live";
  strategyId: string;
  assetClass: "equity" | "crypto";
  symbol: string;
  side: "buy" | "sell";
  notionalUsd: number;
  status: string;
  explanation: string;
  decisionContext: Record<string, unknown>;
  createdAt: string;
}

export interface DashboardStrategy {
  id: string;
  name: string;
  sleeve: "core" | "satellite" | "crypto";
  description: string;
  enabled: boolean;
  backtestPassed: boolean;
  maxDrawdownPct: number;
  benchmarkMaxDrawdownPct: number;
  cagrPct: number;
}

export interface DashboardBrief {
  date: string;
  regime: "risk_on" | "neutral" | "risk_off";
  sentiment: Record<string, number>;
  eventFlags: EventFlag[];
  summary: string;
}

export interface DashboardRiskEvent {
  id: string;
  rule: string;
  severity: "info" | "warning" | "critical";
  symbol?: string | null;
  strategyId?: string | null;
  reason: string;
  createdAt: string;
}

export interface DashboardApproval {
  id: string;
  symbol: string;
  notionalUsd: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
}

export interface AppState {
  databaseConnected: boolean;
  userConfigured: boolean;
  mode: "paper" | "live";
  killSwitch: boolean;
  killSwitchReason: string | null;
  paperDaysElapsed: number;
  initialStocksBudgetUsd: number;
  monthlyBudgetUsd: number;
  stocksPct: number;
  cryptoPct: number;
  coreSplitPct: number;
  satelliteSplitPct: number;
  requireFirstSaleApproval: boolean;
  dailyLossLimitPct: number | null;
  dailyLossLimitUsd: number | null;
  dailyProfitTargetPct: number | null;
  dailyProfitTargetUsd: number | null;
  dailyLossAction: DailyPnlAction;
  dailyProfitAction: DailyPnlAction;
  dailyBaselineValueUsd: number;
  dailyPnlUsd: number;
  dailyPnlPct: number;
  dailyPnlBreach: "none" | "loss_limit" | "profit_target";
  telegramLinked: boolean;
  alpacaConfigured: boolean;
  binanceConfigured: boolean;
  totalValueUsd: number;
  stocksValueUsd: number;
  cryptoValueUsd: number;
  cashUsd: number;
  totalInvestedUsd: number;
  plainDcaBenchmarkUsd: number;
  satelliteDrawdownPct: number;
  cryptoDrawdownPct: number;
  holdings: DashboardHolding[];
  orders: DashboardOrder[];
  strategies: DashboardStrategy[];
  latestBrief: DashboardBrief;
  riskEvents: DashboardRiskEvent[];
  approvals: DashboardApproval[];
  equitySeries: Array<{ date: string; value: number; benchmark: number }>;
}

// In-memory state used seamlessly when DATABASE_URL is not yet configured (local demo/tests)
let demoKillSwitch = false;
let demoKillSwitchReason: string | null = null;
let demoRequireApproval = true;
let demoDailyLossLimitPct: number | null = null;
let demoDailyLossLimitUsd: number | null = null;
let demoDailyProfitTargetPct: number | null = null;
let demoDailyProfitTargetUsd: number | null = null;
let demoDailyLossAction: DailyPnlAction = "pause_only";
let demoDailyProfitAction: DailyPnlAction = "pause_and_flatten";
let demoMode: "paper" | "live" = "paper";
let demoTelegramLinked = false;
let demoAlpacaConfigured = false;
let demoBinanceConfigured = false;
const demoStrategyEnabled: Record<string, boolean> = {
  core_dca: true,
  s1_trend200: true,
  s2_dual_momentum: true,
  s3_rsi2: false,
  c_dca: true,
  c1_trend200: true,
};

const demoApprovals: DashboardApproval[] = [
  {
    id: "appr-demo-1",
    symbol: "OLDCOIN",
    notionalUsd: 18.4,
    reason: "Wind-down coin closed >3% below its 200-day average for 2 days. One-time Telegram approval requested before first sale to USDT.",
    status: "pending",
    createdAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
  },
];

export const DEFAULT_STRATEGIES: DashboardStrategy[] = [
  {
    id: "core_dca",
    name: "Core Smart DCA",
    sleeve: "core",
    description: "Weekly buy-only DCA into VOO (60%) / QQQ (20%) / VXUS (20%). Multiplier clamped to 0.5x–1.5x using 200DMA, VIX, and Gemini sentiment.",
    enabled: true,
    backtestPassed: true,
    maxDrawdownPct: -24.1,
    benchmarkMaxDrawdownPct: -33.7,
    cagrPct: 9.8,
  },
  {
    id: "s1_trend200",
    name: "S1: 200-Day Trend Filter",
    sleeve: "satellite",
    description: "Rotates between VOO and SGOV (T-bills) on ±2% breach of 200DMA confirmed for 2 consecutive closes.",
    enabled: true,
    backtestPassed: true,
    maxDrawdownPct: -19.4,
    benchmarkMaxDrawdownPct: -51.2,
    cagrPct: 8.6,
  },
  {
    id: "s2_dual_momentum",
    name: "S2: Dual Momentum",
    sleeve: "satellite",
    description: "Monthly rotation into strongest 12m return between VOO and VXUS, or SGOV if both trail T-bills.",
    enabled: true,
    backtestPassed: true,
    maxDrawdownPct: -22.8,
    benchmarkMaxDrawdownPct: -51.2,
    cagrPct: 9.2,
  },
  {
    id: "s3_rsi2",
    name: "S3: RSI(2) Dip Buying",
    sleeve: "satellite",
    description: "Optional mean-reversion sleeve: buys VOO when above 200DMA & RSI(2) < 10; exits on 5DMA, 10d time stop, or -8% stop-loss.",
    enabled: false,
    backtestPassed: true,
    maxDrawdownPct: -16.5,
    benchmarkMaxDrawdownPct: -51.2,
    cagrPct: 7.4,
  },
  {
    id: "c_dca",
    name: "C-DCA: Crypto Accumulation",
    sleeve: "crypto",
    description: "Accrues $7.50/month and buys underweight BTC (60%) / ETH (40%) once ≥ $5 (Binance minimum) is available.",
    enabled: true,
    backtestPassed: true,
    maxDrawdownPct: -52.0,
    benchmarkMaxDrawdownPct: -76.5,
    cagrPct: 31.4,
  },
  {
    id: "c1_trend200",
    name: "C1: Crypto 200DMA Filter",
    sleeve: "crypto",
    description: "Per-coin ±3% 200DMA filter (2-day confirm). Exits to USDT in bear trends; re-buys Core & Eligible coins only.",
    enabled: true,
    backtestPassed: true,
    maxDrawdownPct: -39.2,
    benchmarkMaxDrawdownPct: -76.5,
    cagrPct: 36.1,
  },
];

export function setDemoKillSwitch(active: boolean, reason: string | null): void {
  demoKillSwitch = active;
  demoKillSwitchReason = reason;
}

export function setDemoStrategyEnabled(id: string, enabled: boolean): void {
  demoStrategyEnabled[id] = enabled;
}

export function decideDemoApproval(id: string, status: "approved" | "rejected"): DashboardApproval | null {
  const item = demoApprovals.find((a) => a.id === id);
  if (!item) return null;
  item.status = status;
  return item;
}

export function updateDemoSettings(patch: {
  requireFirstSaleApproval?: boolean;
  dailyLossLimitPct?: number | null;
  dailyLossLimitUsd?: number | null;
  dailyProfitTargetPct?: number | null;
  dailyProfitTargetUsd?: number | null;
  dailyLossAction?: DailyPnlAction;
  dailyProfitAction?: DailyPnlAction;
  telegramLinked?: boolean;
  alpacaConfigured?: boolean;
  binanceConfigured?: boolean;
  mode?: "paper" | "live";
}): void {
  if (patch.requireFirstSaleApproval !== undefined) demoRequireApproval = patch.requireFirstSaleApproval;
  if (patch.dailyLossLimitPct !== undefined) demoDailyLossLimitPct = patch.dailyLossLimitPct;
  if (patch.dailyLossLimitUsd !== undefined) demoDailyLossLimitUsd = patch.dailyLossLimitUsd;
  if (patch.dailyProfitTargetPct !== undefined) demoDailyProfitTargetPct = patch.dailyProfitTargetPct;
  if (patch.dailyProfitTargetUsd !== undefined) demoDailyProfitTargetUsd = patch.dailyProfitTargetUsd;
  if (patch.dailyLossAction !== undefined) demoDailyLossAction = patch.dailyLossAction;
  if (patch.dailyProfitAction !== undefined) demoDailyProfitAction = patch.dailyProfitAction;
  if (patch.telegramLinked !== undefined) demoTelegramLinked = patch.telegramLinked;
  if (patch.alpacaConfigured !== undefined) demoAlpacaConfigured = patch.alpacaConfigured;
  if (patch.binanceConfigured !== undefined) demoBinanceConfigured = patch.binanceConfigured;
  if (patch.mode !== undefined) demoMode = patch.mode;
}

export async function getAppState(): Promise<AppState> {
  const baseDemo: AppState = {
    databaseConnected: hasDatabaseConfigured(),
    userConfigured: false,
    mode: demoMode,
    killSwitch: demoKillSwitch,
    killSwitchReason: demoKillSwitchReason,
    paperDaysElapsed: 6,
    initialStocksBudgetUsd: 100,
    monthlyBudgetUsd: 50,
    stocksPct: 85,
    cryptoPct: 15,
    coreSplitPct: 70,
    satelliteSplitPct: 30,
    requireFirstSaleApproval: demoRequireApproval,
    dailyLossLimitPct: demoDailyLossLimitPct,
    dailyLossLimitUsd: demoDailyLossLimitUsd,
    dailyProfitTargetPct: demoDailyProfitTargetPct,
    dailyProfitTargetUsd: demoDailyProfitTargetUsd,
    dailyLossAction: demoDailyLossAction,
    dailyProfitAction: demoDailyProfitAction,
    dailyBaselineValueUsd: 246.2,
    dailyPnlUsd: 2.42,
    dailyPnlPct: 0.98,
    dailyPnlBreach: "none",
    telegramLinked: demoTelegramLinked,
    alpacaConfigured: demoAlpacaConfigured,
    binanceConfigured: demoBinanceConfigured,
    totalValueUsd: 248.62,
    stocksValueUsd: 103.85,
    cryptoValueUsd: 112.42,
    cashUsd: 32.35,
    totalInvestedUsd: 238.0,
    plainDcaBenchmarkUsd: 244.18,
    satelliteDrawdownPct: -1.8,
    cryptoDrawdownPct: -6.4,
    holdings: [
      { assetClass: "equity", broker: "alpaca", symbol: "VOO", quantity: 0.118, priceUsd: 512.3, valueUsd: 60.45, firstSaleApproved: true },
      { assetClass: "equity", broker: "alpaca", symbol: "QQQ", quantity: 0.045, priceUsd: 492.0, valueUsd: 22.14, firstSaleApproved: true },
      { assetClass: "equity", broker: "alpaca", symbol: "VXUS", quantity: 0.348, priceUsd: 61.09, valueUsd: 21.26, firstSaleApproved: true },
      { assetClass: "crypto", broker: "binance", symbol: "BTC", quantity: 0.00051, priceUsd: 92400, valueUsd: 47.12, coinClass: "core", firstSaleApproved: false },
      { assetClass: "crypto", broker: "binance", symbol: "ETH", quantity: 0.0092, priceUsd: 3120, valueUsd: 28.7, coinClass: "core", firstSaleApproved: false },
      { assetClass: "crypto", broker: "binance", symbol: "SOL", quantity: 0.08, priceUsd: 185, valueUsd: 14.8, coinClass: "eligible", firstSaleApproved: false },
      { assetClass: "crypto", broker: "binance", symbol: "OLDCOIN", quantity: 92, priceUsd: 0.2, valueUsd: 18.4, coinClass: "wind_down", firstSaleApproved: false },
      { assetClass: "crypto", broker: "binance", symbol: "BNB", quantity: 0.0056, priceUsd: 607, valueUsd: 3.4, coinClass: "dust", firstSaleApproved: false },
    ],
    orders: [
      {
        id: "ord-demo-1",
        clientOrderId: "core_dca_VOO_2026-12-22",
        broker: "paper",
        mode: "paper",
        strategyId: "core_dca",
        assetClass: "equity",
        symbol: "VOO",
        side: "buy",
        notionalUsd: 33.08,
        status: "filled",
        explanation: "Bought $33.08 of VOO as part of your weekly Core Smart DCA (initial tranche #2 + base weekly budget) at 1.0x multiplier.",
        decisionContext: { multiplier: 1.0, trendMult: 1.0, fearMult: 1.0, aiMult: 1.0, vix: 15.4, sma200: 486.2 },
        createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      },
      {
        id: "ord-demo-2",
        clientOrderId: "c_dca_BTC_2026-12-20",
        broker: "paper",
        mode: "paper",
        strategyId: "c_dca",
        assetClass: "crypto",
        symbol: "BTC",
        side: "buy",
        notionalUsd: 7.5,
        status: "filled",
        explanation: "Bought $7.50 of BTC once your crypto ledger cleared the $5 Binance minimum. BTC was slightly underweight versus your 60/40 BTC/ETH target.",
        decisionContext: { multiplier: 1.0, fearGreedIndex: 58, sma200: 78500 },
        createdAt: new Date(Date.now() - 5 * 86_400_000).toISOString(),
      },
    ],
    strategies: DEFAULT_STRATEGIES.map((s) => ({
      ...s,
      enabled: demoStrategyEnabled[s.id] ?? s.enabled,
    })),
    latestBrief: {
      date: new Date().toISOString().slice(0, 10),
      regime: "neutral",
      sentiment: { VOO: 0.2, QQQ: 0.25, VXUS: 0.05, BTC: 0.15, ETH: 0.05 },
      eventFlags: [],
      summary: "Equity markets remain above their 200-day moving averages with moderate volatility. Crypto remains constructive with no high-severity exchange or delisting alerts. Connect GEMINI_API_KEY in .env to enable live daily research generation.",
    },
    riskEvents: [
      {
        id: "re-demo-1",
        rule: "first_sale_approval",
        severity: "warning",
        symbol: "OLDCOIN",
        strategyId: "crypto_holdings_manager",
        reason: "First sale of existing coin OLDCOIN requires one-time Telegram approval.",
        createdAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
      },
    ],
    approvals: [...demoApprovals],
    equitySeries: [
      { date: "2026-12-01", value: 238.0, benchmark: 238.0 },
      { date: "2026-12-08", value: 240.1, benchmark: 239.4 },
      { date: "2026-12-15", value: 243.5, benchmark: 241.2 },
      { date: "2026-12-22", value: 246.2, benchmark: 242.9 },
      { date: "2026-12-29", value: 248.62, benchmark: 244.18 },
    ],
  };

  const db = tryGetDb();
  if (!db) return baseDemo;

  try {
    const todayUtc = new Date().toISOString().slice(0, 10);
    const [settingsRows, userRows, holdingRows, orderRows, briefRows, riskRows, approvalRows, brokerRows, todaySnapRows, latestSnapRows] =
      await Promise.all([
        db.select().from(settings).where(eq(settings.id, 1)).limit(1),
        db.select().from(users).limit(1),
        db.select().from(holdings).limit(100),
        db.select().from(orders).orderBy(desc(orders.createdAt)).limit(50),
        db.select().from(aiBriefs).orderBy(desc(aiBriefs.date)).limit(1),
        db.select().from(riskEvents).orderBy(desc(riskEvents.createdAt)).limit(50),
        db.select().from(approvals).orderBy(desc(approvals.createdAt)).limit(25),
        db.select().from(brokerAccounts).limit(10),
        db
          .select()
          .from(portfolioSnapshots)
          .where(eq(portfolioSnapshots.snapshotDate, todayUtc))
          .orderBy(asc(portfolioSnapshots.createdAt))
          .limit(1),
        db
          .select()
          .from(portfolioSnapshots)
          .orderBy(desc(portfolioSnapshots.createdAt))
          .limit(1),
      ]);

    const s = settingsRows[0];
    if (s) {
      baseDemo.mode = s.mode;
      baseDemo.killSwitch = s.killSwitch;
      baseDemo.killSwitchReason = s.killSwitchReason;
      baseDemo.paperDaysElapsed = Math.max(
        0,
        Math.floor((Date.now() - s.paperStartedAt.getTime()) / 86_400_000)
      );
      baseDemo.initialStocksBudgetUsd = Number(s.initialStocksBudgetUsd);
      baseDemo.monthlyBudgetUsd = Number(s.monthlyBudgetUsd);
      baseDemo.stocksPct = Number(s.stocksPct);
      baseDemo.cryptoPct = Number(s.cryptoPct);
      baseDemo.coreSplitPct = Number(s.coreSplitPct);
      baseDemo.satelliteSplitPct = Number(s.satelliteSplitPct);
      baseDemo.requireFirstSaleApproval = s.requireFirstSaleApproval;
      baseDemo.dailyLossLimitPct = s.dailyLossLimitPct != null ? Number(s.dailyLossLimitPct) : null;
      baseDemo.dailyLossLimitUsd = s.dailyLossLimitUsd != null ? Number(s.dailyLossLimitUsd) : null;
      baseDemo.dailyProfitTargetPct = s.dailyProfitTargetPct != null ? Number(s.dailyProfitTargetPct) : null;
      baseDemo.dailyProfitTargetUsd = s.dailyProfitTargetUsd != null ? Number(s.dailyProfitTargetUsd) : null;
      baseDemo.dailyLossAction = s.dailyLossAction;
      baseDemo.dailyProfitAction = s.dailyProfitAction;
      baseDemo.telegramLinked = Boolean(s.telegramChatId);
    }

    const baselineSnap = todaySnapRows[0] ?? latestSnapRows[0];
    if (baselineSnap) {
      baseDemo.dailyBaselineValueUsd = Number(baselineSnap.totalValueUsd);
    }

    baseDemo.userConfigured = userRows.length > 0;
    baseDemo.alpacaConfigured = brokerRows.some((b) => b.broker === "alpaca");
    baseDemo.binanceConfigured = brokerRows.some((b) => b.broker === "binance");

    if (holdingRows.length > 0) {
      baseDemo.holdings = holdingRows.map((h) => ({
        assetClass: h.assetClass,
        broker: h.broker,
        symbol: h.symbol,
        quantity: Number(h.quantity),
        priceUsd: Number(h.currentPriceUsd ?? 0),
        valueUsd: Number(h.valueUsd ?? 0),
        coinClass: h.coinClass,
        firstSaleApproved: h.firstSaleApproved,
      }));
    }

    if (orderRows.length > 0) {
      baseDemo.orders = orderRows.map((o) => ({
        id: o.id,
        clientOrderId: o.clientOrderId,
        broker: o.broker,
        mode: o.mode,
        strategyId: o.strategyId,
        assetClass: o.assetClass,
        symbol: o.symbol,
        side: o.side,
        notionalUsd: Number(o.notionalUsd),
        status: o.status,
        explanation: o.explanation ?? "",
        decisionContext: (o.decisionContext as Record<string, unknown>) ?? {},
        createdAt: o.createdAt.toISOString(),
      }));
    }

    if (briefRows[0]) {
      baseDemo.latestBrief = {
        date: briefRows[0].date,
        regime: briefRows[0].regime,
        sentiment: (briefRows[0].sentiment as Record<string, number>) ?? {},
        eventFlags: (briefRows[0].eventFlags as EventFlag[]) ?? [],
        summary: briefRows[0].summary,
      };
    }

    if (riskRows.length > 0) {
      baseDemo.riskEvents = riskRows.map((r) => ({
        id: r.id,
        rule: r.rule,
        severity: r.severity,
        symbol: r.symbol,
        strategyId: r.strategyId,
        reason: r.reason,
        createdAt: r.createdAt.toISOString(),
      }));
    }

    if (approvalRows.length > 0) {
      baseDemo.approvals = approvalRows.map((a) => ({
        id: a.id,
        symbol: a.symbol,
        notionalUsd: Number(a.notionalUsd ?? 0),
        reason: a.reason,
        status: a.status === "expired" ? "rejected" : a.status,
        createdAt: a.createdAt.toISOString(),
      }));
    }
  } catch {
    // Gracefully return demo state if DB tables haven't been pushed yet
  }

  const dailyStatus = evaluateDailyPnl({
    baselineValueUsd: baseDemo.dailyBaselineValueUsd,
    currentValueUsd: baseDemo.totalValueUsd,
    targets: {
      lossLimitPct: baseDemo.dailyLossLimitPct,
      lossLimitUsd: baseDemo.dailyLossLimitUsd,
      profitTargetPct: baseDemo.dailyProfitTargetPct,
      profitTargetUsd: baseDemo.dailyProfitTargetUsd,
      lossAction: baseDemo.dailyLossAction,
      profitAction: baseDemo.dailyProfitAction,
    },
  });
  baseDemo.dailyPnlUsd = dailyStatus.pnlUsd;
  baseDemo.dailyPnlPct = dailyStatus.pnlPct;
  baseDemo.dailyPnlBreach = dailyStatus.breach;

  return baseDemo;
}
