import type Decimal from "decimal.js";
import type { z } from "zod";

export type AssetClass = "equity" | "crypto";
export type Sleeve = "core" | "satellite" | "crypto";
export type OrderSide = "buy" | "sell";
export type StrategyId =
  | "core_dca"
  | "s1_trend200"
  | "s2_dual_momentum"
  | "s3_rsi2"
  | "c_dca"
  | "c1_trend200"
  | "crypto_holdings_manager";

export type CoinClass = "core" | "eligible" | "wind_down" | "stable" | "dust";

export type DailyPnlAction = "pause_only" | "pause_and_flatten";

export interface DailyPnlTargets {
  lossLimitPct?: number | null; // positive magnitude e.g. 3 means -3%
  lossLimitUsd?: number | null; // positive magnitude e.g. 25 means -$25
  profitTargetPct?: number | null; // positive magnitude e.g. 5 means +5%
  profitTargetUsd?: number | null; // positive magnitude e.g. 40 means +$40
  lossAction?: DailyPnlAction;
  profitAction?: DailyPnlAction;
}

export interface DailyPnlStatus {
  baselineValueUsd: number;
  currentValueUsd: number;
  pnlUsd: number;
  pnlPct: number; // percentage e.g. -3.2 or +5.1
  breach: "none" | "loss_limit" | "profit_target";
  reason?: string;
  action?: DailyPnlAction;
}

export interface Bar {
  date: string; // YYYY-MM-DD (UTC)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type BarsBySymbol = Record<string, Bar[]>;

export interface OrderIntent {
  strategyId: StrategyId;
  sleeve: Sleeve;
  assetClass: AssetClass;
  symbol: string;
  side: OrderSide;
  notionalUsd: Decimal;
  /** Optional explicit flag used by safety tests/guards */
  orderType?: "market" | "margin" | "short" | "option";
  leverage?: number;
  /** If selling an existing holding, marks that this intent may sell entire position */
  sellAll?: boolean;
  /** Marks a trade on an existing imported crypto coin */
  isExistingCoinSale?: boolean;
  /** Marks a trim on an eligible altcoin exceeding concentration limit */
  isConcentrationTrim?: boolean;
  reason: string;
  decisionContext: Record<string, unknown>;
}

export interface PositionEntry {
  symbol: string;
  quantity: Decimal;
  costBasisUsd: Decimal;
}

export interface Strategy<C> {
  id: StrategyId;
  sleeve: Sleeve;
  configSchema: z.ZodType<C>;
  decide(input: {
    bars: BarsBySymbol;
    asOf: string; // YYYY-MM-DD inclusive cutoff (no lookahead!)
    positions: Record<string, PositionEntry>;
    cash: Decimal;
    cfg: C;
  }): OrderIntent[];
}

export interface EventFlag {
  scope: string; // e.g. "market", "VOO", "BTC", "binance"
  type: "hack" | "delisting" | "regulatory" | "earnings" | "macro" | "halt";
  severity: "low" | "high";
  note: string;
}

export interface BriefInput {
  regime: "risk_on" | "neutral" | "risk_off";
  sentiment: Record<string, number>; // symbol -> [-1, 1]
  eventFlags: EventFlag[];
}

export interface Holding {
  asset: string;
  quantity: Decimal;
  priceUsd: Decimal;
  valueUsd: Decimal;
  coinClass?: CoinClass;
  firstSaleApproved?: boolean;
  firstSeenDate?: string; // YYYY-MM-DD
  lastTrimmedDate?: string | null; // YYYY-MM-DD
}

export interface CoinMarket {
  asset: string;
  rank: number;
  hasUsdtPair: boolean;
  vol24hUsd: number;
  priceUsd: number;
}

export interface QuoteSanity {
  priceUsd: number;
  timestampMs: number;
  prevCloseUsd?: number;
  /** For crypto 3-source median sanity check */
  referencePricesUsd?: number[];
}

export interface RiskState {
  nowMs: number;
  mode: "paper" | "live";
  paperDaysElapsed: number;
  killSwitch: boolean;
  marketOpen: boolean;
  /** Available budget from ledger for this asset class */
  budgetAvailableUsd: Decimal;
  /** Settled cash available (for stocks T+1 cash account) */
  settledCashUsd: Decimal;
  /** Current Satellite sleeve drawdown from peak as negative decimal e.g. -0.16 = -16% */
  satelliteDrawdownPct: number;
  /** Current Crypto total drawdown from peak as negative decimal e.g. -0.36 = -36% */
  cryptoDrawdownPct: number;
  /** Optional intraday P&L vs UTC daily opening baseline */
  dailyPnlUsd?: number;
  /** Optional intraday P&L percent vs UTC daily opening baseline (e.g. -3.5 = -3.5%) */
  dailyPnlPct?: number;
  /** Optional daily profit/loss targets (triggers on whichever % or USD threshold hits first) */
  dailyPnlTargets?: DailyPnlTargets;
  /** Current quote data keyed by symbol */
  quotes: Record<string, QuoteSanity>;
  /** Symbols held in the requesting strategy's own position book */
  strategyOwnedSymbols: string[];
  /** Existing crypto coins currently held on Binance (eligible or wind_down) */
  heldCryptoCoins: string[];
  /** Whether each existing crypto coin has already had its first sale approved */
  firstSaleApprovedMap: Record<string, boolean>;
  /** Global setting for requiring Telegram approval on first sale of an existing coin */
  requireFirstSaleApproval: boolean;
  /** Active AI event flags */
  eventFlags: EventFlag[];
  /** Max order limits */
  maxStockOrderUsd?: number;
  maxCryptoOrderUsd?: number;
}

export interface RiskDecision {
  approved: boolean;
  rule?: string;
  reason?: string;
  requiresApproval?: boolean;
}

export const STOCK_WHITELIST = ["VOO", "QQQ", "VXUS", "SGOV", "BIL"] as const;
export const CORE_CRYPTO_SYMBOLS = ["BTC", "ETH"] as const;
export const STABLECOIN_SYMBOLS = ["USDT", "USDC", "FDUSD"] as const;
