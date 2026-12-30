import Decimal from "decimal.js";
import type { AssetClass, Bar } from "@steady/core";
import {
  DisallowedOrderError,
  type Balance,
  type Broker,
  type KeyPermissions,
  type OrderAck,
  type PlaceOrderRequest,
  type Quote,
} from "./broker";

export interface PaperBrokerOptions {
  assetClass: AssetClass;
  cashAsset?: string; // "USD" for stocks, "USDT" for crypto
  initialCash?: Decimal;
  feeRate?: number; // 0 for Alpaca, 0.001 for Binance
  slippageRate?: number; // e.g. 0.0005
  prices?: Record<string, number>;
}

/**
 * Simulated broker used for tests, backtests, and mirroring real Binance balances in paper mode.
 */
export class PaperBroker implements Broker {
  readonly name = "paper" as const;
  readonly assetClass: AssetClass;

  private readonly cashAsset: string;
  private readonly feeRate: Decimal;
  private readonly slippageRate: Decimal;
  private readonly balances = new Map<string, Decimal>();
  private readonly prices = new Map<string, number>();
  private readonly orders = new Map<string, OrderAck>();

  constructor(opts: PaperBrokerOptions) {
    this.assetClass = opts.assetClass;
    this.cashAsset = opts.cashAsset ?? (opts.assetClass === "crypto" ? "USDT" : "USD");
    this.feeRate = new Decimal(opts.feeRate ?? (opts.assetClass === "crypto" ? 0.001 : 0));
    this.slippageRate = new Decimal(opts.slippageRate ?? 0.0005);

    if (opts.initialCash) {
      this.balances.set(this.cashAsset, new Decimal(opts.initialCash));
    }
    for (const [sym, price] of Object.entries(opts.prices ?? {})) {
      this.prices.set(sym, price);
    }
  }

  /** Mirrors real Binance balances (read-only copy) into the simulated paper book. */
  mirrorBalances(realBalances: Balance[]): void {
    this.balances.clear();
    for (const b of realBalances) {
      this.balances.set(b.asset, new Decimal(b.total));
    }
  }

  setPrice(symbol: string, priceUsd: number): void {
    this.prices.set(symbol, priceUsd);
  }

  async getBalances(): Promise<Balance[]> {
    const out: Balance[] = [];
    for (const [asset, qty] of this.balances.entries()) {
      if (qty.gt(0)) {
        out.push({
          asset,
          free: new Decimal(qty),
          locked: new Decimal(0),
          total: new Decimal(qty),
        });
      }
    }
    return out;
  }

  async getQuote(symbol: string): Promise<Quote> {
    const price = this.prices.get(symbol);
    if (!price || price <= 0) {
      throw new Error(`PaperBroker has no price for ${symbol}`);
    }
    return {
      symbol,
      priceUsd: price,
      timestampMs: Date.now(),
    };
  }

  async getDailyBars(_symbol: string, _days: number): Promise<Bar[]> {
    return [];
  }

  async placeOrder(req: PlaceOrderRequest): Promise<OrderAck> {
    if (req.orderType && req.orderType !== "market") {
      throw new DisallowedOrderError(`Disallowed order type: ${req.orderType}`);
    }
    if (req.leverage !== undefined && req.leverage !== 1) {
      throw new DisallowedOrderError(`Leverage ${req.leverage}x is blocked`);
    }

    // Idempotent clientOrderId handling
    const existing = this.orders.get(req.clientOrderId);
    if (existing) return existing;

    const quote = await this.getQuote(req.symbol);
    const slip =
      req.side === "buy"
        ? new Decimal(1).plus(this.slippageRate)
        : new Decimal(1).minus(this.slippageRate);
    const execPrice = new Decimal(quote.priceUsd).mul(slip);
    const feeUsd = req.notionalUsd.mul(this.feeRate).toDecimalPlaces(8);

    const cash = this.balances.get(this.cashAsset) ?? new Decimal(0);
    const assetQty = this.balances.get(req.symbol) ?? new Decimal(0);

    let filledQty: Decimal;
    if (req.side === "buy") {
      const totalRequired = req.notionalUsd.plus(feeUsd);
      if (cash.lt(totalRequired)) {
        throw new Error(
          `Insufficient paper ${this.cashAsset}: need $${totalRequired.toFixed(2)}, have $${cash.toFixed(2)}`
        );
      }
      filledQty = req.notionalUsd.div(execPrice).toDecimalPlaces(8);
      this.balances.set(this.cashAsset, cash.minus(totalRequired));
      this.balances.set(req.symbol, assetQty.plus(filledQty));
    } else {
      const desiredQty = req.notionalUsd.div(execPrice);
      filledQty = Decimal.min(assetQty, desiredQty).toDecimalPlaces(8);
      if (filledQty.lte(0)) {
        throw new Error(`No paper ${req.symbol} balance to sell`);
      }
      const proceeds = filledQty.mul(execPrice).minus(feeUsd);
      this.balances.set(req.symbol, Decimal.max(0, assetQty.minus(filledQty)));
      this.balances.set(this.cashAsset, cash.plus(Decimal.max(0, proceeds)));
    }

    const ack: OrderAck = {
      brokerOrderId: `paper_${req.clientOrderId}`,
      clientOrderId: req.clientOrderId,
      status: "filled",
      filledQty,
      filledAvgPrice: execPrice.toDecimalPlaces(8),
      feeUsd,
    };
    this.orders.set(req.clientOrderId, ack);
    return ack;
  }

  async getOrder(clientOrderId: string): Promise<OrderAck> {
    const found = this.orders.get(clientOrderId);
    if (!found) {
      throw new Error(`Paper order not found: ${clientOrderId}`);
    }
    return found;
  }

  async cancelAll(): Promise<void> {
    // Paper orders fill immediately; no open orders to cancel.
  }

  async verifyPermissions(): Promise<KeyPermissions> {
    return {
      canTrade: true,
      canWithdraw: false,
      canMargin: false,
      canFutures: false,
    };
  }
}
