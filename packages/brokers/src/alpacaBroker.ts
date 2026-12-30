import Decimal from "decimal.js";
import { STOCK_WHITELIST, type Bar } from "@steady/core";
import {
  DisallowedOrderError,
  type Balance,
  type Broker,
  type KeyPermissions,
  type MarketClock,
  type OrderAck,
  type PlaceOrderRequest,
  type Quote,
} from "./broker";

const WHITELIST_SET = new Set<string>(STOCK_WHITELIST);

export interface AlpacaBrokerOptions {
  apiKey: string;
  apiSecret: string;
  mode: "paper" | "live";
  fetchImpl?: typeof fetch;
}

export interface AlpacaNewsItem {
  id: string;
  headline: string;
  summary: string;
  symbols: string[];
  createdAt: string;
  url: string;
}

export class AlpacaBroker implements Broker {
  readonly name = "alpaca" as const;
  readonly assetClass = "equity" as const;

  private readonly tradingBaseUrl: string;
  private readonly dataBaseUrl = "https://data.alpaca.markets";
  private readonly fetchImpl: typeof fetch;
  private readonly headers: Record<string, string>;

  constructor(private readonly opts: AlpacaBrokerOptions) {
    this.tradingBaseUrl =
      opts.mode === "live"
        ? "https://api.alpaca.markets"
        : "https://paper-api.alpaca.markets";
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.headers = {
      "APCA-API-KEY-ID": opts.apiKey,
      "APCA-API-SECRET-KEY": opts.apiSecret,
      "Content-Type": "application/json",
    };
  }

  private async request<T>(baseUrl: string, path: string, init?: RequestInit): Promise<T> {
    const res = await this.fetchImpl(`${baseUrl}${path}`, {
      ...init,
      headers: {
        ...this.headers,
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Alpaca HTTP ${res.status} on ${path}: ${text}`);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  async getAccount(): Promise<{
    cash: Decimal;
    equity: Decimal;
    buyingPower: Decimal;
    status: string;
  }> {
    const data = await this.request<{
      cash: string;
      equity: string;
      buying_power: string;
      status: string;
    }>(this.tradingBaseUrl, "/v2/account");
    return {
      cash: new Decimal(data.cash),
      equity: new Decimal(data.equity),
      buyingPower: new Decimal(data.buying_power),
      status: data.status,
    };
  }

  async getClock(): Promise<MarketClock> {
    const data = await this.request<{
      is_open: boolean;
      next_open: string;
      next_close: string;
    }>(this.tradingBaseUrl, "/v2/clock");
    return {
      isOpen: data.is_open,
      nextOpen: data.next_open,
      nextClose: data.next_close,
    };
  }

  async getBalances(): Promise<Balance[]> {
    const [account, positions] = await Promise.all([
      this.getAccount(),
      this.request<Array<{ symbol: string; qty: string }>>(
        this.tradingBaseUrl,
        "/v2/positions"
      ),
    ]);

    const balances: Balance[] = [
      {
        asset: "USD",
        free: account.cash,
        locked: new Decimal(0),
        total: account.cash,
      },
    ];
    for (const p of positions) {
      const qty = new Decimal(p.qty);
      balances.push({
        asset: p.symbol,
        free: qty,
        locked: new Decimal(0),
        total: qty,
      });
    }
    return balances;
  }

  async getQuote(symbol: string): Promise<Quote> {
    if (!WHITELIST_SET.has(symbol)) {
      throw new DisallowedOrderError(`Symbol ${symbol} is not whitelisted`);
    }
    const snap = await this.request<{
      latestTrade?: { p: number; t: string };
      prevDailyBar?: { c: number };
    }>(this.dataBaseUrl, `/v2/stocks/${encodeURIComponent(symbol)}/snapshot?feed=iex`);

    const price = snap.latestTrade?.p;
    if (!price || price <= 0) {
      throw new Error(`No valid quote returned for ${symbol}`);
    }
    return {
      symbol,
      priceUsd: price,
      prevCloseUsd: snap.prevDailyBar?.c,
      timestampMs: snap.latestTrade?.t ? Date.parse(snap.latestTrade.t) : Date.now(),
    };
  }

  async getDailyBars(symbol: string, days = 260): Promise<Bar[]> {
    const end = new Date();
    const start = new Date(end.getTime() - Math.ceil(days * 1.6) * 86_400_000);
    const params = new URLSearchParams({
      timeframe: "1Day",
      start: start.toISOString(),
      end: end.toISOString(),
      feed: "iex",
      adjustment: "all",
      limit: String(Math.min(1000, days + 20)),
    });
    const res = await this.request<{
      bars?: Array<{ t: string; o: number; h: number; l: number; c: number; v: number }>;
    }>(this.dataBaseUrl, `/v2/stocks/${encodeURIComponent(symbol)}/bars?${params.toString()}`);

    return (res.bars ?? []).map((b) => ({
      date: b.t.slice(0, 10),
      open: b.o,
      high: b.h,
      low: b.l,
      close: b.c,
      volume: b.v,
    }));
  }

  async getNews(symbols: string[], limit = 15): Promise<AlpacaNewsItem[]> {
    const params = new URLSearchParams({
      symbols: symbols.join(","),
      limit: String(limit),
      sort: "desc",
    });
    const res = await this.request<{
      news?: Array<{
        id: number | string;
        headline: string;
        summary: string;
        symbols: string[];
        created_at: string;
        url: string;
      }>;
    }>(this.dataBaseUrl, `/v1beta1/news?${params.toString()}`);

    return (res.news ?? []).map((n) => ({
      id: String(n.id),
      headline: n.headline,
      summary: n.summary,
      symbols: n.symbols,
      createdAt: n.created_at,
      url: n.url,
    }));
  }

  async placeOrder(req: PlaceOrderRequest): Promise<OrderAck> {
    if (!WHITELIST_SET.has(req.symbol)) {
      throw new DisallowedOrderError(`Symbol ${req.symbol} is not in stock whitelist`);
    }
    if (req.orderType && req.orderType !== "market") {
      throw new DisallowedOrderError(`Order type ${req.orderType} is blocked on AlpacaBroker`);
    }
    if (req.leverage !== undefined && req.leverage !== 1) {
      throw new DisallowedOrderError(`Leverage ${req.leverage}x is blocked`);
    }
    if (req.notionalUsd.lt(1)) {
      throw new DisallowedOrderError("Alpaca notional order minimum is $1");
    }

    const res = await this.request<{
      id: string;
      client_order_id: string;
      status: string;
      filled_qty?: string;
      filled_avg_price?: string;
    }>(this.tradingBaseUrl, "/v2/orders", {
      method: "POST",
      body: JSON.stringify({
        symbol: req.symbol,
        side: req.side,
        type: "market",
        time_in_force: "day",
        notional: req.notionalUsd.toDecimalPlaces(2, Decimal.ROUND_DOWN).toFixed(2),
        client_order_id: req.clientOrderId,
      }),
    });

    return {
      brokerOrderId: res.id,
      clientOrderId: res.client_order_id,
      status: mapAlpacaStatus(res.status),
      filledQty: res.filled_qty ? new Decimal(res.filled_qty) : undefined,
      filledAvgPrice: res.filled_avg_price ? new Decimal(res.filled_avg_price) : undefined,
    };
  }

  async getOrder(clientOrderId: string): Promise<OrderAck> {
    const res = await this.request<{
      id: string;
      client_order_id: string;
      status: string;
      filled_qty?: string;
      filled_avg_price?: string;
    }>(
      this.tradingBaseUrl,
      `/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientOrderId)}`
    );
    return {
      brokerOrderId: res.id,
      clientOrderId: res.client_order_id,
      status: mapAlpacaStatus(res.status),
      filledQty: res.filled_qty ? new Decimal(res.filled_qty) : undefined,
      filledAvgPrice: res.filled_avg_price ? new Decimal(res.filled_avg_price) : undefined,
    };
  }

  async cancelAll(): Promise<void> {
    await this.request(this.tradingBaseUrl, "/v2/orders", { method: "DELETE" });
  }

  async verifyPermissions(): Promise<KeyPermissions> {
    const acct = await this.getAccount();
    return {
      canTrade: acct.status === "ACTIVE",
      canWithdraw: "unknown",
    };
  }
}

function mapAlpacaStatus(status: string): OrderAck["status"] {
  if (status === "filled") return "filled";
  if (status === "canceled" || status === "expired") return "cancelled";
  if (status === "rejected") return "rejected";
  return "submitted";
}
