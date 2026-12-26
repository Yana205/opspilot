import { HumanMessage, type BaseMessage } from "@langchain/core/messages";
import type { LangGraphRunnableConfig } from "@langchain/langgraph";
import { isGraphBubbleUp } from "@langchain/langgraph";
import type { z } from "zod";
import { BudgetExceededError, getRunContext, type RunContext } from "../graph/context";
import type { Evidence, NodeName, RunEventBody, Usage } from "../graph/events";
import type { State, StateUpdate } from "../graph/state";
import { ZERO_USAGE } from "../graph/state";
import { estimateCostUsd } from "../llm/pricing";
import type { AgentName, LlmRequest, LlmResponse } from "../llm/types";
import { logSpan, newSpanId } from "../obs/logger";
import { metrics } from "../obs/metrics";

/** Sends an event to the client through LangGraph's custom stream channel. */
export function emit(config: LangGraphRunnableConfig, event: RunEventBody) {
  try {
    config.writer?.(event);
  } catch {
    // No stream attached (plain invoke): events are optional.
  }
}

export type NodeFn = (state: State, config: LangGraphRunnableConfig, tally: Usage, ctx: RunContext, spanId: string) => Promise<StateUpdate>;

/** Wraps a node with start and end events, a span, duration metrics and usage accounting. */
export function node(name: NodeName, fn: NodeFn) {
  return async (state: State, config: LangGraphRunnableConfig): Promise<StateUpdate> => {
    const ctx = getRunContext(state.runId);
    const tally: Usage = { ...ZERO_USAGE };
    const spanId = newSpanId();
    const started = Date.now();
    emit(config, { type: "node_start", node: name, spanId });
    const finish = (status: "ok" | "error") => {
      const durationMs = Date.now() - started;
      emit(config, { type: "node_end", node: name, spanId, durationMs, status });
      metrics().nodeDuration.observe({ node: name }, durationMs / 1000);
      logSpan({
        trace_id: state.runId,
        span_id: spanId,
        name: `node.${name}`,
        kind: "node",
        start_ms: started,
        duration_ms: durationMs,
        status,
        attributes: { "llm.calls": tally.llmCalls, "llm.tokens.input": tally.inputTokens, "llm.tokens.output": tally.outputTokens, "llm.cost_usd": tally.costUsd, "tool.calls": tally.toolCalls },
      });
    };
    try {
      const update = await fn(state, config, tally, ctx, spanId);
      finish("ok");
      return { ...update, usage: tally };
    } catch (err) {
      // An interrupt is control flow, not a failure: the node runs again on resume.
      if (isGraphBubbleUp(err)) throw err;
      finish("error");
      metrics().errors.inc({ stage: name });
      throw err;
    }
  };
}

export interface CallOptions {
  node: NodeName;
  agent: AgentName;
  messages: BaseMessage[];
  tools?: LlmRequest["tools"];
  toolChoice?: string;
  hint?: LlmRequest["hint"];
  /** Forward text tokens to the client as they arrive. */
  stream?: boolean;
  parentSpanId?: string;
}

/** One model call with budget check, events, metrics, cost accounting and a span. */
export async function callModel(ctx: RunContext, config: LangGraphRunnableConfig, tally: Usage, opts: CallOptions): Promise<LlmResponse> {
  if (ctx.llmCalls >= ctx.maxLlmCalls) throw new BudgetExceededError(ctx.maxLlmCalls);
  ctx.llmCalls++;
  const callId = newSpanId();
  const started = Date.now();
  emit(config, { type: "llm_start", node: opts.node, agent: opts.agent, callId });
  let res: LlmResponse;
  try {
    res = await ctx.llm.call({
      agent: opts.agent,
      scenarioId: ctx.scenario.id,
      messages: opts.messages,
      tools: opts.tools,
      toolChoice: opts.toolChoice,
      hint: opts.hint,
      signal: ctx.signal,
      onToken: opts.stream ? (text) => emit(config, { type: "token", node: opts.node, agent: opts.agent, callId, text }) : undefined,
      onRetry: (info) => emit(config, { type: "llm_retry", node: opts.node, agent: opts.agent, ...info }),
    });
  } catch (err) {
    metrics().errors.inc({ stage: "llm" });
    logSpan({ trace_id: ctx.runId, span_id: callId, parent_span_id: opts.parentSpanId, name: `llm.${opts.agent}`, kind: "llm", start_ms: started, duration_ms: Date.now() - started, status: "error", attributes: { "llm.provider": ctx.llm.provider } });
    throw err;
  }
  const costUsd = estimateCostUsd(res.model, res.usage.inputTokens, res.usage.outputTokens);
  tally.llmCalls += 1;
  tally.inputTokens += res.usage.inputTokens;
  tally.outputTokens += res.usage.outputTokens;
  tally.costUsd += costUsd;
  emit(config, {
    type: "llm_end",
    node: opts.node,
    agent: opts.agent,
    callId,
    model: res.model,
    latencyMs: res.latencyMs,
    inputTokens: res.usage.inputTokens,
    outputTokens: res.usage.outputTokens,
    costUsd,
    estimated: res.usage.estimated,
    retries: res.retries,
  });
  const m = metrics();
  m.llmCalls.inc({ provider: ctx.llm.provider, model: res.model, agent: opts.agent });
  m.llmTokens.inc({ provider: ctx.llm.provider, direction: "input" }, res.usage.inputTokens);
  m.llmTokens.inc({ provider: ctx.llm.provider, direction: "output" }, res.usage.outputTokens);
  logSpan({
    trace_id: ctx.runId,
    span_id: callId,
    parent_span_id: opts.parentSpanId,
    name: `llm.${opts.agent}`,
    kind: "llm",
    start_ms: started,
    duration_ms: res.latencyMs,
    status: "ok",
    attributes: {
      "llm.provider": ctx.llm.provider,
      "llm.model": res.model,
      "llm.tokens.input": res.usage.inputTokens,
      "llm.tokens.output": res.usage.outputTokens,
      "llm.cost_usd": costUsd,
      "llm.retries": res.retries,
    },
  });
  return res;
}

function jsonFromText(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

/**
 * Structured output as a forced tool call, validated with zod.
 * One repair attempt: the validation error is sent back to the model.
 */
export async function callStructured<S extends z.ZodType>(
  ctx: RunContext,
  config: LangGraphRunnableConfig,
  tally: Usage,
  opts: Omit<CallOptions, "tools" | "toolChoice" | "stream"> & { name: string; description: string; schema: S },
): Promise<z.infer<S>> {
  let messages = opts.messages;
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await callModel(ctx, config, tally, {
      ...opts,
      messages,
      tools: [{ name: opts.name, description: opts.description, schema: opts.schema }],
      toolChoice: opts.name,
    });
    const call = res.message.tool_calls?.find((c) => c.name === opts.name) ?? res.message.tool_calls?.[0];
    const candidate = call?.args ?? jsonFromText(typeof res.message.content === "string" ? res.message.content : "");
    const parsed = opts.schema.safeParse(candidate);
    if (parsed.success) return parsed.data;
    lastError = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    messages = [
      ...opts.messages,
      new HumanMessage(`Your previous ${opts.name} call was invalid: ${lastError}. Call ${opts.name} again with arguments that match the schema exactly.`),
    ];
  }
  throw new Error(`${opts.agent} did not return valid ${opts.name} output: ${lastError}`);
}

/** Compact text view of the evidence, for prompts. Long results are truncated. */
export function digestEvidence(evidence: Evidence[], maxCharsEach = 1600): string {
  if (!evidence.length) return "(no evidence gathered yet)";
  return evidence
    .map((e) => {
      const raw = JSON.stringify(e.result);
      const body = raw.length > maxCharsEach ? `${raw.slice(0, maxCharsEach)}... [truncated]` : raw;
      return `[${e.id}] ${e.tool} ${JSON.stringify(e.args)} -> ${body}`;
    })
    .join("\n");
}

export { citedIds } from "../citations";
