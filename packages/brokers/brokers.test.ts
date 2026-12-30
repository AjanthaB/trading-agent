import { describe, expect, test } from "bun:test";
import Decimal from "decimal.js";
import {
  AlpacaBroker,
  BinanceBroker,
  PaperBroker,
  roundLotSize,
  UnsafeKeyError,
  DisallowedOrderError,
  type BinanceExchangeLike,
} from "./src";

function makeMockBinance(perms: {
  enableWithdrawals?: boolean;
  enableMargin?: boolean;
  enableFutures?: boolean;
  enableSpotAndMarginTrading?: boolean;
}): BinanceExchangeLike {
  return {
    fetchBalance: async () => ({
      free: { BTC: 0.01, USDT: 50 },
      used: { BTC: 0, USDT: 0 },
      total: { BTC: 0.01, USDT: 50 },
    }),
    fetchTicker: async () => ({ last: 90000, timestamp: Date.now() }),
    fetchOHLCV: async () => [[Date.now(), 89000, 91000, 88000, 90000, 1000]],
    createOrder: async () => ({ id: "ord_123", status: "closed", filled: 0.00011, average: 90000 }),
    fetchOrder: async (id) => ({ id, status: "closed", filled: 0.00011, average: 90000 }),
    fetchOpenOrders: async () => [],
    cancelOrder: async () => ({}),
    loadMarkets: async () => ({
      "BTC/USDT": {
        symbol: "BTC/USDT",
        limits: { amount: { min: 0.00001 }, cost: { min: 5 } },
        precision: { amount: 5 },
      },
    }),
    sapiGetAccountApiRestrictions: async () => ({
      enableReading: true,
      enableSpotAndMarginTrading: perms.enableSpotAndMarginTrading ?? true,
      enableWithdrawals: perms.enableWithdrawals ?? false,
      enableMargin: perms.enableMargin ?? false,
      enableFutures: perms.enableFutures ?? false,
    }),
  };
}

describe("AlpacaBroker", () => {
  test("rejects non-whitelisted symbols and margin/leverage orders", async () => {
    const broker = new AlpacaBroker({
      apiKey: "k",
      apiSecret: "s",
      mode: "paper",
      fetchImpl: (async () => new Response(JSON.stringify({}), { status: 200 })) as unknown as typeof fetch,
    });

    await expect(
      broker.placeOrder({ symbol: "GME", side: "buy", notionalUsd: new Decimal(10), clientOrderId: "c1" })
    ).rejects.toThrow(DisallowedOrderError);

    await expect(
      broker.placeOrder({
        symbol: "VOO",
        side: "buy",
        notionalUsd: new Decimal(10),
        clientOrderId: "c2",
        orderType: "margin",
      })
    ).rejects.toThrow(DisallowedOrderError);
  });

  test("places notional market order against paper endpoint", async () => {
    let calledUrl = "";
    const broker = new AlpacaBroker({
      apiKey: "k",
      apiSecret: "s",
      mode: "paper",
      fetchImpl: (async (url: string | URL | Request) => {
        calledUrl = String(url);
        return new Response(
          JSON.stringify({ id: "alp_1", client_order_id: "c3", status: "filled", filled_qty: "0.02", filled_avg_price: "500" }),
          { status: 200 }
        );
      }) as unknown as typeof fetch,
    });

    const ack = await broker.placeOrder({
      symbol: "VOO",
      side: "buy",
      notionalUsd: new Decimal(10),
      clientOrderId: "c3",
    });
    expect(calledUrl).toContain("paper-api.alpaca.markets");
    expect(ack.status).toBe("filled");
  });
});

describe("BinanceBroker", () => {
  test("refuses keys with withdrawals, margin, or futures enabled", async () => {
    const withWithdraw = new BinanceBroker({
      apiKey: "k",
      ed25519PrivateKeyPem: "pem",
      exchangeImpl: makeMockBinance({ enableWithdrawals: true }),
    });
    await expect(withWithdraw.verifyPermissions()).rejects.toThrow(UnsafeKeyError);

    const withMargin = new BinanceBroker({
      apiKey: "k",
      ed25519PrivateKeyPem: "pem",
      exchangeImpl: makeMockBinance({ enableMargin: true }),
    });
    await expect(withMargin.verifyPermissions()).rejects.toThrow(UnsafeKeyError);

    const safe = new BinanceBroker({
      apiKey: "k",
      ed25519PrivateKeyPem: "pem",
      exchangeImpl: makeMockBinance({}),
    });
    const perms = await safe.verifyPermissions();
    expect(perms.canTrade).toBe(true);
    expect(perms.canWithdraw).toBe(false);
  });

  test("rounds lot size and enforces min notional", () => {
    const meta = {
      symbol: "BTC/USDT",
      limits: { amount: { min: 0.00001 }, cost: { min: 5 } },
      precision: { amount: 5 },
    };
    const ok = roundLotSize(new Decimal("0.0001199"), 90000, meta);
    expect(ok.valid).toBe(true);
    expect(ok.qty.toString()).toBe("0.00011");

    const tooSmall = roundLotSize(new Decimal("0.00003"), 90000, meta);
    expect(tooSmall.valid).toBe(false);
  });

  test("blocks margin/leverage and orders < $5", async () => {
    const broker = new BinanceBroker({
      apiKey: "k",
      ed25519PrivateKeyPem: "pem",
      exchangeImpl: makeMockBinance({}),
    });
    await expect(
      broker.placeOrder({ symbol: "BTC", side: "buy", notionalUsd: new Decimal(4), clientOrderId: "b1" })
    ).rejects.toThrow(DisallowedOrderError);
    await expect(
      broker.placeOrder({ symbol: "BTC", side: "buy", notionalUsd: new Decimal(10), clientOrderId: "b2", leverage: 3 })
    ).rejects.toThrow(DisallowedOrderError);
  });
});

describe("PaperBroker", () => {
  test("mirrors balances, executes idempotent trades, and charges fees", async () => {
    const paper = new PaperBroker({
      assetClass: "crypto",
      feeRate: 0.001,
      slippageRate: 0,
      prices: { BTC: 90000 },
    });
    paper.mirrorBalances([{ asset: "USDT", free: new Decimal(100), locked: new Decimal(0), total: new Decimal(100) }]);

    const a1 = await paper.placeOrder({
      symbol: "BTC",
      side: "buy",
      notionalUsd: new Decimal(20),
      clientOrderId: "idem_1",
    });
    const a2 = await paper.placeOrder({
      symbol: "BTC",
      side: "buy",
      notionalUsd: new Decimal(20),
      clientOrderId: "idem_1",
    });
    expect(a1.brokerOrderId).toBe(a2.brokerOrderId);
    const balances = await paper.getBalances();
    const usdt = balances.find((b) => b.asset === "USDT");
    expect(usdt?.total.toNumber()).toBeCloseTo(79.98, 4);
  });
});
