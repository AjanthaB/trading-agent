import { z } from "zod";
import { google } from "@ai-sdk/google";
import { generateObject } from "ai";
import type { BriefInput } from "@steady/core";

export const eventFlagSchema = z.object({
  scope: z.string().min(1),
  type: z.enum(["hack", "delisting", "regulatory", "earnings", "macro", "halt"]),
  severity: z.enum(["low", "high"]),
  note: z.string().max(240),
});

export const marketBriefSchema = z.object({
  regime: z.enum(["risk_on", "neutral", "risk_off"]),
  sentiment: z.record(z.string(), z.number().min(-1).max(1)),
  eventFlags: z.array(eventFlagSchema),
  summary: z.string().max(1500),
});

export type MarketBrief = z.infer<typeof marketBriefSchema>;

export interface ResearchAgentInput {
  date: string;
  headlines: string[];
  vix?: number;
  cryptoFearGreed?: number;
  priceNotes?: string[];
  apiKey?: string;
  /** Injectable generator for deterministic unit testing */
  generatorImpl?: (prompt: string) => Promise<unknown>;
}

export function neutralFallbackBrief(reason: string): MarketBrief {
  return {
    regime: "neutral",
    sentiment: { VOO: 0, QQQ: 0, VXUS: 0, BTC: 0, ETH: 0 },
    eventFlags: [],
    summary: `Neutral fallback brief (${reason}). Deterministic rules continue normally without AI bias.`,
  };
}

/**
 * Generates the daily advisory market brief using Gemini 2.5 Flash.
 * Hard guarantee: on missing API key, network failure, or malformed output,
 * returns a neutral fallback brief and NEVER blocks sell signals.
 */
export async function generateMarketBrief(
  input: ResearchAgentInput
): Promise<MarketBrief & { model: string; fallback: boolean }> {
  const prompt = [
    `Date: ${input.date}`,
    `VIX: ${input.vix ?? "unknown"}`,
    `Crypto Fear & Greed: ${input.cryptoFearGreed ?? "unknown"}`,
    `Price notes: ${(input.priceNotes ?? []).join(" | ") || "none"}`,
    `Recent headlines:\n${input.headlines.slice(0, 20).map((h) => `- ${h}`).join("\n") || "- none"}`,
    "Analyze the market regime (risk_on/neutral/risk_off), assign sentiment in [-1, 1] for VOO, QQQ, VXUS, BTC, ETH, flag only genuine high-severity events (hack, delisting, regulatory halt, extreme macro shock), and write a concise summary for a disciplined long-term investor.",
  ].join("\n\n");

  try {
    if (input.generatorImpl) {
      const raw = await input.generatorImpl(prompt);
      const parsed = marketBriefSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          ...neutralFallbackBrief("invalid model output"),
          model: "fallback",
          fallback: true,
        };
      }
      return { ...parsed.data, model: "injected", fallback: false };
    }

    const key = input.apiKey ?? process.env.GEMINI_API_KEY;
    if (!key || key.trim().length === 0) {
      return {
        ...neutralFallbackBrief("GEMINI_API_KEY not configured"),
        model: "fallback",
        fallback: true,
      };
    }

    const { object } = await generateObject({
      model: google("gemini-2.5-flash"),
      schema: marketBriefSchema,
      prompt,
    });

    const parsed = marketBriefSchema.safeParse(object);
    if (!parsed.success) {
      return {
        ...neutralFallbackBrief("schema validation failed"),
        model: "fallback",
        fallback: true,
      };
    }

    return { ...parsed.data, model: "gemini-2.5-flash", fallback: false };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unknown error";
    return {
      ...neutralFallbackBrief(`error: ${msg}`),
      model: "fallback",
      fallback: true,
    };
  }
}

export function briefToCoreInput(brief: MarketBrief): BriefInput {
  return {
    regime: brief.regime,
    sentiment: brief.sentiment,
    eventFlags: brief.eventFlags,
  };
}
