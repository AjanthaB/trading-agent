import Decimal from "decimal.js";

export interface UnsettledProceeds {
  amountUsd: Decimal;
  tradeDate: string; // YYYY-MM-DD
  settleDate: string; // YYYY-MM-DD (T+1 business day)
}

/**
 * Adds `businessDays` (skipping Sat/Sun) to a YYYY-MM-DD UTC date string.
 */
export function addBusinessDays(dateStr: string, businessDays: number): string {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  let added = 0;
  while (added < businessDays) {
    dt.setUTCDate(dt.getUTCDate() + 1);
    const day = dt.getUTCDay();
    if (day !== 0 && day !== 6) {
      added++;
    }
  }
  return dt.toISOString().slice(0, 10);
}

/**
 * Creates a T+1 settlement record for an equity sale.
 */
export function createSettlement(tradeDate: string, amountUsd: Decimal): UnsettledProceeds {
  return {
    amountUsd,
    tradeDate,
    settleDate: addBusinessDays(tradeDate, 1),
  };
}

/**
 * Computes settled cash available for buys on `asOfDate`.
 * Unsettled proceeds whose settleDate > asOfDate are excluded to prevent GFV violations.
 */
export function computeSettledCash(
  totalCashUsd: Decimal,
  pendingSettlements: UnsettledProceeds[],
  asOfDate: string
): { settledUsd: Decimal; unsettledUsd: Decimal } {
  let unsettled = new Decimal(0);
  for (const s of pendingSettlements) {
    if (s.settleDate > asOfDate) {
      unsettled = unsettled.plus(s.amountUsd);
    }
  }
  const settled = Decimal.max(0, totalCashUsd.minus(unsettled));
  return {
    settledUsd: settled.toDecimalPlaces(8),
    unsettledUsd: unsettled.toDecimalPlaces(8),
  };
}
