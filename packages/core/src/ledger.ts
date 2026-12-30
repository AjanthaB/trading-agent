import Decimal from "decimal.js";
import type { AssetClass } from "./types";

export interface BudgetConfig {
  initialStocksUsd: Decimal;
  monthlyTotalUsd: Decimal;
  stocksPct: Decimal; // e.g. 0.85
  cryptoPct: Decimal; // e.g. 0.15
  coreSplitPct: Decimal; // e.g. 0.70
  satelliteSplitPct: Decimal; // e.g. 0.30
  initialSpreadWeeks: number; // 4
}

export const DEFAULT_BUDGET_CONFIG: BudgetConfig = {
  initialStocksUsd: new Decimal(100),
  monthlyTotalUsd: new Decimal(50),
  stocksPct: new Decimal("0.85"),
  cryptoPct: new Decimal("0.15"),
  coreSplitPct: new Decimal("0.70"),
  satelliteSplitPct: new Decimal("0.30"),
  initialSpreadWeeks: 4,
};

export interface LedgerEntry {
  assetClass: AssetClass;
  entryType: "initial" | "monthly_accrual" | "spend" | "adjustment";
  /** Positive for inflows (initial/accrual), negative for spend */
  amountUsd: Decimal;
}

/**
 * Returns the weekly portion of the initial $100 stocks budget spread over N weeks.
 * For weekIndex 0..3 -> $25/week ($100 / 4). For weekIndex >= 4 -> $0.
 */
export function computeInitialTranche(
  weekIndex: number,
  cfg: BudgetConfig = DEFAULT_BUDGET_CONFIG
): Decimal {
  if (weekIndex < 0 || weekIndex >= cfg.initialSpreadWeeks) {
    return new Decimal(0);
  }
  return cfg.initialStocksUsd.div(cfg.initialSpreadWeeks).toDecimalPlaces(2, Decimal.ROUND_DOWN);
}

/**
 * Returns the monthly accrual amounts for stocks ($42.50) and crypto ($7.50).
 */
export function computeMonthlyAccrual(cfg: BudgetConfig = DEFAULT_BUDGET_CONFIG): {
  stocksUsd: Decimal;
  cryptoUsd: Decimal;
  coreWeeklyUsd: Decimal;
  satelliteMonthlyUsd: Decimal;
} {
  const stocksUsd = cfg.monthlyTotalUsd.mul(cfg.stocksPct).toDecimalPlaces(2);
  const cryptoUsd = cfg.monthlyTotalUsd.mul(cfg.cryptoPct).toDecimalPlaces(2);
  const coreMonthly = stocksUsd.mul(cfg.coreSplitPct);
  const coreWeeklyUsd = coreMonthly.mul(12).div(52).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  const satelliteMonthlyUsd = stocksUsd.mul(cfg.satelliteSplitPct).toDecimalPlaces(2);
  return { stocksUsd, cryptoUsd, coreWeeklyUsd, satelliteMonthlyUsd };
}

/**
 * Computes total accrued, total spent, and remaining available budget for an asset class.
 */
export function summarizeLedger(entries: LedgerEntry[], assetClass: AssetClass): {
  accruedUsd: Decimal;
  spentUsd: Decimal;
  availableUsd: Decimal;
} {
  let accrued = new Decimal(0);
  let spent = new Decimal(0);

  for (const e of entries) {
    if (e.assetClass !== assetClass) continue;
    if (e.entryType === "spend") {
      spent = spent.plus(e.amountUsd.abs());
    } else if (e.amountUsd.gte(0)) {
      accrued = accrued.plus(e.amountUsd);
    } else {
      spent = spent.plus(e.amountUsd.abs());
    }
  }

  const available = Decimal.max(0, accrued.minus(spent));
  return {
    accruedUsd: accrued.toDecimalPlaces(8),
    spentUsd: spent.toDecimalPlaces(8),
    availableUsd: available.toDecimalPlaces(8),
  };
}

/**
 * Computes the lifetime budget cap for an asset class given full months elapsed.
 */
export function lifetimeBudgetCap(
  assetClass: AssetClass,
  monthsElapsed: number,
  cfg: BudgetConfig = DEFAULT_BUDGET_CONFIG
): Decimal {
  const safeMonths = Math.max(0, Math.floor(monthsElapsed));
  const { stocksUsd, cryptoUsd } = computeMonthlyAccrual(cfg);
  if (assetClass === "equity") {
    return cfg.initialStocksUsd.plus(stocksUsd.mul(safeMonths)).toDecimalPlaces(2);
  }
  return cryptoUsd.mul(safeMonths).toDecimalPlaces(2);
}

/**
 * Hard check ensuring a spend never exceeds available ledger funds.
 */
export function canSpend(availableUsd: Decimal, amountUsd: Decimal): boolean {
  if (amountUsd.lte(0)) return false;
  return availableUsd.gte(amountUsd);
}
