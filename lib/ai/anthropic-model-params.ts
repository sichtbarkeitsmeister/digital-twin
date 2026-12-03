import type Anthropic from "@anthropic-ai/sdk";

/**
 * Claude Sonnet 5.5 counts the same German text as about 30 % more tokens than Sonnet 4.6, for
 * which the output budgets are sized (A/B in Texte on 29.10.: 1.31× on the same steps). Without the
 * extra room the Texte Lektorat was cut off at 12,000 tokens.
 */
export const SONNET_5_5_BUDGET_FACTOR = 1.35;

/**
 * Claude Opus 5.5 has the tokenizer of the newer models too (Opus 4.7 onwards: up to 1.35× the
 * tokens of Sonnet 4.6), so its budget grows by the same factor.
 */
export const OPUS_5_5_BUDGET_FACTOR = SONNET_5_5_BUDGET_FACTOR;

/**
 * Room for Claude Opus 5.5's thinking on top of the answer. It always thinks (adaptive, effort
 * `medium` by default) and the thinking counts toward max_tokens; it cannot be switched off.
 */
export const OPUS_5_5_THINKING_TOKENS = 16_000;

/** No extended thinking on Claude Sonnet 5.5. SDK 0.95's types predate `between_tools`. */
const BETWEEN_TOOLS_THINKING = { type: "between_tools" } as unknown as Anthropic.Messages.ThinkingConfigParam;

export function isSonnet55Model(model: string): boolean {
  return /sonnet-5-5/i.test(model);
}

export function isOpus55Model(model: string): boolean {
  return /opus-5-5/i.test(model);
}

/**
 * What a model needs beyond the shared request (`callAnthropicFirstAvailable` `modelParams`).
 * Claude Sonnet 5.5 thinks unless told otherwise and the thinking counts toward max_tokens (the
 * Texte Analyse was cut off after 45 s); `between_tools` is its setting for no extended thinking.
 * It rejects `disabled` and every other model rejects `between_tools`, so the setting goes to
 * Sonnet 5.5 only, and a fallback to another model gets the request as before.
 *
 * Claude Opus 5.5 rejects both `disabled` and `between_tools`: it gets no thinking field (that is
 * adaptive thinking) and an output budget with room for the thinking. Callers cap the result at
 * what the model can write (`contentModelOutputLimit` in Texte).
 */
export function anthropicModelParams(
  model: string,
  maxTokens: number,
): { maxTokens: number; thinking?: Anthropic.Messages.ThinkingConfigParam } {
  if (isSonnet55Model(model)) {
    return { maxTokens: Math.round(maxTokens * SONNET_5_5_BUDGET_FACTOR), thinking: BETWEEN_TOOLS_THINKING };
  }
  if (isOpus55Model(model)) {
    return { maxTokens: Math.round(maxTokens * OPUS_5_5_BUDGET_FACTOR) + OPUS_5_5_THINKING_TOKENS };
  }
  return { maxTokens };
}
