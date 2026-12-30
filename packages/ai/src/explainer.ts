import { google } from "@ai-sdk/google";
import { generateText } from "ai";
import type { OrderIntent } from "@steady/core";

export function templateTradeExplanation(intent: OrderIntent): string {
  const action = intent.side === "buy" ? "Bought" : "Sold";
  const amount = `$${intent.notionalUsd.toFixed(2)}`;
  const ctx = intent.decisionContext;

  if (intent.strategyId === "core_dca") {
    const mult = ctx.multiplier ?? 1;
    const sma200 = typeof ctx.sma200 === "number" ? `$${ctx.sma200.toFixed(2)}` : "N/A";
    return `${action} ${amount} of ${intent.symbol} as part of your weekly Core Smart DCA. It was the most underweight ETF in your target mix, and the ${mult}x multiplier reflects the current price relative to its 200-day average (${sma200}) and market fear levels.`;
  }

  if (intent.strategyId === "c_dca") {
    const mult = ctx.multiplier ?? 1;
    return `${action} ${amount} of ${intent.symbol} once your crypto ledger reached the $5 Binance minimum. The ${mult}x multiplier accounts for the 200-day trend and Crypto Fear & Greed sentiment.`;
  }

  if (intent.strategyId === "c1_trend200" || intent.strategyId === "s1_trend200") {
    return `${action} ${amount} of ${intent.symbol}. ${intent.reason}`;
  }

  return `${action} ${amount} of ${intent.symbol} via ${intent.strategyId}: ${intent.reason}`;
}

export async function explainTrade(
  intent: OrderIntent,
  options: { apiKey?: string } = {}
): Promise<string> {
  const fallback = templateTradeExplanation(intent);
  const key = options.apiKey ?? process.env.GEMINI_API_KEY;
  if (!key || key.trim().length === 0) return fallback;

  try {
    const { text } = await generateText({
      model: google("gemini-2.5-flash"),
      prompt: `Explain this automated trade to a beginner investor in 2-3 clear, calm sentences. Do not give financial advice or promise profits.\n\nTrade: ${intent.side.toUpperCase()} $${intent.notionalUsd.toFixed(2)} of ${intent.symbol} (${intent.strategyId})\nReason: ${intent.reason}\nContext: ${JSON.stringify(intent.decisionContext)}`,
    });
    return text.trim() || fallback;
  } catch {
    return fallback;
  }
}

export function formatWeeklyReport(params: {
  totalValueUsd: number;
  stocksValueUsd: number;
  cryptoValueUsd: number;
  totalInvestedUsd: number;
  tradesCount: number;
  regime: string;
  mode: "paper" | "live";
}): string {
  const pnl = params.totalValueUsd - params.totalInvestedUsd;
  const pnlPct = params.totalInvestedUsd > 0 ? (pnl / params.totalInvestedUsd) * 100 : 0;
  const sign = pnl >= 0 ? "+" : "";
  return [
    `📊 Steady Weekly Report (${params.mode.toUpperCase()})`,
    `Total: $${params.totalValueUsd.toFixed(2)} (${sign}$${pnl.toFixed(2)} / ${sign}${pnlPct.toFixed(1)}%)`,
    `Stocks: $${params.stocksValueUsd.toFixed(2)} | Crypto: $${params.cryptoValueUsd.toFixed(2)}`,
    `Invested: $${params.totalInvestedUsd.toFixed(2)} | Trades this week: ${params.tradesCount}`,
    `Market regime: ${params.regime}`,
  ].join("\n");
}
