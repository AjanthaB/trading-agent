import Decimal from "decimal.js";
import type { Bar } from "@steady/core";
import {
  DisallowedOrderError,
  UnsafeKeyError,
  type Balance,
  type Broker,
  type KeyPermissions,
  type OrderAck,
  type PlaceOrderRequest,
  type Quote,
} from "./broker";

export interface BinanceExchangeLike {
  fetchBalance(): Promise<{
    free?: Record<string, number>;
    used?: Record<string, number>;
    total?: Record<string, number>;
  }>;
  fetchTicker(symbol: string): Promise<{ last?: number; timestamp?: number }>;
  fetchOHLCV(
    symbol: string,
    timeframe: string,
    since?: number,
    limit?: number
  ): Promise<number[][]>;
  createOrder(
    symbol: string,
    type: string,
    side: "buy" | "sell",
    amount: number,
    price?: number,
    params?: Record<string, unknown>
  ): Promise<{ id: string; status?: string; filled?: number; average?: number }>;
  fetchOrder(
    id: string,
    symbol?: string,
    params?: Record<string, unknown>
  ): Promise<{ id: string; status?: string; filled?: number; average?: number }>;
  fetchOpenOrders(symbol?: string): Promise<Array<{ id: string; symbol: string }>>;
  cancelOrder(id: string, symbol?: string): Promise<unknown>;
  loadMarkets(): Promise<Record<string, BinanceMarketMeta>>;
  sapiGetAccountApiRestrictions(): Promise<{
    enableReading?: boolean;
    enableSpotAndMarginTrading?: boolean;
    enableWithdrawals?: boolean;
    enableMargin?: boolean;
    enableFutures?: boolean;
    enableInternalTransfer?: boolean;
  }>;
}

export interface BinanceMarketMeta {
  symbol: string;
  limits?: {
    amount?: { min?: number; max?: number };
    cost?: { min?: number };
  };
  precision?: {
    amount?: number;
  };
}

export interface BinanceBrokerOptions {
  apiKey: string;
  ed25519PrivateKeyPem: string;
  /** Optional injected CCXT-like exchange instance for unit tests */
  exchangeImpl?: BinanceExchangeLike;
}

/**
 * Rounds an order quantity down to the exchange step/precision and checks min notional.
 */
export function roundLotSize(
  quantity: Decimal,
  priceUsd: number,
  meta?: BinanceMarketMeta
): { qty: Decimal; valid: boolean; reason?: string } {
  const stepOrDecimals = meta?.precision?.amount;
  let qty = quantity;

  if (stepOrDecimals !== undefined) {
    if (Number.isInteger(stepOrDecimals) && stepOrDecimals >= 0) {
      qty = quantity.toDecimalPlaces(stepOrDecimals, Decimal.ROUND_DOWN);
    } else if (stepOrDecimals > 0 && stepOrDecimals < 1) {
      // Tick-size mode (e.g. 0.0001)
      const step = new Decimal(stepOrDecimals);
      qty = quantity.div(step).floor().mul(step);
    }
  } else {
    qty = quantity.toDecimalPlaces(6, Decimal.ROUND_DOWN);
  }

  const minAmt = meta?.limits?.amount?.min;
  if (minAmt !== undefined && qty.lt(minAmt)) {
    return {
      qty,
      valid: false,
      reason: `Quantity ${qty.toString()} is below min amount ${minAmt}`,
    };
  }

  const minCost = meta?.limits?.cost?.min ?? 5;
  const notional = qty.mul(priceUsd);
  if (notional.lt(minCost)) {
    return {
      qty,
      valid: false,
      reason: `Order notional $${notional.toFixed(2)} is below min cost $${minCost}`,
    };
  }

  return { qty, valid: true };
}

export class BinanceBroker implements Broker {
  readonly name = "binance" as const;
  readonly assetClass = "crypto" as const;

  private exchange: BinanceExchangeLike | null = null;
  private markets: Record<string, BinanceMarketMeta> | null = null;

  constructor(private readonly opts: BinanceBrokerOptions) {
    if (opts.exchangeImpl) {
      this.exchange = opts.exchangeImpl;
    }
  }

  private async getExchange(): Promise<BinanceExchangeLike> {
    if (this.exchange) return this.exchange;
    const ccxtMod = await import("ccxt");
    const BinanceClass = ccxtMod.default?.binance ?? ccxtMod.binance;
    const ex = new BinanceClass({
      apiKey: this.opts.apiKey,
      secret: this.opts.ed25519PrivateKeyPem,
      enableRateLimit: true,
      options: {
        defaultType: "spot",
      },
    }) as unknown as BinanceExchangeLike;
    this.exchange = ex;
    return ex;
  }

  private toPair(symbol: string): string {
    return symbol.includes("/") ? symbol : `${symbol}/USDT`;
  }

  /**
   * Hard startup security check: refuses keys with withdrawals, margin, or futures enabled.
   */
  async verifyPermissions(): Promise<KeyPermissions> {
    const ex = await this.getExchange();
    const perms = await ex.sapiGetAccountApiRestrictions();

    if (perms.enableWithdrawals) {
      throw new UnsafeKeyError("Disable withdrawals on this Binance API key.");
    }
    if (perms.enableMargin) {
      throw new UnsafeKeyError("Disable margin on this Binance API key.");
    }
    if (perms.enableFutures) {
      throw new UnsafeKeyError("Disable futures on this Binance API key.");
    }

    return {
      canTrade: Boolean(perms.enableSpotAndMarginTrading),
      canWithdraw: Boolean(perms.enableWithdrawals),
      canMargin: Boolean(perms.enableMargin),
      canFutures: Boolean(perms.enableFutures),
    };
  }

  async getBalances(): Promise<Balance[]> {
    const ex = await this.getExchange();
    const bal = await ex.fetchBalance();
    const total = bal.total ?? {};
    const out: Balance[] = [];
    for (const [asset, amount] of Object.entries(total)) {
      if (!amount || amount <= 0) continue;
      out.push({
        asset,
        free: new Decimal(bal.free?.[asset] ?? amount),
        locked: new Decimal(bal.used?.[asset] ?? 0),
        total: new Decimal(amount),
      });
    }
    return out;
  }

  async getQuote(symbol: string): Promise<Quote> {
    const ex = await this.getExchange();
    const pair = this.toPair(symbol);
    const ticker = await ex.fetchTicker(pair);
    if (!ticker.last || ticker.last <= 0) {
      throw new Error(`Invalid ticker price for ${pair}`);
    }
    return {
      symbol,
      priceUsd: ticker.last,
      timestampMs: ticker.timestamp ?? Date.now(),
    };
  }

  async getDailyBars(symbol: string, days = 260): Promise<Bar[]> {
    const ex = await this.getExchange();
    const pair = this.toPair(symbol);
    const rows = await ex.fetchOHLCV(pair, "1d", undefined, Math.min(1000, days));
    return rows.map((r) => ({
      date: new Date(r[0] ?? 0).toISOString().slice(0, 10),
      open: r[1] ?? 0,
      high: r[2] ?? 0,
      low: r[3] ?? 0,
      close: r[4] ?? 0,
      volume: r[5] ?? 0,
    }));
  }

  async placeOrder(req: PlaceOrderRequest): Promise<OrderAck> {
    if (req.orderType && req.orderType !== "market") {
      throw new DisallowedOrderError(`Order type ${req.orderType} is blocked on BinanceBroker (spot only).`);
    }
    if (req.leverage !== undefined && req.leverage !== 1) {
      throw new DisallowedOrderError(`Leverage ${req.leverage}x is hard-blocked on BinanceBroker.`);
    }
    if (req.notionalUsd.lt(5)) {
      throw new DisallowedOrderError(`Order $${req.notionalUsd.toFixed(2)} is below Binance $5 minimum.`);
    }

    const ex = await this.getExchange();
    if (!this.markets) {
      this.markets = await ex.loadMarkets();
    }

    const pair = this.toPair(req.symbol);
    const quote = await this.getQuote(req.symbol);
    const rawQty = req.notionalUsd.div(quote.priceUsd);
    const rounded = roundLotSize(rawQty, quote.priceUsd, this.markets[pair]);

    if (!rounded.valid) {
      throw new DisallowedOrderError(rounded.reason ?? "Invalid lot size");
    }

    const order = await ex.createOrder(
      pair,
      "market",
      req.side,
      rounded.qty.toNumber(),
      undefined,
      { newClientOrderId: req.clientOrderId }
    );

    const status: OrderAck["status"] =
      order.status === "closed"
        ? "filled"
        : order.status === "canceled"
          ? "cancelled"
          : "submitted";

    return {
      brokerOrderId: order.id,
      clientOrderId: req.clientOrderId,
      status,
      filledQty: order.filled !== undefined ? new Decimal(order.filled) : rounded.qty,
      filledAvgPrice:
        order.average !== undefined ? new Decimal(order.average) : new Decimal(quote.priceUsd),
      feeUsd: req.notionalUsd.mul("0.001").toDecimalPlaces(6),
    };
  }

  async getOrder(clientOrderId: string): Promise<OrderAck> {
    const ex = await this.getExchange();
    const order = await ex.fetchOrder(clientOrderId);
    return {
      brokerOrderId: order.id,
      clientOrderId,
      status: order.status === "closed" ? "filled" : "submitted",
      filledQty: order.filled !== undefined ? new Decimal(order.filled) : undefined,
      filledAvgPrice: order.average !== undefined ? new Decimal(order.average) : undefined,
    };
  }

  async cancelAll(): Promise<void> {
    const ex = await this.getExchange();
    const open = await ex.fetchOpenOrders();
    for (const o of open) {
      await ex.cancelOrder(o.id, o.symbol);
    }
  }
}
