import Decimal from "decimal.js";
import type { PositionEntry, StrategyId } from "./types";

/**
 * Per-strategy isolated position book.
 * Guarantees Satellite strategies can only sell positions they personally bought.
 */
export class PositionBook {
  private readonly books = new Map<string, Map<string, PositionEntry>>();

  private getStrategyMap(strategyId: StrategyId | string): Map<string, PositionEntry> {
    let m = this.books.get(strategyId);
    if (!m) {
      m = new Map();
      this.books.set(strategyId, m);
    }
    return m;
  }

  get(strategyId: StrategyId | string, symbol: string): PositionEntry {
    const existing = this.getStrategyMap(strategyId).get(symbol);
    if (!existing) {
      return {
        symbol,
        quantity: new Decimal(0),
        costBasisUsd: new Decimal(0),
      };
    }
    return {
      symbol: existing.symbol,
      quantity: new Decimal(existing.quantity),
      costBasisUsd: new Decimal(existing.costBasisUsd),
    };
  }

  getAll(strategyId: StrategyId | string): Record<string, PositionEntry> {
    const out: Record<string, PositionEntry> = {};
    for (const [sym, entry] of this.getStrategyMap(strategyId).entries()) {
      if (entry.quantity.gt(0)) {
        out[sym] = {
          symbol: entry.symbol,
          quantity: new Decimal(entry.quantity),
          costBasisUsd: new Decimal(entry.costBasisUsd),
        };
      }
    }
    return out;
  }

  ownedSymbols(strategyId: StrategyId | string): string[] {
    return Object.keys(this.getAll(strategyId));
  }

  holds(strategyId: StrategyId | string, symbol: string): boolean {
    return this.get(strategyId, symbol).quantity.gt(0);
  }

  recordBuy(
    strategyId: StrategyId | string,
    symbol: string,
    quantity: Decimal,
    totalCostUsd: Decimal
  ): void {
    if (quantity.lte(0)) return;
    const map = this.getStrategyMap(strategyId);
    const curr = this.get(strategyId, symbol);
    map.set(symbol, {
      symbol,
      quantity: curr.quantity.plus(quantity),
      costBasisUsd: curr.costBasisUsd.plus(totalCostUsd),
    });
  }

  recordSell(
    strategyId: StrategyId | string,
    symbol: string,
    quantity: Decimal
  ): { soldQty: Decimal; releasedCostBasisUsd: Decimal } {
    if (quantity.lte(0)) {
      return { soldQty: new Decimal(0), releasedCostBasisUsd: new Decimal(0) };
    }
    const map = this.getStrategyMap(strategyId);
    const curr = this.get(strategyId, symbol);
    if (curr.quantity.lte(0)) {
      throw new Error(`Strategy ${strategyId} does not own ${symbol}`);
    }
    const soldQty = Decimal.min(curr.quantity, quantity);
    const ratio = soldQty.div(curr.quantity);
    const releasedCostBasisUsd = curr.costBasisUsd.mul(ratio);
    const remainingQty = curr.quantity.minus(soldQty);
    const remainingBasis = Decimal.max(0, curr.costBasisUsd.minus(releasedCostBasisUsd));

    if (remainingQty.lte(new Decimal("1e-12"))) {
      map.delete(symbol);
    } else {
      map.set(symbol, {
        symbol,
        quantity: remainingQty,
        costBasisUsd: remainingBasis,
      });
    }
    return { soldQty, releasedCostBasisUsd };
  }
}
