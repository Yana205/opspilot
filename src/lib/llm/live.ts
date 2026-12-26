import { ChatAnthropic } from "@langchain/anthropic";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage, type AIMessageChunk } from "@langchain/core/messages";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { anthropicKey, config, geminiKey } from "../config";
import { logger } from "../obs/logger";
import { metrics } from "../obs/metrics";
import type { LlmClient, LlmRequest, LlmResponse } from "./types";

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    });
  });

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : part && typeof part === "object" && "text" in part && (part as { type?: string }).type !== "thinking" ? String((part as { text: unknown }).text ?? "") : ""))
      .join("");
  }
  return "";
}

export function classifyError(err: unknown): { retryable: boolean; reason: string; retryAfterMs?: number } {
  const e = err as { status?: number; message?: string; name?: string } | undefined;
  const message = String(e?.message ?? err);
  const status = e?.status ?? Number(/\[(\d{3})\b/.exec(message)?.[1]);
  const retryMatch = /retry(?:Delay)?["':\s]+(?:in\s+)?(\d+(?:\.\d+)?)\s*s/i.exec(message);
  const retryAfterMs = retryMatch ? Math.ceil(Number(retryMatch[1]) * 1000) : undefined;
  if (status === 429 || /RESOURCE_EXHAUSTED|rate.?limit|quota|too many requests/i.test(message)) return { retryable: true, reason: "rate_limited", retryAfterMs };
  if ((status && status >= 500) || /overloaded|unavailable|ECONNRESET|ETIMEDOUT|fetch failed|socket hang up/i.test(message)) return { retryable: true, reason: "upstream_error", retryAfterMs };
  if (e?.name === "TimeoutError" || /timed? ?out/i.test(message)) return { retryable: true, reason: "timeout" };
  return { retryable: false, reason: "fatal" };
}

/** Removes anything that looks like a credential before an error is logged or shown. */
export function scrub(message: string): string {
  return message.replace(/(key=|api[_-]?key["':= ]+|Bearer\s+)[A-Za-z0-9._\-]{8,}/gi, "$1[redacted]").slice(0, 400);
}

/** Circuit breaker: a model that timed out, was overloaded or rate limited is tried last for a while. */
const DEMOTE_MS = 5 * 60_000;
const breaker = globalThis as unknown as { __opspilotDemoted?: Map<string, number> };
function demote(model: string, ms = DEMOTE_MS) {
  (breaker.__opspilotDemoted ??= new Map()).set(model, Date.now() + ms);
}
function demotedUntil(model: string): number {
  const until = breaker.__opspilotDemoted?.get(model) ?? 0;
  return until > Date.now() ? until : 0;
}
/** A successful call closes the breaker for that model. */
function restore(model: string) {
  breaker.__opspilotDemoted?.delete(model);
}
/** Healthy models first in their configured order, then demoted ones, soonest to recover first. */
export function orderModels(models: string[]): string[] {
  return models
    .map((name, index) => ({ name, index, until: demotedUntil(name) }))
    .sort((a, b) => a.until - b.until || a.index - b.index)
    .map((m) => m.name);
}
export const breakerForTests = { demote, restore };

/**
 * A live provider behind the same seam as the scripted model.
 *
 * Per call: a timeout, then a fallback chain. Every model in the chain is tried
 * once before anything waits, because on a free tier one model is often rate
 * limited or overloaded while the next one answers in a second. Only when the
 * whole chain has failed does the call back off (honoring the provider's
 * suggested delay) and try again the models that can recover: rate limited or
 * overloaded ones, not ones that timed out or rejected the request.
 */
export class LiveLlm implements LlmClient {
  label: string;
  private cache = new Map<string, BaseChatModel>();

  constructor(
    readonly provider: "gemini" | "anthropic",
    readonly models: string[],
  ) {
    this.label = provider === "gemini" ? "Live: Gemini" : "Live: Claude";
  }

  private model(name: string): BaseChatModel {
    let m = this.cache.get(name);
    if (!m) {
      m =
        this.provider === "gemini"
          ? new ChatGoogleGenerativeAI({ model: name, apiKey: geminiKey(), temperature: 0.2, maxRetries: 0 })
          : new ChatAnthropic({ model: name, apiKey: anthropicKey(), maxTokens: 4096, maxRetries: 0 });
      this.cache.set(name, m);
    }
    return m;
  }

  private async once(name: string, req: LlmRequest): Promise<{ message: AIMessage; raw: AIMessageChunk }> {
    const base = this.model(name);
    const tools = (req.tools ?? []).map((t) => ({ name: t.name, description: t.description, schema: t.schema }));
    const runnable =
      tools.length && base.bindTools
        ? base.bindTools(tools, req.toolChoice ? { tool_choice: req.toolChoice } : undefined)
        : base;
    const timeout = AbortSignal.timeout(config().llmTimeoutMs);
    const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;
    const stream = await runnable.stream(req.messages, { signal });
    let full: AIMessageChunk | undefined;
    for await (const chunk of stream) {
      full = full ? full.concat(chunk) : chunk;
      const piece = textOf(chunk.content);
      if (piece) req.onToken?.(piece);
    }
    if (!full) throw new Error("model returned an empty stream");
    // Keep the provider's own content and metadata (Gemini thought signatures
    // travel there) so the message can be sent back on the next turn unchanged.
    const message = new AIMessage({
      content: full.content,
      tool_calls: (full.tool_calls ?? []).map((c, i) => ({ ...c, id: c.id ?? `call_${Date.now()}_${i}`, type: "tool_call" as const })),
      additional_kwargs: full.additional_kwargs,
      response_metadata: full.response_metadata,
      usage_metadata: full.usage_metadata,
    });
    return { message, raw: full };
  }

  async call(req: LlmRequest): Promise<LlmResponse> {
    const started = Date.now();
    const cfg = config();
    let retries = 0;
    let lastError: unknown;
    // Models that recently failed go to the back of the queue.
    let candidates = orderModels(this.models);
    for (let round = 0; round <= cfg.llmMaxRetries && candidates.length; round++) {
      const retryLater: string[] = [];
      let suggestedWait: number | undefined;
      for (const [index, name] of candidates.entries()) {
        try {
          const { message } = await this.once(name, req);
          restore(name);
          const usage = message.usage_metadata;
          const outText = textOf(message.content);
          return {
            message,
            usage: usage
              ? { inputTokens: usage.input_tokens ?? 0, outputTokens: usage.output_tokens ?? 0, estimated: false }
              : {
                  inputTokens: Math.ceil(req.messages.reduce((s, m) => s + textOf(m.content).length, 0) / 4),
                  outputTokens: Math.ceil((outText.length + JSON.stringify(message.tool_calls ?? []).length) / 4),
                  estimated: true,
                },
            model: name,
            latencyMs: Date.now() - started,
            retries,
          };
        } catch (err) {
          if (req.signal?.aborted) throw err;
          lastError = err;
          const info = classifyError(err);
          logger.warn("llm call failed", { provider: this.provider, model: name, agent: req.agent, round, reason: info.reason, error: scrub(String((err as Error)?.message ?? err)) });
          metrics().llmRetries.inc({ provider: this.provider, reason: info.reason });
          retries++;
          if (info.reason === "rate_limited") {
            // Skip it for as long as the provider asked, so the next calls go straight to a model that answers.
            demote(name, Math.min(DEMOTE_MS, Math.max(20_000, info.retryAfterMs ?? 60_000)));
            retryLater.push(name);
            suggestedWait = Math.min(suggestedWait ?? Infinity, info.retryAfterMs ?? Infinity);
          } else if (info.reason === "upstream_error") {
            demote(name);
            retryLater.push(name);
          } else if (info.reason === "timeout") {
            demote(name);
          }
          const next = candidates[index + 1];
          if (next) req.onRetry?.({ attempt: retries, waitMs: 0, reason: `${info.reason} on ${name}, falling back to ${next}`, model: next });
        }
      }
      candidates = retryLater;
      if (!candidates.length || round === cfg.llmMaxRetries) break;
      const wait = Math.min(30_000, Number.isFinite(suggestedWait) && suggestedWait ? suggestedWait : 1500 * 2 ** round) + Math.floor(Math.random() * 400);
      req.onRetry?.({ attempt: retries, waitMs: wait, reason: "every model in the chain failed, backing off", model: candidates[0] });
      await sleep(wait, req.signal);
    }
    throw new Error(`all models failed for ${this.provider}: ${scrub(String((lastError as Error)?.message ?? lastError))}`);
  }
}
