import { describe, expect, test } from "bun:test";
import Decimal from "decimal.js";
import {
  computeInitialTranche,
  computeMonthlyAccrual,
  summarizeLedger,
  lifetimeBudgetCap,
  canSpend,
  PositionBook,
  addBusinessDays,
  computeSettledCash,
  createSettlement,
  computeDcaMultiplier,
  decideCoreSmartDca,
  evaluateDailyPnl,
  evaluateRisk,
  classifyCoin,
  decideCryptoDca,
  evaluateCryptoTrendSignal,
  decideCryptoTrendForCoin,
  evaluateHoldingsManager,
  decideTrendFilter200,
  decideDualMomentum,
  decideRsi2Dip,
  generateSyntheticDataset,
  runBacktest,
  runWalkForward,
  type Bar,
  type OrderIntent,
  type RiskState,
} from "./src";

function makeBars(closes: number[], startDate = "2024-01-01"): Bar[] {
  const dt = new Date(`${startDate}T00:00:00Z`);
  return closes.map((c) => {
    const date = dt.toISOString().slice(0, 10);
    dt.setUTCDate(dt.getUTCDate() + 1);
    return { date, open: c, high: c * 1.01, low: c * 0.99, close: c, volume: 1000 };
  });
}

function baseRiskState(overrides: Partial<RiskState> = {}): RiskState {
  const nowMs = Date.now();
  return {
    nowMs,
    mode: "paper",
    paperDaysElapsed: 5,
    killSwitch: false,
    marketOpen: true,
    budgetAvailableUsd: new Decimal(100),
    settledCashUsd: new Decimal(100),
    satelliteDrawdownPct: 0,
    cryptoDrawdownPct: 0,
    quotes: {
      VOO: { priceUsd: 500, prevCloseUsd: 498, timestampMs: nowMs - 60_000 },
      QQQ: { priceUsd: 450, prevCloseUsd: 448, timestampMs: nowMs - 60_000 },
      VXUS: { priceUsd: 60, prevCloseUsd: 60, timestampMs: nowMs - 60_000 },
      SGOV: { priceUsd: 100, prevCloseUsd: 100, timestampMs: nowMs - 60_000 },
      BTC: {
        priceUsd: 90000,
        timestampMs: nowMs - 30_000,
        referencePricesUsd: [89900, 90000, 90100],
      },
      ETH: {
        priceUsd: 3000,
        timestampMs: nowMs - 30_000,
        referencePricesUsd: [2990, 3000, 3010],
      },
      SOL: {
        priceUsd: 180,
        timestampMs: nowMs - 30_000,
        referencePricesUsd: [179, 180, 181],
      },
      OLDCOIN: {
        priceUsd: 1.0,
        timestampMs: nowMs - 30_000,
        referencePricesUsd: [0.99, 1.0, 1.01],
      },
    },
    strategyOwnedSymbols: ["VOO"],
    heldCryptoCoins: ["BTC", "ETH", "SOL", "OLDCOIN"],
    firstSaleApprovedMap: {},
    requireFirstSaleApproval: true,
    eventFlags: [],
    ...overrides,
  };
}

describe("ledger", () => {
  test("initial $100 spreads evenly over 4 weekly tranches", () => {
    expect(computeInitialTranche(0).toNumber()).toBe(25);
    expect(computeInitialTranche(3).toNumber()).toBe(25);
    expect(computeInitialTranche(4).toNumber()).toBe(0);
  });

  test("monthly accrual splits 85% stocks / 15% crypto", () => {
    const m = computeMonthlyAccrual();
    expect(m.stocksUsd.toNumber()).toBe(42.5);
    expect(m.cryptoUsd.toNumber()).toBe(7.5);
  });

  test("never allows overspending available ledger", () => {
    const summary = summarizeLedger(
      [
        { assetClass: "equity", entryType: "initial", amountUsd: new Decimal(100) },
        { assetClass: "equity", entryType: "spend", amountUsd: new Decimal(-65) },
      ],
      "equity"
    );
    expect(summary.availableUsd.toNumber()).toBe(35);
    expect(canSpend(summary.availableUsd, new Decimal(35))).toBe(true);
    expect(canSpend(summary.availableUsd, new Decimal(35.01))).toBe(false);
    expect(lifetimeBudgetCap("equity", 2).toNumber()).toBe(185);
    expect(lifetimeBudgetCap("crypto", 2).toNumber()).toBe(15);
  });
});

describe("settlement (T+1)", () => {
  test("skips weekends for Friday sales", () => {
    expect(addBusinessDays("2025-01-03", 1)).toBe("2025-01-06"); // Fri -> Mon
  });

  test("excludes unsettled proceeds from available cash", () => {
    const s = createSettlement("2025-01-06", new Decimal(30));
    const day0 = computeSettledCash(new Decimal(50), [s], "2025-01-06");
    expect(day0.settledUsd.toNumber()).toBe(20);
    expect(day0.unsettledUsd.toNumber()).toBe(30);
    const day1 = computeSettledCash(new Decimal(50), [s], "2025-01-07");
    expect(day1.settledUsd.toNumber()).toBe(50);
  });
});

describe("PositionBook", () => {
  test("isolates positions between strategies", () => {
    const book = new PositionBook();
    book.recordBuy("s1_trend200", "VOO", new Decimal(1), new Decimal(500));
    expect(book.holds("s1_trend200", "VOO")).toBe(true);
    expect(book.holds("s2_dual_momentum", "VOO")).toBe(false);
    expect(() => book.recordSell("s2_dual_momentum", "VOO", new Decimal(1))).toThrow();
  });
});

describe("Core Smart DCA", () => {
  test("clamps multiplier strictly within [0.5, 1.5]", () => {
    const high = computeDcaMultiplier({
      price: 90,
      sma200: 100,
      vix: 40,
      aiSentimentScore: 1,
    });
    expect(high.multiplier).toBe(1.5);

    const low = computeDcaMultiplier({
      price: 150,
      sma200: 100,
      vix: 10,
      aiSentimentScore: -1,
    });
    expect(low.multiplier).toBeGreaterThanOrEqual(0.5);
    expect(low.multiplier).toBeLessThanOrEqual(1.5);
  });

  test("buys the most underweight ETF first", () => {
    const bars = {
      VOO: makeBars(Array(210).fill(100)),
      QQQ: makeBars(Array(210).fill(100)),
      VXUS: makeBars(Array(210).fill(100)),
    };
    const asOf = bars.VOO[bars.VOO.length - 1]!.date;
    const intents = decideCoreSmartDca({
      bars,
      asOf,
      positions: {
        VOO: { symbol: "VOO", quantity: new Decimal(1), costBasisUsd: new Decimal(100) },
      },
      budgetAvailableUsd: new Decimal(100),
      initialTrancheUsd: new Decimal(25),
      cfg: {
        weights: { VOO: 0.6, QQQ: 0.2, VXUS: 0.2 },
        baseWeeklyUsd: 8.08,
        minOrderUsd: 1,
        maxOrderUsd: 40,
        minMultiplier: 0.5,
        maxMultiplier: 1.5,
      },
    });
    expect(intents.length).toBe(1);
    expect(intents[0]!.side).toBe("buy");
    expect(["QQQ", "VXUS"]).toContain(intents[0]!.symbol);
  });
});

describe("Risk Engine", () => {
  const validStockBuy: OrderIntent = {
    strategyId: "core_dca",
    sleeve: "core",
    assetClass: "equity",
    symbol: "VOO",
    side: "buy",
    notionalUsd: new Decimal(10),
    orderType: "market",
    leverage: 1,
    reason: "test",
    decisionContext: {},
  };

  test("approves valid stock buy", () => {
    expect(evaluateRisk(validStockBuy, baseRiskState()).approved).toBe(true);
  });

  test("rejects when kill switch is active", () => {
    const res = evaluateRisk(validStockBuy, baseRiskState({ killSwitch: true }));
    expect(res.approved).toBe(false);
    expect(res.rule).toBe("kill_switch");
  });

  test("rejects leverage and margin orders", () => {
    expect(evaluateRisk({ ...validStockBuy, leverage: 2 }, baseRiskState()).rule).toBe("spot_only");
    expect(evaluateRisk({ ...validStockBuy, orderType: "margin" }, baseRiskState()).rule).toBe("spot_only");
  });

  test("rejects Core sell attempts", () => {
    const res = evaluateRisk({ ...validStockBuy, side: "sell" }, baseRiskState());
    expect(res.approved).toBe(false);
    expect(res.rule).toBe("core_buy_only");
  });

  test("blocks live mode before 30 days of paper trading", () => {
    const res = evaluateRisk(validStockBuy, baseRiskState({ mode: "live", paperDaysElapsed: 12 }));
    expect(res.approved).toBe(false);
    expect(res.rule).toBe("live_gate");
  });

  test("blocks stale quote", () => {
    const state = baseRiskState();
    state.quotes.VOO!.timestampMs = state.nowMs - 20 * 60_000;
    expect(evaluateRisk(validStockBuy, state).rule).toBe("stale_data");
  });

  test("blocks buying unheld altcoin", () => {
    const altBuy: OrderIntent = {
      ...validStockBuy,
      strategyId: "c_dca",
      sleeve: "crypto",
      assetClass: "crypto",
      symbol: "DOGE",
      notionalUsd: new Decimal(10),
    };
    const res = evaluateRisk(altBuy, baseRiskState());
    expect(res.approved).toBe(false);
    expect(res.rule).toBe("whitelist");
  });

  test("AI high-severity flag blocks buys but NEVER blocks sells", () => {
    const state = baseRiskState({
      eventFlags: [{ scope: "BTC", type: "hack", severity: "high", note: "incident" }],
    });
    const buyBtc: OrderIntent = {
      strategyId: "c_dca",
      sleeve: "crypto",
      assetClass: "crypto",
      symbol: "BTC",
      side: "buy",
      notionalUsd: new Decimal(10),
      reason: "test",
      decisionContext: {},
    };
    expect(evaluateRisk(buyBtc, state).approved).toBe(false);
    expect(evaluateRisk(buyBtc, state).rule).toBe("ai_event_veto");

    const sellBtc: OrderIntent = {
      ...buyBtc,
      strategyId: "c1_trend200",
      side: "sell",
      isExistingCoinSale: true,
    };
    const sellDecision = evaluateRisk(sellBtc, state);
    expect(sellDecision.approved).toBe(true);
    expect(sellDecision.requiresApproval).toBe(true);
  });

  test("crypto drawdown breaker (-35%) pauses buys but permits sells", () => {
    const state = baseRiskState({ cryptoDrawdownPct: -0.4 });
    const buyBtc: OrderIntent = {
      strategyId: "c_dca",
      sleeve: "crypto",
      assetClass: "crypto",
      symbol: "BTC",
      side: "buy",
      notionalUsd: new Decimal(10),
      reason: "test",
      decisionContext: {},
    };
    expect(evaluateRisk(buyBtc, state).rule).toBe("drawdown_breaker");

    const sellBtc: OrderIntent = {
      ...buyBtc,
      strategyId: "c1_trend200",
      side: "sell",
      isExistingCoinSale: true,
    };
    expect(evaluateRisk(sellBtc, state).approved).toBe(true);
  });

  test("enforces T+1 settled cash on stock buys", () => {
    const res = evaluateRisk(validStockBuy, baseRiskState({ settledCashUsd: new Decimal(5) }));
    expect(res.approved).toBe(false);
    expect(res.rule).toBe("settled_cash");
  });

  test("evaluateDailyPnl triggers on % or USD limits (whichever hits first) and loss takes priority", () => {
    // Disabled / within bounds
    expect(
      evaluateDailyPnl({ baselineValueUsd: 1000, currentValueUsd: 980, targets: {} }).breach
    ).toBe("none");
    expect(
      evaluateDailyPnl({
        baselineValueUsd: 1000,
        currentValueUsd: 985,
        targets: { lossLimitPct: 3, lossLimitUsd: 50, profitTargetPct: 5, profitTargetUsd: 60 },
      }).breach
    ).toBe("none");

    // % loss hits first (-3.5% <= -3%, -$35 > -$50)
    const lossPct = evaluateDailyPnl({
      baselineValueUsd: 1000,
      currentValueUsd: 965,
      targets: { lossLimitPct: 3, lossLimitUsd: 50, lossAction: "pause_only" },
    });
    expect(lossPct.breach).toBe("loss_limit");
    expect(lossPct.action).toBe("pause_only");

    // USD loss hits first (-$25 <= -$20, -2.5% > -5%)
    const lossUsd = evaluateDailyPnl({
      baselineValueUsd: 1000,
      currentValueUsd: 975,
      targets: { lossLimitPct: 5, lossLimitUsd: 20, lossAction: "pause_and_flatten" },
    });
    expect(lossUsd.breach).toBe("loss_limit");
    expect(lossUsd.action).toBe("pause_and_flatten");

    // % profit hits first (+5.5% >= +5%, +$55 < +$80)
    const profitPct = evaluateDailyPnl({
      baselineValueUsd: 1000,
      currentValueUsd: 1055,
      targets: { profitTargetPct: 5, profitTargetUsd: 80 },
    });
    expect(profitPct.breach).toBe("profit_target");
    expect(profitPct.action).toBe("pause_and_flatten");

    // USD profit hits first (+$30 >= +$25, +3% < +5%)
    const profitUsd = evaluateDailyPnl({
      baselineValueUsd: 1000,
      currentValueUsd: 1030,
      targets: { profitTargetPct: 5, profitTargetUsd: 25, profitAction: "pause_only" },
    });
    expect(profitUsd.breach).toBe("profit_target");
    expect(profitUsd.action).toBe("pause_only");
  });

  test("daily P&L guard blocks buys on breach but NEVER blocks sells", () => {
    const lossState = baseRiskState({
      dailyPnlUsd: -30,
      dailyPnlPct: -3.0,
      dailyPnlTargets: { lossLimitPct: 3, profitTargetPct: 5 },
    });
    const buyRes = evaluateRisk(validStockBuy, lossState);
    expect(buyRes.approved).toBe(false);
    expect(buyRes.rule).toBe("daily_loss_limit");

    const sellIntent: OrderIntent = {
      strategyId: "c1_trend200",
      sleeve: "crypto",
      assetClass: "crypto",
      symbol: "BTC",
      side: "sell",
      notionalUsd: new Decimal(10),
      reason: "protective sell",
      decisionContext: {},
    };
    expect(evaluateRisk(sellIntent, lossState).approved).toBe(true);

    const profitState = baseRiskState({
      dailyPnlUsd: 60,
      dailyPnlPct: 6.0,
      dailyPnlTargets: { lossLimitPct: 3, profitTargetPct: 5 },
    });
    const profitBuyRes = evaluateRisk(validStockBuy, profitState);
    expect(profitBuyRes.approved).toBe(false);
    expect(profitBuyRes.rule).toBe("daily_profit_target");
    expect(evaluateRisk(sellIntent, profitState).approved).toBe(true);
  });
});

describe("Crypto classifier, C-DCA, C1, and Holdings Manager", () => {
  test("classifies core, stable, dust, eligible, and wind_down correctly", () => {
    expect(
      classifyCoin({ asset: "BTC", quantity: new Decimal(0.01), priceUsd: new Decimal(90000), valueUsd: new Decimal(900) })
    ).toBe("core");
    expect(
      classifyCoin({ asset: "USDT", quantity: new Decimal(20), priceUsd: new Decimal(1), valueUsd: new Decimal(20) })
    ).toBe("stable");
    expect(
      classifyCoin({ asset: "BNB", quantity: new Decimal(0.005), priceUsd: new Decimal(600), valueUsd: new Decimal(3) })
    ).toBe("dust");
    expect(
      classifyCoin(
        { asset: "SOL", quantity: new Decimal(1), priceUsd: new Decimal(150), valueUsd: new Decimal(150) },
        { asset: "SOL", rank: 5, hasUsdtPair: true, vol24hUsd: 2_000_000_000, priceUsd: 150 }
      )
    ).toBe("eligible");
    expect(
      classifyCoin(
        { asset: "TINY", quantity: new Decimal(100), priceUsd: new Decimal(0.2), valueUsd: new Decimal(20) },
        { asset: "TINY", rank: 180, hasUsdtPair: true, vol24hUsd: 2_000_000, priceUsd: 0.2 }
      )
    ).toBe("wind_down");
  });

  test("C-DCA buys only once >= $5 is available", () => {
    const bars = { BTC: makeBars(Array(210).fill(90000)), ETH: makeBars(Array(210).fill(3000)) };
    const asOf = bars.BTC[bars.BTC.length - 1]!.date;
    const tooSmall = decideCryptoDca({
      bars,
      asOf,
      positions: {},
      budgetAvailableUsd: new Decimal(4.99),
      cfg: { weights: { BTC: 0.6, ETH: 0.4 }, minOrderUsd: 5, maxOrderUsd: 25, minMultiplier: 0.5, maxMultiplier: 1.5 },
    });
    expect(tooSmall).toHaveLength(0);

    const ready = decideCryptoDca({
      bars,
      asOf,
      positions: {},
      budgetAvailableUsd: new Decimal(7.5),
      cfg: { weights: { BTC: 0.6, ETH: 0.4 }, minOrderUsd: 5, maxOrderUsd: 25, minMultiplier: 0.5, maxMultiplier: 1.5 },
    });
    expect(ready).toHaveLength(1);
    expect(ready[0]!.notionalUsd.gte(5)).toBe(true);
  });

  test("C1 sells below 200DMA-3% for 2 days and never re-buys wind_down coins", () => {
    const flatThenDrop = [...Array(200).fill(100), 94, 93];
    const bars = { TINY: makeBars(flatThenDrop), BTC: makeBars([...Array(200).fill(100), 108, 109]) };
    const asOf = bars.TINY[bars.TINY.length - 1]!.date;

    expect(evaluateCryptoTrendSignal(bars, "TINY", asOf).signal).toBe("below");
    expect(evaluateCryptoTrendSignal(bars, "BTC", asOf).signal).toBe("above");

    const rebuyWindDown = decideCryptoTrendForCoin({
      symbol: "BTC",
      coinClass: "wind_down",
      holdingValueUsd: new Decimal(0),
      availableUsdtForCoin: new Decimal(50),
      bars,
      asOf,
    });
    expect(rebuyWindDown).toHaveLength(0);
  });

  test("Holdings manager trims eligible alt >25% and winds down old coins after 90 days", () => {
    const stableBars = makeBars(Array(210).fill(100), "2024-01-01");
    const asOf = stableBars[stableBars.length - 1]!.date;
    const { intents } = evaluateHoldingsManager({
      holdings: [
        {
          asset: "BTC",
          quantity: new Decimal(0.001),
          priceUsd: new Decimal(100),
          valueUsd: new Decimal(40),
        },
        {
          asset: "SOL",
          quantity: new Decimal(1),
          priceUsd: new Decimal(100),
          valueUsd: new Decimal(40), // 40% of $100 total -> >25% cap!
        },
        {
          asset: "OLDCOIN",
          quantity: new Decimal(20),
          priceUsd: new Decimal(1),
          valueUsd: new Decimal(20),
          firstSeenDate: "2024-01-01", // > 90 days held
        },
      ],
      markets: {
        SOL: { asset: "SOL", rank: 5, hasUsdtPair: true, vol24hUsd: 500_000_000, priceUsd: 100 },
        OLDCOIN: { asset: "OLDCOIN", rank: 250, hasUsdtPair: true, vol24hUsd: 1_000_000, priceUsd: 1 },
      },
      bars: { BTC: stableBars, SOL: stableBars, OLDCOIN: stableBars },
      asOf,
    });

    const solTrim = intents.find((i) => i.symbol === "SOL" && i.isConcentrationTrim);
    expect(solTrim).toBeDefined();
    expect(solTrim!.notionalUsd.toNumber()).toBe(15); // 40 - 25 = 15

    const oldExit = intents.find((i) => i.symbol === "OLDCOIN" && i.sellAll);
    expect(oldExit).toBeDefined();
  });
});

describe("Satellite strategies & Backtester", () => {
  test("S1 trend filter rotates to SGOV after 2 days >2% below 200DMA", () => {
    const bars = {
      VOO: makeBars([...Array(200).fill(100), 96, 95]),
      SGOV: makeBars(Array(202).fill(100)),
    };
    const asOf = bars.VOO[bars.VOO.length - 1]!.date;
    const intents = decideTrendFilter200({
      bars,
      asOf,
      positions: { VOO: { symbol: "VOO", quantity: new Decimal(1), costBasisUsd: new Decimal(100) } },
      cash: new Decimal(0),
    });
    expect(intents.some((i) => i.symbol === "VOO" && i.side === "sell")).toBe(true);
  });

  test("S2 dual momentum selects strongest asset on 1st trading day of month", () => {
    const voo = makeBars([...Array(300).fill(100).map((v, i) => v + i * 0.1)]);
    const vxus = makeBars([...Array(300).fill(100)]);
    const sgov = makeBars([...Array(300).fill(100)]);
    const firstOfMonth = voo.find((b, i) => i > 252 && b.date.slice(0, 7) !== voo[i - 1]!.date.slice(0, 7));
    expect(firstOfMonth).toBeDefined();
    const intents = decideDualMomentum({
      bars: { VOO: voo, VXUS: vxus, SGOV: sgov },
      asOf: firstOfMonth!.date,
      positions: {},
      cash: new Decimal(100),
    });
    expect(intents[0]?.symbol).toBe("VOO");
  });

  test("S3 RSI(2) triggers buy on oversold dip in uptrend and stop-loss on -8%", () => {
    const closes = [...Array(200).fill(100), ...Array(10).fill(115), 112, 109, 106, 103]; // > 200DMA, sharp 4-day drop -> RSI(2) < 10
    const bars = { VOO: makeBars(closes) };
    const asOf = bars.VOO[bars.VOO.length - 1]!.date;
    const buyIntents = decideRsi2Dip({
      bars,
      asOf,
      positions: {},
      cash: new Decimal(100),
    });
    expect(buyIntents[0]?.side).toBe("buy");

    const stopIntents = decideRsi2Dip({
      bars,
      asOf,
      positions: { VOO: { symbol: "VOO", quantity: new Decimal(1), costBasisUsd: new Decimal(120) } },
      cash: new Decimal(0),
      daysHeld: 2,
    });
    expect(stopIntents[0]?.side).toBe("sell");
  });

  test("backtester runs S1 on 20y equity dataset and reduces max drawdown vs buy-and-hold", () => {
    const equityBars = generateSyntheticDataset("equity");
    const result = runBacktest({
      strategyId: "s1_trend200",
      bars: equityBars,
      initialCapitalUsd: 1000,
    });
    expect(result.curve.length).toBeGreaterThan(4000);
    expect(result.metrics.maxDrawdownPct).toBeGreaterThan(
      result.benchmarkBuyAndHold.maxDrawdownPct
    );

    const wf = runWalkForward({
      strategyId: "s1_trend200",
      bars: equityBars,
      initialCapitalUsd: 1000,
    });
    expect(wf.inSample.curve.length).toBeGreaterThan(1000);
    expect(wf.outOfSample.curve.length).toBeGreaterThan(1000);
  });

  test("backtester runs C1 on crypto dataset and reduces max drawdown vs buy-and-hold BTC", () => {
    const cryptoBars = generateSyntheticDataset("crypto");
    const result = runBacktest({
      strategyId: "c1_trend200",
      bars: cryptoBars,
      initialCapitalUsd: 1000,
    });
    expect(result.metrics.maxDrawdownPct).toBeGreaterThan(
      result.benchmarkBuyAndHold.maxDrawdownPct
    );
  });
});
