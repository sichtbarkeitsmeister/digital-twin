import type { SupabaseClient } from "@supabase/supabase-js";

export type LlmUsageVia = "direct" | "n8n" | "ghost";

/**
 * Tokens of one model call. `inputTokens` is what the API reports as `input_tokens`: the input
 * that was neither written to nor read from the prompt cache. The cache fields are optional so
 * callers without caching (xAI, test stubs) need not set them.
 */
export type LlmTokenUsage = {
  inputTokens: number;
  outputTokens: number;
  /** Input tokens written to the prompt cache (`cache_creation_input_tokens`). */
  cacheWriteTokens?: number;
  /** The part of `cacheWriteTokens` written with the 1-hour TTL (billed at 2× instead of 1.25×). */
  cacheWrite1hTokens?: number;
  /** Input tokens read from the prompt cache (`cache_read_input_tokens`). */
  cacheReadTokens?: number;
};

export type RecordLlmUsageInput = {
  organisationId: string;
  userId: string | null;
  chatId?: string | null;
  messageId?: string | null;
  agentId?: string | null;
  mode?: string | null;
  via: LlmUsageVia;
  model?: string | null;
  inputTokens: number;
  outputTokens: number;
  /** Input tokens written to the prompt cache (migration 20261203). */
  cacheWriteTokens?: number;
  /** Input tokens read from the prompt cache (migration 20261203). */
  cacheReadTokens?: number;
  /** Websuchen (Anthropic server tool) in dieser Antwort. */
  webSearchRequests?: number;
  /** Web-Abrufe (Anthropic server tool) in dieser Antwort. */
  webFetchRequests?: number;
};

function count(value: number | undefined): number {
  return Math.max(0, Math.floor(value ?? 0));
}

/** `dt_llm_usage_events.cache_*_tokens` unknown: migration 20261203 never ran. */
function isMissingCacheColumnError(error: { code?: string; message?: string }): boolean {
  const missing =
    error.code === "42703" ||
    error.code === "PGRST204" ||
    /column .+ does not exist|could not find the '.+' column/i.test(error.message ?? "");
  return missing && /cache_(write|read)_tokens/i.test(error.message ?? "");
}

export async function recordLlmUsageEvent(
  supabase: SupabaseClient,
  input: RecordLlmUsageInput,
): Promise<void> {
  const inputTokens = count(input.inputTokens);
  const outputTokens = count(input.outputTokens);
  const cacheWriteTokens = count(input.cacheWriteTokens);
  const cacheReadTokens = count(input.cacheReadTokens);
  const webSearchRequests = count(input.webSearchRequests);
  const webFetchRequests = count(input.webFetchRequests);
  if (inputTokens === 0 && outputTokens === 0 && cacheWriteTokens === 0 && cacheReadTokens === 0 && webSearchRequests === 0) return;

  const row = {
    organisation_id: input.organisationId,
    chat_id: input.chatId ?? null,
    message_id: input.messageId ?? null,
    user_id: input.userId,
    agent_id: input.agentId ?? null,
    mode: input.mode ?? null,
    via: input.via,
    model: input.model ?? null,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    web_search_requests: webSearchRequests,
    web_fetch_requests: webFetchRequests,
  };
  // Only calls that used the cache carry the new columns, so every other call records as before.
  const cached = cacheWriteTokens > 0 || cacheReadTokens > 0;
  let { error } = await supabase
    .from("dt_llm_usage_events")
    .insert(cached ? { ...row, cache_write_tokens: cacheWriteTokens, cache_read_tokens: cacheReadTokens } : row);
  if (error && cached && isMissingCacheColumnError(error)) {
    // Migration 20261203 not run yet: the call is recorded without its cache tokens.
    ({ error } = await supabase.from("dt_llm_usage_events").insert(row));
  }

  if (error) {
    console.warn("[dt/usage] failed to record usage event:", error.message);
  }
}

/** The token fields of `recordLlmUsageEvent` for one call's usage. */
export function usageEventTokens(
  usage: LlmTokenUsage,
): Pick<RecordLlmUsageInput, "inputTokens" | "outputTokens" | "cacheWriteTokens" | "cacheReadTokens"> {
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheWriteTokens: usage.cacheWriteTokens ?? 0,
    cacheReadTokens: usage.cacheReadTokens ?? 0,
  };
}

export function sumAnthropicUsage(
  usage:
    | {
        input_tokens?: number | null;
        output_tokens?: number | null;
        cache_creation_input_tokens?: number | null;
        cache_read_input_tokens?: number | null;
        cache_creation?: { ephemeral_1h_input_tokens?: number | null } | null;
      }
    | null
    | undefined,
): Required<LlmTokenUsage> {
  return {
    inputTokens: usage?.input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
    cacheWriteTokens: usage?.cache_creation_input_tokens ?? 0,
    cacheWrite1hTokens: usage?.cache_creation?.ephemeral_1h_input_tokens ?? 0,
    cacheReadTokens: usage?.cache_read_input_tokens ?? 0,
  };
}

export function mergeUsage(a: LlmTokenUsage, b: LlmTokenUsage): Required<LlmTokenUsage> {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheWriteTokens: (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0),
    cacheWrite1hTokens: (a.cacheWrite1hTokens ?? 0) + (b.cacheWrite1hTokens ?? 0),
    cacheReadTokens: (a.cacheReadTokens ?? 0) + (b.cacheReadTokens ?? 0),
  };
}
