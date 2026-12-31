import Decimal from "decimal.js";
import { median } from "./indicators";
import {
  CORE_CRYPTO_SYMBOLS,
  STABLECOIN_SYMBOLS,
  STOCK_WHITELIST,
  type DailyPnlStatus,
  type DailyPnlTargets,
  type OrderIntent,
  type RiskDecision,
  type RiskState,
} from "./types";

const STOCK_WHITELIST_SET = new Set<string>(STOCK_WHITELIST);
const CORE_CRYPTO_SET = new Set<string>(CORE_CRYPTO_SYMBOLS);
const STABLE_SET = new Set<string>(STABLECOIN_SYMBOLS);

const FIFTEEN_MIN_MS = 15 * 60_000;
const FIVE_MIN_MS = 5 * 60_000;

type RiskRule = (intent: OrderIntent, state: RiskState) => RiskDecision | null;

const ruleKillSwitch: RiskRule = (_intent, state) => {
  if (state.killSwitch) {
    return {
      approved: false,
      rule: "kill_switch",
      reason: "Global kill switch is active. All orders are blocked.",
    };
  }
  return null;
};

const ruleSpotOnly: RiskRule = (intent) => {
  if (intent.orderType && intent.orderType !== "market") {
    return {
      approved: false,
      rule: "spot_only",
      reason: `Disallowed order type: ${intent.orderType}. Only spot market orders are allowed.`,
    };
  }
  if (intent.leverage !== undefined && intent.leverage !== 1) {
    return {
      approved: false,
      rule: "spot_only",
      reason: `Leverage (${intent.leverage}x) is hard-blocked.`,
    };
  }
  return null;
};

const ruleLiveGate: RiskRule = (_intent, state) => {
  if (state.mode === "live" && state.paperDaysElapsed < 30) {
    return {
      approved: false,
      rule: "live_gate",
      reason: `Live mode blocked: requires >= 30 days of paper trading (currently ${state.paperDaysElapsed}).`,
    };
  }
  return null;
};

const ruleCoreBuyOnly: RiskRule = (intent) => {
  if (intent.sleeve === "core" && intent.side === "sell") {
    return {
      approved: false,
      rule: "core_buy_only",
      reason: "Core sleeve is strictly buy-only. Sell orders are rejected.",
    };
  }
  return null;
};

const ruleSatelliteOwnership: RiskRule = (intent, state) => {
  if (intent.sleeve === "satellite" && intent.side === "sell") {
    if (!state.strategyOwnedSymbols.includes(intent.symbol)) {
      return {
        approved: false,
        rule: "satellite_ownership",
        reason: `Strategy ${intent.strategyId} cannot sell ${intent.symbol} because it does not own it.`,
      };
    }
  }
  return null;
};

const ruleWhitelist: RiskRule = (intent, state) => {
  if (intent.assetClass === "equity") {
    if (!STOCK_WHITELIST_SET.has(intent.symbol)) {
      return {
        approved: false,
        rule: "whitelist",
        reason: `Equity symbol ${intent.symbol} is not in whitelist.`,
      };
    }
    return null;
  }

  // Crypto rules:
  // - Buying: only BTC, ETH, USDT, or re-buying held eligible coins (never buys an unheld alt)
  // - Selling: core, stable, or held crypto coins
  const heldSet = new Set(state.heldCryptoCoins);
  if (intent.side === "buy") {
    if (CORE_CRYPTO_SET.has(intent.symbol) || STABLE_SET.has(intent.symbol)) {
      return null;
    }
    if (intent.strategyId === "c1_trend200" && heldSet.has(intent.symbol)) {
      return null;
    }
    return {
      approved: false,
      rule: "whitelist",
      reason: `Crypto buy blocked for ${intent.symbol}: only BTC/ETH or held eligible coins (on C1 re-buy) may be bought.`,
    };
  }

  if (
    !CORE_CRYPTO_SET.has(intent.symbol) &&
    !STABLE_SET.has(intent.symbol) &&
    !heldSet.has(intent.symbol)
  ) {
    return {
      approved: false,
      rule: "whitelist",
      reason: `Crypto symbol ${intent.symbol} is not held or whitelisted.`,
    };
  }
  return null;
};

const ruleOrderSize: RiskRule = (intent, state) => {
  if (intent.notionalUsd.lte(0)) {
    return {
      approved: false,
      rule: "order_size",
      reason: "Order notional must be positive.",
    };
  }

  if (intent.assetClass === "equity") {
    const max = new Decimal(state.maxStockOrderUsd ?? 40);
    if (intent.notionalUsd.lt(1)) {
      return {
        approved: false,
        rule: "order_size",
        reason: `Stock order $${intent.notionalUsd.toFixed(2)} is below $1 minimum.`,
      };
    }
    if (intent.side === "buy" && intent.notionalUsd.gt(max)) {
      return {
        approved: false,
        rule: "order_size",
        reason: `Stock buy $${intent.notionalUsd.toFixed(2)} exceeds max single order $${max.toFixed(2)}.`,
      };
    }
    return null;
  }

  // Crypto: min $5 (Binance), max $25 for buys; existing-coin sells uncapped
  const maxCrypto = new Decimal(state.maxCryptoOrderUsd ?? 25);
  if (intent.notionalUsd.lt(5)) {
    return {
      approved: false,
      rule: "order_size",
      reason: `Crypto order $${intent.notionalUsd.toFixed(2)} is below Binance $5 minimum.`,
    };
  }
  if (intent.side === "buy" && intent.notionalUsd.gt(maxCrypto)) {
    return {
      approved: false,
      rule: "order_size",
      reason: `Crypto buy $${intent.notionalUsd.toFixed(2)} exceeds max single order $${maxCrypto.toFixed(2)}.`,
    };
  }
  return null;
};

const ruleBudgetLedger: RiskRule = (intent, state) => {
  if (intent.side !== "buy") return null;
  // Re-buys from satellite cash or crypto trend sales still stay bounded by available budget/cash
  if (intent.strategyId === "core_dca" || intent.strategyId === "c_dca") {
    if (intent.notionalUsd.gt(state.budgetAvailableUsd)) {
      return {
        approved: false,
        rule: "budget_ledger",
        reason: `Order $${intent.notionalUsd.toFixed(2)} exceeds remaining budget ledger $${state.budgetAvailableUsd.toFixed(2)}.`,
      };
    }
  }
  return null;
};

const ruleSettledCash: RiskRule = (intent, state) => {
  if (intent.assetClass === "equity" && intent.side === "buy") {
    if (intent.notionalUsd.gt(state.settledCashUsd)) {
      return {
        approved: false,
        rule: "settled_cash",
        reason: `Stock buy $${intent.notionalUsd.toFixed(2)} exceeds T+1 settled cash $${state.settledCashUsd.toFixed(2)}.`,
      };
    }
  }
  return null;
};

const ruleMarketHours: RiskRule = (intent, state) => {
  if (intent.assetClass === "equity" && !state.marketOpen) {
    return {
      approved: false,
      rule: "market_hours",
      reason: "US equity market is closed. Orders are only allowed during regular session.",
    };
  }
  return null;
};

const ruleStaleAndSanityQuote: RiskRule = (intent, state) => {
  const quote = state.quotes[intent.symbol];
  if (!quote) {
    return {
      approved: false,
      rule: "stale_data",
      reason: `Missing quote for ${intent.symbol}.`,
    };
  }

  const maxAge = intent.assetClass === "equity" ? FIFTEEN_MIN_MS : FIVE_MIN_MS;
  const ageMs = state.nowMs - quote.timestampMs;
  if (ageMs > maxAge) {
    return {
      approved: false,
      rule: "stale_data",
      reason: `Quote for ${intent.symbol} is stale (${Math.round(ageMs / 60_000)}m old).`,
    };
  }

  const hasEventForSymbol = state.eventFlags.some(
    (f) => f.scope === "market" || f.scope === intent.symbol
  );

  if (intent.assetClass === "equity" && quote.prevCloseUsd && quote.prevCloseUsd > 0) {
    const dev = Math.abs(quote.priceUsd - quote.prevCloseUsd) / quote.prevCloseUsd;
    if (dev > 0.05 && !hasEventForSymbol) {
      return {
        approved: false,
        rule: "price_sanity",
        reason: `Equity quote for ${intent.symbol} deviates ${(dev * 100).toFixed(1)}% from previous close without an event flag.`,
      };
    }
  }

  if (intent.assetClass === "crypto" && quote.referencePricesUsd && quote.referencePricesUsd.length > 0) {
    const med = median(quote.referencePricesUsd);
    if (med && med > 0) {
      const dev = Math.abs(quote.priceUsd - med) / med;
      if (dev > 0.08) {
        return {
          approved: false,
          rule: "price_sanity",
          reason: `Crypto quote for ${intent.symbol} deviates ${(dev * 100).toFixed(1)}% from 3-source median.`,
        };
      }
    }
  }

  return null;
};

const ruleDrawdownBreaker: RiskRule = (intent, state) => {
  if (intent.sleeve === "satellite" && intent.side === "buy" && state.satelliteDrawdownPct <= -0.15) {
    return {
      approved: false,
      rule: "drawdown_breaker",
      reason: `Satellite drawdown breaker triggered (${(state.satelliteDrawdownPct * 100).toFixed(1)}% <= -15%). New buys paused.`,
    };
  }
  if (intent.assetClass === "crypto" && intent.side === "buy" && state.cryptoDrawdownPct <= -0.35) {
    return {
      approved: false,
      rule: "drawdown_breaker",
      reason: `Crypto drawdown breaker triggered (${(state.cryptoDrawdownPct * 100).toFixed(1)}% <= -35%). Buys paused (sells still allowed).`,
    };
  }
  return null;
};

/**
 * Evaluates today's P&L against optional % and USD daily profit/loss limits.
 * Whichever threshold hits first triggers the breach. Loss limits take priority.
 */
export function evaluateDailyPnl(input: {
  baselineValueUsd: number;
  currentValueUsd: number;
  targets?: DailyPnlTargets;
}): DailyPnlStatus {
  const { baselineValueUsd, currentValueUsd, targets } = input;
  const pnlUsd = currentValueUsd - baselineValueUsd;
  const pnlPct = baselineValueUsd > 0 ? (pnlUsd / baselineValueUsd) * 100 : 0;

  if (targets) {
    const lossPctHit =
      targets.lossLimitPct != null &&
      targets.lossLimitPct > 0 &&
      pnlPct <= -Math.abs(targets.lossLimitPct);
    const lossUsdHit =
      targets.lossLimitUsd != null &&
      targets.lossLimitUsd > 0 &&
      pnlUsd <= -Math.abs(targets.lossLimitUsd);

    if (lossPctHit || lossUsdHit) {
      const reasons: string[] = [];
      if (lossPctHit) reasons.push(`${pnlPct.toFixed(2)}% <= -${Math.abs(targets.lossLimitPct!).toFixed(2)}%`);
      if (lossUsdHit) reasons.push(`$${pnlUsd.toFixed(2)} <= -$${Math.abs(targets.lossLimitUsd!).toFixed(2)}`);
      return {
        baselineValueUsd,
        currentValueUsd,
        pnlUsd,
        pnlPct,
        breach: "loss_limit",
        action: targets.lossAction ?? "pause_only",
        reason: `Daily loss limit hit (${reasons.join(" & ")}).`,
      };
    }

    const profitPctHit =
      targets.profitTargetPct != null &&
      targets.profitTargetPct > 0 &&
      pnlPct >= Math.abs(targets.profitTargetPct);
    const profitUsdHit =
      targets.profitTargetUsd != null &&
      targets.profitTargetUsd > 0 &&
      pnlUsd >= Math.abs(targets.profitTargetUsd);

    if (profitPctHit || profitUsdHit) {
      const reasons: string[] = [];
      if (profitPctHit) reasons.push(`${pnlPct.toFixed(2)}% >= +${Math.abs(targets.profitTargetPct!).toFixed(2)}%`);
      if (profitUsdHit) reasons.push(`$${pnlUsd.toFixed(2)} >= +$${Math.abs(targets.profitTargetUsd!).toFixed(2)}`);
      return {
        baselineValueUsd,
        currentValueUsd,
        pnlUsd,
        pnlPct,
        breach: "profit_target",
        action: targets.profitAction ?? "pause_and_flatten",
        reason: `Daily profit target hit (${reasons.join(" & ")}).`,
      };
    }
  }

  return {
    baselineValueUsd,
    currentValueUsd,
    pnlUsd,
    pnlPct,
    breach: "none",
  };
}

const ruleDailyPnlGuard: RiskRule = (intent, state) => {
  // Daily P&L guardrails may ONLY pause new buys — NEVER block protective sells!
  if (intent.side === "sell") return null;
  if (!state.dailyPnlTargets) return null;
  if (state.dailyPnlUsd === undefined && state.dailyPnlPct === undefined) return null;

  const targets = state.dailyPnlTargets;
  const pnlUsd = state.dailyPnlUsd ?? 0;
  const pnlPct = state.dailyPnlPct ?? 0;

  const lossPctHit =
    state.dailyPnlPct !== undefined &&
    targets.lossLimitPct != null &&
    targets.lossLimitPct > 0 &&
    pnlPct <= -Math.abs(targets.lossLimitPct);
  const lossUsdHit =
    state.dailyPnlUsd !== undefined &&
    targets.lossLimitUsd != null &&
    targets.lossLimitUsd > 0 &&
    pnlUsd <= -Math.abs(targets.lossLimitUsd);

  if (lossPctHit || lossUsdHit) {
    return {
      approved: false,
      rule: "daily_loss_limit",
      reason: `Daily loss limit hit (${pnlPct.toFixed(2)}% / $${pnlUsd.toFixed(2)}). New buys paused until next UTC day.`,
    };
  }

  const profitPctHit =
    state.dailyPnlPct !== undefined &&
    targets.profitTargetPct != null &&
    targets.profitTargetPct > 0 &&
    pnlPct >= Math.abs(targets.profitTargetPct);
  const profitUsdHit =
    state.dailyPnlUsd !== undefined &&
    targets.profitTargetUsd != null &&
    targets.profitTargetUsd > 0 &&
    pnlUsd >= Math.abs(targets.profitTargetUsd);

  if (profitPctHit || profitUsdHit) {
    return {
      approved: false,
      rule: "daily_profit_target",
      reason: `Daily profit target hit (${pnlPct.toFixed(2)}% / $${pnlUsd.toFixed(2)}). New buys paused until next UTC day.`,
    };
  }

  return null;
};

const ruleAiEventVeto: RiskRule = (intent, state) => {
  // AI high-severity flags may ONLY pause buys — NEVER block sells!
  if (intent.side === "sell") return null;

  const veto = state.eventFlags.find(
    (f) =>
      f.severity === "high" &&
      (f.scope === "market" ||
        f.scope === intent.symbol ||
        (intent.assetClass === "crypto" && f.scope.toLowerCase() === "binance"))
  );
  if (veto) {
    return {
      approved: false,
      rule: "ai_event_veto",
      reason: `High-severity event paused buy for ${intent.symbol}: ${veto.note}`,
    };
  }
  return null;
};

const RULES: RiskRule[] = [
  ruleKillSwitch,
  ruleSpotOnly,
  ruleLiveGate,
  ruleCoreBuyOnly,
  ruleSatelliteOwnership,
  ruleWhitelist,
  ruleOrderSize,
  ruleBudgetLedger,
  ruleSettledCash,
  ruleMarketHours,
  ruleStaleAndSanityQuote,
  ruleDrawdownBreaker,
  ruleDailyPnlGuard,
  ruleAiEventVeto,
];

/**
 * Evaluates an order intent through all hard-coded risk rules in order.
 * Returns { approved: true, requiresApproval: true } when an existing crypto
 * coin needs its one-time Telegram approval before its first sale.
 */
export function evaluateRisk(intent: OrderIntent, state: RiskState): RiskDecision {
  for (const rule of RULES) {
    const result = rule(intent, state);
    if (result) return result;
  }

  if (
    intent.assetClass === "crypto" &&
    intent.side === "sell" &&
    intent.isExistingCoinSale &&
    state.requireFirstSaleApproval &&
    !state.firstSaleApprovedMap[intent.symbol]
  ) {
    return {
      approved: true,
      requiresApproval: true,
      rule: "first_sale_approval",
      reason: `First sale of existing coin ${intent.symbol} requires one-time Telegram approval.`,
    };
  }

  return { approved: true };
}
