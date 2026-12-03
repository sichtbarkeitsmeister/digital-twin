import Anthropic from "@anthropic-ai/sdk";

export type SurveyChatSystem = Anthropic.Messages.MessageCreateParams["system"];

export function extractAnthropicText(resp: Anthropic.Messages.Message): string {
  return resp.content
    .filter((item): item is Anthropic.TextBlock => item.type === "text")
    .map((item) => item.text)
    .join("\n")
    .trim();
}

export function stripCodeFences(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return (fenced?.[1] ?? text).trim();
}

/** Escape raw control characters inside JSON string literals (common LLM slip). */
export function escapeControlCharsInJsonStrings(input: string): string {
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;

    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
        out += ch;
        continue;
      }
      if (ch === "\n") {
        out += "\\n";
        continue;
      }
      if (ch === "\r") {
        out += "\\r";
        continue;
      }
      if (ch === "\t") {
        out += "\\t";
        continue;
      }
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        out += `\\u${code.toString(16).padStart(4, "0")}`;
        continue;
      }
      out += ch;
      continue;
    }

    if (ch === '"') inString = true;
    out += ch;
  }

  return out;
}

export function extractFirstJsonObject(text: string): string | null {
  const input = stripCodeFences(text);
  const start = input.indexOf("{");
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < input.length; i += 1) {
    const ch = input[i];

    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") depth += 1;
    if (ch === "}") depth -= 1;

    if (depth === 0) {
      return input.slice(start, i + 1).trim();
    }
  }

  return null;
}

/** Drop commas that sit immediately before `}` or `]` (common LLM JSON slip). */
export function stripTrailingCommasInJson(input: string): string {
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === ",") {
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j]!)) j += 1;
      if (j < input.length && (input[j] === "}" || input[j] === "]")) {
        continue;
      }
    }

    out += ch;
  }

  return out;
}

/**
 * Close a truncated `{…` payload: finish an open string, drop a dangling comma,
 * then emit the missing `}` / `]` so a cut-off LLM answer can still parse.
 */
export function closeTruncatedJsonObject(text: string): string | null {
  const input = stripCodeFences(text);
  const start = input.indexOf("{");
  if (start < 0) return null;

  let slice = input.slice(start);
  let inString = false;
  let escaped = false;
  const stack: Array<"{" | "["> = [];

  for (let i = 0; i < slice.length; i += 1) {
    const ch = slice[i]!;

    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") stack.push("{");
    else if (ch === "[") stack.push("[");
    else if (ch === "}" || ch === "]") stack.pop();
  }

  if (!inString && stack.length === 0) return null;

  if (inString) {
    if (escaped) slice += "\\";
    slice += '"';
  }

  slice = slice.replace(/,\s*$/, "");
  while (stack.length > 0) {
    const open = stack.pop();
    slice += open === "{" ? "}" : "]";
  }
  return slice;
}

function tryParseOnce(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function* llmJsonCandidates(text: string): Generator<string> {
  const normalized = stripCodeFences(text)
    .replace(/^\uFEFF/, "")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .trim();

  const variants = [
    normalized,
    escapeControlCharsInJsonStrings(normalized),
    stripTrailingCommasInJson(normalized),
    stripTrailingCommasInJson(escapeControlCharsInJsonStrings(normalized)),
  ];
  for (const variant of variants) yield variant;

  const firstObject = extractFirstJsonObject(normalized);
  if (firstObject) {
    yield firstObject;
    yield escapeControlCharsInJsonStrings(firstObject);
    yield stripTrailingCommasInJson(firstObject);
    yield stripTrailingCommasInJson(escapeControlCharsInJsonStrings(firstObject));
  }

  const closed = closeTruncatedJsonObject(escapeControlCharsInJsonStrings(normalized));
  if (closed) {
    yield closed;
    yield stripTrailingCommasInJson(closed);
  }
}

export function tryParseJsonObject(text: string): Record<string, unknown> | null {
  const seen = new Set<string>();
  for (const candidate of llmJsonCandidates(text)) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    const parsed = tryParseOnce(candidate);
    if (parsed) return parsed;
  }
  return null;
}

export function extractToolUseInput(
  resp: Anthropic.Messages.Message,
  name: string,
): unknown | null {
  const block = resp.content.find(
    (item): item is Anthropic.ToolUseBlock => item.type === "tool_use" && item.name === name,
  );
  return block ? block.input : null;
}

export function coerceJsonObject(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === "string") return tryParseJsonObject(value);
  return null;
}

export function isAnthropicModelNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const maybe = error as {
    status?: unknown;
    type?: unknown;
    error?: { type?: unknown; message?: unknown };
  };
  const status = typeof maybe.status === "number" ? maybe.status : null;
  const topType = typeof maybe.type === "string" ? maybe.type : "";
  const innerType = typeof maybe.error?.type === "string" ? maybe.error.type : "";
  const innerMessage = typeof maybe.error?.message === "string" ? maybe.error.message : "";
  return (
    status === 404 &&
    (topType === "not_found_error" ||
      innerType === "not_found_error" ||
      innerMessage.includes("model:"))
  );
}

/**
 * Anthropic requires streaming for long-running requests (high max_tokens can
 * exceed the non-streaming time limit). Multiphase outline/expand uses 8192 —
 * the previous `>` threshold left those on non-streaming and they hung/failed
 * on large Fragebogen pastes. Default to streaming always; opt out explicitly.
 */
const STREAM_REQUIRED_MAX_TOKENS = 4_096;

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String((error as { name?: unknown }).name ?? "") : "";
  const message =
    "message" in error ? String((error as { message?: unknown }).message ?? "") : "";
  return name === "AbortError" || /aborted|abort|timeout/i.test(message);
}

/** The request ran into `timeoutMs` before the model produced a usable reply. */
export class AnthropicTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(
      `KI-Generierung hat das Zeitlimit (${Math.round(timeoutMs / 1000)}s) überschritten. Bitte erneut versuchen — bei sehr großen Fragebögen ggf. erneut klicken.`,
    );
    this.name = "AnthropicTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

function anthropicErrorBlob(error: unknown): string {
  const chunks: string[] = [];
  if (error instanceof Error && error.message) chunks.push(error.message);
  if (error && typeof error === "object") {
    const extra = error as {
      status?: unknown;
      error?: { message?: unknown; type?: unknown };
    };
    if (typeof extra.error?.message === "string") chunks.push(extra.error.message);
    if (typeof extra.error?.type === "string") chunks.push(extra.error.type);
    if (typeof extra.status === "number") chunks.push(String(extra.status));
  }
  return chunks.join(" ");
}

/** Retired beta flags are rejected with 400 and would fail the whole chat turn. */
export function isAnthropicBetaHeaderError(error: unknown): boolean {
  const blob = anthropicErrorBlob(error);
  return /anthropic-beta/i.test(blob) && /unexpected value/i.test(blob);
}

/**
 * Newer models (Opus 5.5, Sonnet 5.5, Fable 5.1) reject a forced tool_choice
 * (`any` / `tool`) with 400; the call has to ask for the tool with `auto` instead.
 */
export function isForcedToolChoiceUnsupportedError(error: unknown): boolean {
  const status = error && typeof error === "object" ? (error as { status?: unknown }).status : null;
  const blob = anthropicErrorBlob(error);
  return status === 400 && /tool_choice/i.test(blob) && /not supported/i.test(blob);
}

type AnthropicStreamDelta = {
  type?: string;
  text?: string;
  partial_json?: string;
  thinking?: string;
  signature?: string;
  /** citations_delta (web search / document citations on a text block). */
  citation?: Anthropic.TextCitation;
  stop_reason?: Anthropic.Message["stop_reason"];
  stop_sequence?: string | null;
  /** Newer models: why a `refusal` stopped (`{ type, category, explanation }`). */
  stop_details?: unknown;
};

type AnthropicStreamEvent = {
  type: string;
  index?: number;
  message?: Anthropic.Message;
  content_block?: Anthropic.ContentBlock;
  delta?: AnthropicStreamDelta;
  usage?: {
    input_tokens?: number | null;
    output_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
    cache_read_input_tokens?: number | null;
    server_tool_use?: Anthropic.ServerToolUsage | null;
  };
};

/** Holds the message while it is still streaming, so a caller can keep it when the stream is cut. */
export type AnthropicStreamProgress = { message: Anthropic.Message | null };

/**
 * Build a Message from the raw SSE stream.
 * The SDK's `messages.stream().finalMessage()` throws when a `message_delta`
 * omits `usage` (`event.usage.output_tokens`), which drops the whole reply.
 */
export async function readAnthropicMessageStream(
  stream: AsyncIterable<{ type: string }>,
  progress?: AnthropicStreamProgress,
): Promise<Anthropic.Message> {
  let message: Anthropic.Message | null = null;
  const toolJson: string[] = [];

  for await (const raw of stream) {
    const event = raw as AnthropicStreamEvent;
    if (event.type === "message_start" && event.message) {
      message = {
        ...event.message,
        content: [],
        usage: event.message.usage ?? {
          input_tokens: 0,
          output_tokens: 0,
        },
      };
      // Same object as `message`: later deltas mutate it in place.
      if (progress) progress.message = message;
      continue;
    }
    if (!message) continue;

    if (event.type === "content_block_start" && event.content_block && event.index != null) {
      message.content[event.index] = { ...event.content_block };
      toolJson[event.index] = "";
      continue;
    }

    if (event.type === "content_block_delta" && event.index != null && event.delta) {
      const block = message.content[event.index];
      const delta = event.delta;
      if (!block) continue;
      if (delta.type === "text_delta" && block.type === "text" && typeof delta.text === "string") {
        message.content[event.index] = { ...block, text: `${block.text}${delta.text}` };
      } else if (delta.type === "citations_delta" && block.type === "text" && delta.citation) {
        message.content[event.index] = {
          ...block,
          citations: [...(block.citations ?? []), delta.citation],
        };
      } else if (
        delta.type === "input_json_delta" &&
        (block.type === "tool_use" || block.type === "server_tool_use") &&
        typeof delta.partial_json === "string"
      ) {
        toolJson[event.index] = `${toolJson[event.index] ?? ""}${delta.partial_json}`;
        let input: unknown = block.input;
        try {
          input = JSON.parse(toolJson[event.index] || "{}");
        } catch {
          /* keep the last complete object while JSON is still partial */
        }
        message.content[event.index] = { ...block, input };
      } else if (
        delta.type === "thinking_delta" &&
        block.type === "thinking" &&
        typeof delta.thinking === "string"
      ) {
        message.content[event.index] = { ...block, thinking: `${block.thinking}${delta.thinking}` };
      } else if (
        delta.type === "signature_delta" &&
        block.type === "thinking" &&
        typeof delta.signature === "string"
      ) {
        message.content[event.index] = { ...block, signature: delta.signature };
      }
      continue;
    }

    if (event.type === "message_delta") {
      if (event.delta) {
        message.stop_reason = event.delta.stop_reason ?? message.stop_reason;
        message.stop_sequence = event.delta.stop_sequence ?? message.stop_sequence;
        // SDK 0.95's Message type predates stop_details; keep it for refusal handling.
        if (event.delta.stop_details != null) {
          (message as { stop_details?: unknown }).stop_details = event.delta.stop_details;
        }
      }
      const usage = event.usage;
      if (usage && message.usage) {
        if (typeof usage.output_tokens === "number") {
          message.usage.output_tokens = usage.output_tokens;
        }
        if (typeof usage.input_tokens === "number") {
          message.usage.input_tokens = usage.input_tokens;
        }
        // Prompt caching: message_start has these already; a message_delta repeats the final count.
        if (typeof usage.cache_creation_input_tokens === "number") {
          message.usage.cache_creation_input_tokens = usage.cache_creation_input_tokens;
        }
        if (typeof usage.cache_read_input_tokens === "number") {
          message.usage.cache_read_input_tokens = usage.cache_read_input_tokens;
        }
        if (usage.server_tool_use) {
          message.usage.server_tool_use = usage.server_tool_use;
        }
      }
    }
  }

  if (!message || message.role !== "assistant") {
    throw new Error("Die KI-Antwort war leer.");
  }

  // Incremental parses keep the last complete object. A cut-off tool call
  // otherwise stays at `{}` from the block start and looks like an empty answer.
  for (let index = 0; index < message.content.length; index += 1) {
    const block = message.content[index];
    const rawJson = toolJson[index]?.trim();
    if (!block || (block.type !== "tool_use" && block.type !== "server_tool_use") || !rawJson) continue;
    const repaired = tryParseJsonObject(rawJson);
    if (!repaired) continue;
    const currentSize = JSON.stringify(block.input ?? {}).length;
    if (JSON.stringify(repaired).length > currentSize) {
      message.content[index] = { ...block, input: repaired };
    }
  }

  return message;
}

export async function callAnthropicFirstAvailable(input: {
  anthropic: Anthropic;
  models: string[];
  maxTokens: number;
  system: SurveyChatSystem;
  messages: Anthropic.MessageParam[];
  /** Force streaming on/off; defaults to true when maxTokens >= 4096. */
  stream?: boolean;
  /** Abort the request after this many ms (prevents hung UI when platform kills the route). */
  timeoutMs?: number;
  /** Optional Anthropic tools (client tools and server tools such as web search). */
  tools?: Anthropic.ToolUnion[];
  /** Optional tool_choice (e.g. force a JSON submit tool). */
  toolChoice?: Anthropic.Messages.ToolChoice;
  /** Extra request headers (PDF document blocks need pdfs-2024-09-25). */
  headers?: Record<string, string | null | undefined>;
  /**
   * Per-model request settings: a fallback model may need others than the first (a thinking
   * setting one model requires and another rejects, an output budget for another tokenizer).
   */
  modelParams?: (model: string) => { maxTokens?: number; thinking?: Anthropic.Messages.ThinkingConfigParam };
  /**
   * Streaming only: when `timeoutMs` cuts the stream after the model started writing,
   * return what arrived so far (`timedOut: true`, `stop_reason: null`) instead of throwing.
   * Blocks the cut may have left incomplete (a tool call mid-JSON) are the caller's to drop.
   */
  partialOnTimeout?: boolean;
}): Promise<{ response: Anthropic.Messages.Message; model: string; timedOut?: boolean } | null> {
  const useStream = input.stream ?? input.maxTokens >= STREAM_REQUIRED_MAX_TOKENS;
  let lastError: unknown = null;
  const toolParams = {
    ...(input.tools && input.tools.length > 0 ? { tools: input.tools } : {}),
    ...(input.toolChoice ? { tool_choice: input.toolChoice } : {}),
  };

  for (const model of input.models) {
    const controller = input.timeoutMs ? new AbortController() : null;
    let streamHandle: { abort: () => void } | null = null;
    const progress: AnthropicStreamProgress = { message: null };
    let timerFired = false;
    const timer =
      controller && input.timeoutMs
        ? setTimeout(() => {
            timerFired = true;
            try {
              streamHandle?.abort();
            } catch {
              /* ignore */
            }
            controller.abort();
          }, input.timeoutMs)
        : null;

    const requestOptions = (headers: Record<string, string | null | undefined> | undefined) => ({
      ...(controller?.signal ? { signal: controller.signal } : {}),
      ...(headers ? { headers } : {}),
    });

    const createMessage = async (
      headers: Record<string, string | null | undefined> | undefined,
    ): Promise<Anthropic.Message> => {
      const params = input.modelParams?.(model);
      const body = {
        model,
        max_tokens: params?.maxTokens ?? input.maxTokens,
        system: input.system,
        messages: input.messages,
        ...(params?.thinking ? { thinking: params.thinking } : {}),
        ...toolParams,
      };
      if (useStream) {
        const stream = await input.anthropic.messages.create(
          { ...body, stream: true },
          requestOptions(headers),
        );
        const abortable = stream as unknown as { abort?: () => void };
        if (typeof abortable.abort === "function") {
          streamHandle = { abort: () => abortable.abort?.() };
        }
        return readAnthropicMessageStream(stream, progress);
      }
      return input.anthropic.messages.create(body, requestOptions(headers));
    };

    try {
      let response: Anthropic.Message;
      try {
        response = await createMessage(input.headers);
      } catch (error) {
        // A retired beta flag rejects the request before the model runs.
        // One retry without that header still answers plain chat turns.
        if (!isAnthropicBetaHeaderError(error)) throw error;
        response = await createMessage({
          ...(input.headers ?? {}),
          "anthropic-beta": null,
        });
      }
      // The SDK ends an aborted stream quietly, so a stream the timer cut returns here
      // as a message without stop_reason. Earlier callers get it as before, now flagged.
      if (timerFired && response.stop_reason == null) {
        if (input.partialOnTimeout && response.content.length === 0) {
          throw new AnthropicTimeoutError(input.timeoutMs ?? 0);
        }
        return { response, model, timedOut: true };
      }
      return { response, model };
    } catch (error) {
      if (error instanceof AnthropicTimeoutError) throw error;
      lastError = error;
      // After the timer fired, whatever broke (aborted fetch, empty stream) is the timeout.
      if (timerFired || isAbortError(error)) {
        const partial = progress.message;
        if (timerFired && input.partialOnTimeout && partial && partial.content.length > 0) {
          return { response: { ...partial, stop_reason: null }, model, timedOut: true };
        }
        throw new AnthropicTimeoutError(input.timeoutMs ?? 0);
      }
      if (isAnthropicModelNotFoundError(error)) continue;
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  console.error("Anthropic model selection failed", { lastError, models: input.models });
  return null;
}

/** Combined beta headers for PDF attachments + prompt caching. */
export function anthropicSurveyBetaHeaders(): Record<string, string> {
  return { "anthropic-beta": "pdfs-2024-09-25,prompt-caching-2024-07-31" };
}

export function isPromptCachingEnabled(): boolean {
  const raw = process.env.ANTHROPIC_SURVEY_PROMPT_CACHE?.trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off") return false;
  return true;
}

export function isMultiPhaseSurveyCreationEnabled(): boolean {
  const raw = process.env.ANTHROPIC_SURVEY_MULTIPHASE?.trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off") return false;
  return true;
}
