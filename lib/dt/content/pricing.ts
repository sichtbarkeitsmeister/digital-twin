/**
 * Token prices for the cost column. Anthropic and xAI bill in USD per million tokens; the
 * Texte tab shows EUR, converted with `CONTENT_USD_EUR_RATE` (default 0.92). Unknown models
 * are priced like Sonnet so the column never shows 0 for a real call. Update when a
 * provider changes prices.
 *
 * Anthropic prompt caching is priced relative to the input price: a cache write costs 1.25×
 * (5-minute TTL) or 2× (1-hour TTL), a cache read 0.1×, except where the price list says
 * otherwise (`cacheReadFactor`: 0.05× on Sonnet 5.5 and Opus 5.5).
 */

import type { LlmTokenUsage } from "@/lib/dt/record-llm-usage";

type Price = { match: RegExp; inputUsd: number; outputUsd: number; cacheReadFactor?: number };

export const CACHE_WRITE_5M_FACTOR = 1.25;
export const CACHE_WRITE_1H_FACTOR = 2;
export const CACHE_READ_FACTOR = 0.1;

const PRICES_USD_PER_MTOK: Price[] = [
  { match: /opus-5-5/i, inputUsd: 4, outputUsd: 20, cacheReadFactor: 0.05 },
  { match: /opus-4-[5-9]|opus-[5-9]/i, inputUsd: 5, outputUsd: 25 },
  { match: /opus/i, inputUsd: 15, outputUsd: 75 },
  { match: /haiku-4|haiku-[5-9]/i, inputUsd: 1, outputUsd: 5 },
  { match: /3-5-haiku|haiku-3/i, inputUsd: 0.8, outputUsd: 4 },
  // Sonnet 5 and 5.5 cost less per token than Sonnet 4.x but count the same text as more tokens.
  { match: /sonnet-5-5/i, inputUsd: 2, outputUsd: 10, cacheReadFactor: 0.05 },
  { match: /sonnet-5/i, inputUsd: 2, outputUsd: 10 },
  { match: /sonnet/i, inputUsd: 3, outputUsd: 15 },
  // xAI (Watermark Entfernung) per the xAI price list: the fast models, grok-4.7, other Grok models like grok-4.
  { match: /grok-4(-1)?-fast/i, inputUsd: 0.2, outputUsd: 0.5 },
  { match: /grok-4[.-]7/i, inputUsd: 2, outputUsd: 6 },
  { match: /grok/i, inputUsd: 3, outputUsd: 15 },
];

const DEFAULT_PRICE: Price = { match: /.*/, inputUsd: 3, outputUsd: 15 };
const DEFAULT_USD_EUR_RATE = 0.92;

export function usdEurRate(env: Record<string, string | undefined> = process.env): number {
  const raw = Number(env.CONTENT_USD_EUR_RATE);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_USD_EUR_RATE;
}

export function priceForModel(model: string | null | undefined): Price {
  if (!model) return DEFAULT_PRICE;
  return PRICES_USD_PER_MTOK.find((p) => p.match.test(model)) ?? DEFAULT_PRICE;
}

/**
 * The cost of one call's tokens. `inputTokens` is the uncached input (`input_tokens`); cache
 * writes are billed at 1.25× the input price, the part written with the 1-hour TTL
 * (`cacheWrite1hTokens`) at 2×, cache reads at the model's read factor (0.1× by default).
 */
export function estimateCostEur(
  model: string | null | undefined,
  usage: LlmTokenUsage,
  rate = usdEurRate(),
): number {
  const price = priceForModel(model);
  const cacheWrite = Math.max(0, usage.cacheWriteTokens ?? 0);
  const cacheWrite1h = Math.min(cacheWrite, Math.max(0, usage.cacheWrite1hTokens ?? 0));
  const cacheRead = Math.max(0, usage.cacheReadTokens ?? 0);
  const inputEquivalent =
    Math.max(0, usage.inputTokens) +
    (cacheWrite - cacheWrite1h) * CACHE_WRITE_5M_FACTOR +
    cacheWrite1h * CACHE_WRITE_1H_FACTOR +
    cacheRead * (price.cacheReadFactor ?? CACHE_READ_FACTOR);
  const usd =
    (inputEquivalent / 1_000_000) * price.inputUsd +
    (Math.max(0, usage.outputTokens) / 1_000_000) * price.outputUsd;
  return Math.round(usd * rate * 10_000) / 10_000;
}

/** Anthropic web search: 10 $ per 1,000 searches on top of the tokens. Web fetch costs tokens only. */
export const WEB_SEARCH_USD_PER_SEARCH = 10 / 1_000;

/** The search fee of `searches` web searches in EUR, converted like the token prices. */
export function estimateWebSearchCostEur(searches: number, rate = usdEurRate()): number {
  const usd = Math.max(0, Math.floor(searches)) * WEB_SEARCH_USD_PER_SEARCH;
  return Math.round(usd * rate * 10_000) / 10_000;
}

export function roundEur(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}
