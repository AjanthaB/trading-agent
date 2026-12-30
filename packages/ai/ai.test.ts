import { describe, expect, test } from "bun:test";
import Decimal from "decimal.js";
import { generateMarketBrief, templateTradeExplanation, formatWeeklyReport } from "./src";

describe("researchAgent", () => {
  test("parses valid structured brief from generator", async () => {
    const res = await generateMarketBrief({
      date: "2025-05-01",
      headlines: ["Fed holds rates steady"],
      generatorImpl: async () => ({
        regime: "risk_on",
        sentiment: { VOO: 0.4, QQQ: 0.5, VXUS: 0.2, BTC: 0.3, ETH: 0.1 },
        eventFlags: [],
        summary: "Steady macro backdrop.",
      }),
    });
    expect(res.fallback).toBe(false);
    expect(res.regime).toBe("risk_on");
    expect(res.sentiment.VOO).toBe(0.4);
  });

  test("falls back safely to neutral on malformed LLM output", async () => {
    const res = await generateMarketBrief({
      date: "2025-05-01",
      headlines: ["Noise"],
      generatorImpl: async () => ({
        regime: "YOLO_MOON", // invalid enum
        sentiment: { VOO: 99 }, // out of [-1, 1]
      }),
    });
    expect(res.fallback).toBe(true);
    expect(res.regime).toBe("neutral");
    expect(res.eventFlags).toHaveLength(0);
    expect(res.sentiment.VOO).toBe(0);
  });

  test("falls back safely when generator throws", async () => {
    const res = await generateMarketBrief({
      date: "2025-05-01",
      headlines: [],
      generatorImpl: async () => {
        throw new Error("timeout");
      },
    });
    expect(res.fallback).toBe(true);
    expect(res.regime).toBe("neutral");
  });
});

describe("explainer", () => {
  test("formats deterministic trade explanation and weekly report", () => {
    const text = templateTradeExplanation({
      strategyId: "core_dca",
      sleeve: "core",
      assetClass: "equity",
      symbol: "VOO",
      side: "buy",
      notionalUsd: new Decimal(25),
      reason: "test",
      decisionContext: { multiplier: 1.25, sma200: 480 },
    });
    expect(text).toContain("Bought $25.00 of VOO");
    expect(text).toContain("1.25x");

    const weekly = formatWeeklyReport({
      totalValueUsd: 210,
      stocksValueUsd: 160,
      cryptoValueUsd: 50,
      totalInvestedUsd: 200,
      tradesCount: 2,
      regime: "neutral",
      mode: "paper",
    });
    expect(weekly).toContain("+$10.00");
  });
});
