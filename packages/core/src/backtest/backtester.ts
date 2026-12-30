import Decimal from "decimal.js";
import { PositionBook } from "../positionBook";
import { decideCoreSmartDca } from "../strategies/coreSmartDca";
import { decideTrendFilter200 } from "../strategies/trendFilter200";
import { decideDualMomentum } from "../strategies/dualMomentum";
import { decideRsi2Dip } from "../strategies/rsi2Dip";
import { decideCryptoTrendForCoin } from "../strategies/crypto/cryptoTrend200";
import { computeMetrics, type BacktestMetrics, type EquityPoint } from "./metrics";
import type { Bar, BarsBySymbol, OrderIntent, StrategyId } from "../types";

export interface BacktestOptions {
  strategyId: StrategyId;
  bars: BarsBySymbol;
  initialCapitalUsd?: number;
  feeRate?: number; // 0 for equities, 0.001 for crypto
  slippageRate?: number; // 0.0005
  startDate?: string;
  endDate?: string;
}

export interface BacktestResult {
  strategyId: StrategyId;
  metrics: BacktestMetrics;
  benchmarkBuyAndHold: BacktestMetrics;
  curve: EquityPoint[];
  benchmarkCurve: EquityPoint[];
  trades: Array<{
    date: string;
    symbol: string;
    side: "buy" | "sell";
    notionalUsd: number;
    price: number;
  }>;
}

function getPriceMap(bars: BarsBySymbol, date: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [sym, list] of Object.entries(bars)) {
    const bar = list.find((b) => b.date === date);
    if (bar) out[sym] = bar.close;
  }
  return out;
}

/**
 * Generates deterministic synthetic multi-year daily bar datasets (stocks & crypto)
 * including 2008-style equity bear market and 2018/2022-style crypto drawdowns.
 * Useful for unit tests and offline backtest previews in the dashboard.
 */
export function generateSyntheticDataset(kind: "equity" | "crypto"): BarsBySymbol {
  const start = kind === "equity" ? Date.UTC(2005, 0, 3) : Date.UTC(2018, 0, 1);
  const totalDays = kind === "equity" ? 5000 : 2800; // ~20y trading days / ~7.6y crypto days

  function buildSeries(
    seed: number,
    startPrice: number,
    annualDrift: number,
    dailyVol: number,
    crashWindows: Array<{ startIdx: number; endIdx: number; extraDrift: number }>
  ): Bar[] {
    let s = seed;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296 - 0.5;
    };

    const bars: Bar[] = [];
    let price = startPrice;
    const dt = new Date(start);
    let idx = 0;

    while (idx < totalDays) {
      if (kind === "equity") {
        const day = dt.getUTCDay();
        if (day === 0 || day === 6) {
          dt.setUTCDate(dt.getUTCDate() + 1);
          continue;
        }
      }

      let drift = annualDrift / (kind === "equity" ? 252 : 365);
      for (const cw of crashWindows) {
        if (idx >= cw.startIdx && idx <= cw.endIdx) {
          drift = cw.extraDrift;
        }
      }

      const shock = rand() * 2 * dailyVol;
      const ret = Math.max(-0.15, drift + shock);
      const open = price;
      const close = Math.max(1, price * (1 + ret));
      const high = Math.max(open, close) * 1.006;
      const low = Math.min(open, close) * 0.994;

      bars.push({
        date: dt.toISOString().slice(0, 10),
        open: Number(open.toFixed(2)),
        high: Number(high.toFixed(2)),
        low: Number(low.toFixed(2)),
        close: Number(close.toFixed(2)),
        volume: 1_000_000,
      });

      price = close;
      dt.setUTCDate(dt.getUTCDate() + 1);
      idx++;
    }
    return bars;
  }

  if (kind === "equity") {
    const equityCrashes = [
      { startIdx: 700, endIdx: 1050, extraDrift: -0.0026 }, // 2008-style crash
      { startIdx: 3800, endIdx: 3850, extraDrift: -0.0055 }, // 2020-style shock
      { startIdx: 4280, endIdx: 4520, extraDrift: -0.0012 }, // 2022-style bear
    ];
    return {
      VOO: buildSeries(101, 120, 0.09, 0.011, equityCrashes),
      QQQ: buildSeries(202, 40, 0.12, 0.015, equityCrashes),
      VXUS: buildSeries(303, 45, 0.055, 0.012, [
        { startIdx: 700, endIdx: 1080, extraDrift: -0.0028 },
        { startIdx: 4280, endIdx: 4520, extraDrift: -0.0011 },
      ]),
      SGOV: buildSeries(404, 100, 0.025, 0.0004, []),
    };
  }

  const cryptoCrashes = [
    { startIdx: 20, endIdx: 360, extraDrift: -0.0045 }, // 2018 bear
    { startIdx: 1450, endIdx: 1800, extraDrift: -0.004 }, // 2022 bear
  ];
  return {
    BTC: buildSeries(505, 14000, 0.42, 0.032, cryptoCrashes),
    ETH: buildSeries(606, 900, 0.45, 0.038, cryptoCrashes),
  };
}

/**
 * Daily-bar backtester with strict no-lookahead enforcement:
 * Signals on day `t` are computed strictly from bars with `date <= date[t-1]`,
 * and executed at day `t` close with fee and slippage.
 */
export function runBacktest(opts: BacktestOptions): BacktestResult {
  const initialCapital = new Decimal(opts.initialCapitalUsd ?? 1000);
  const feeRate = new Decimal(
    opts.feeRate ?? (opts.strategyId.startsWith("c") ? 0.001 : 0)
  );
  const slippageRate = new Decimal(opts.slippageRate ?? 0.0005);

  const primarySymbol =
    opts.strategyId === "c_dca" || opts.strategyId === "c1_trend200"
      ? "BTC"
      : "VOO";
  const allDates = (opts.bars[primarySymbol] ?? [])
    .map((b) => b.date)
    .filter((d) => (!opts.startDate || d >= opts.startDate) && (!opts.endDate || d <= opts.endDate));

  // Pre-build buy-and-hold benchmark on primary symbol
  const benchmarkCurve: EquityPoint[] = [];
  const firstPrice = allDates.length > 0 ? getPriceMap(opts.bars, allDates[0]!)[primarySymbol] : undefined;
  const bhQty = firstPrice && firstPrice > 0 ? initialCapital.div(firstPrice) : new Decimal(0);

  const book = new PositionBook();
  let cash = new Decimal(initialCapital);
  let totalInvested = new Decimal(initialCapital);
  let numTrades = 0;
  let daysHeldS3 = 0;
  const curve: EquityPoint[] = [];
  const trades: BacktestResult["trades"] = [];

  for (let i = 1; i < allDates.length; i++) {
    const prevDate = allDates[i - 1]!; // STRICT NO-LOOKAHEAD: signal uses yesterday's close
    const execDate = allDates[i]!;
    const execPrices = getPriceMap(opts.bars, execDate);

    // Core DCA adds no extra lump-sum here; uses available cash weekly
    const positions = book.getAll(opts.strategyId);
    let intents: OrderIntent[] = [];

    if (opts.strategyId === "s1_trend200") {
      intents = decideTrendFilter200({
        bars: opts.bars,
        asOf: prevDate,
        positions,
        cash,
      });
    } else if (opts.strategyId === "s2_dual_momentum") {
      intents = decideDualMomentum({
        bars: opts.bars,
        asOf: prevDate,
        positions,
        cash,
      });
    } else if (opts.strategyId === "s3_rsi2") {
      if (book.holds(opts.strategyId, "VOO")) daysHeldS3++;
      else daysHeldS3 = 0;
      intents = decideRsi2Dip({
        bars: opts.bars,
        asOf: prevDate,
        positions,
        cash,
        daysHeld: daysHeldS3,
      });
    } else if (opts.strategyId === "c1_trend200") {
      const btcPos = book.get(opts.strategyId, "BTC");
      const prevBtcPrice = getPriceMap(opts.bars, prevDate)["BTC"] ?? 0;
      const btcVal = btcPos.quantity.mul(prevBtcPrice);
      intents = decideCryptoTrendForCoin({
        symbol: "BTC",
        coinClass: "core",
        holdingValueUsd: btcVal,
        availableUsdtForCoin: cash,
        bars: opts.bars,
        asOf: prevDate,
      });
    } else if (opts.strategyId === "core_dca") {
      if (i % 5 === 1 && cash.gte(1)) {
        intents = decideCoreSmartDca({
          bars: opts.bars,
          asOf: prevDate,
          positions,
          budgetAvailableUsd: cash,
          cfg: {
            weights: { VOO: 0.6, QQQ: 0.2, VXUS: 0.2 },
            baseWeeklyUsd: Math.max(8.08, initialCapital.div(52).toNumber()),
            minOrderUsd: 1,
            maxOrderUsd: Math.max(40, initialCapital.toNumber()),
            minMultiplier: 0.5,
            maxMultiplier: 1.5,
          },
        });
      }
    }

    // Execute sells first, then buys using updated cash
    const sells = intents.filter((x) => x.side === "sell");
    const buys = intents.filter((x) => x.side === "buy");

    for (const s of sells) {
      const price = execPrices[s.symbol];
      if (!price || !book.holds(opts.strategyId, s.symbol)) continue;
      const execPrice = new Decimal(price).mul(new Decimal(1).minus(slippageRate));
      const pos = book.get(opts.strategyId, s.symbol);
      const qtyToSell = s.sellAll
        ? pos.quantity
        : Decimal.min(pos.quantity, s.notionalUsd.div(execPrice));
      const gross = qtyToSell.mul(execPrice);
      const fee = gross.mul(feeRate);
      book.recordSell(opts.strategyId, s.symbol, qtyToSell);
      cash = cash.plus(gross.minus(fee));
      numTrades++;
      trades.push({
        date: execDate,
        symbol: s.symbol,
        side: "sell",
        notionalUsd: Number(gross.toFixed(2)),
        price: Number(execPrice.toFixed(2)),
      });
    }

    for (const b of buys) {
      const price = execPrices[b.symbol];
      if (!price) continue;
      const spend = Decimal.min(cash, b.notionalUsd.div(new Decimal(1).plus(feeRate)));
      if (spend.lt(1)) continue;
      const execPrice = new Decimal(price).mul(new Decimal(1).plus(slippageRate));
      const fee = spend.mul(feeRate);
      const qty = spend.div(execPrice);
      book.recordBuy(opts.strategyId, b.symbol, qty, spend.plus(fee));
      cash = Decimal.max(0, cash.minus(spend.plus(fee)));
      numTrades++;
      trades.push({
        date: execDate,
        symbol: b.symbol,
        side: "buy",
        notionalUsd: Number(spend.toFixed(2)),
        price: Number(execPrice.toFixed(2)),
      });
    }

    // Mark to market
    let equity = new Decimal(cash);
    for (const [sym, pos] of Object.entries(book.getAll(opts.strategyId))) {
      const p = execPrices[sym] ?? 0;
      equity = equity.plus(pos.quantity.mul(p));
    }

    curve.push({ date: execDate, equity: Number(equity.toFixed(2)) });

    const bhPrice = execPrices[primarySymbol] ?? 0;
    benchmarkCurve.push({
      date: execDate,
      equity: Number(bhQty.mul(bhPrice).toFixed(2)),
    });
  }

  return {
    strategyId: opts.strategyId,
    metrics: computeMetrics({
      curve,
      totalInvestedUsd: totalInvested.toNumber(),
      numTrades,
    }),
    benchmarkBuyAndHold: computeMetrics({
      curve: benchmarkCurve,
      totalInvestedUsd: totalInvested.toNumber(),
      numTrades: 1,
    }),
    curve,
    benchmarkCurve,
    trades,
  };
}
