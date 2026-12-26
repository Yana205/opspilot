import { randomUUID } from "node:crypto";
import { Command } from "@langchain/langgraph";
import { config as appConfig } from "../config";
import { createLlm } from "../llm/provider";
import { scrub } from "../llm/live";
import type { LlmClient } from "../llm/types";
import { logSpan, logger, newSpanId } from "../obs/logger";
import { metrics } from "../obs/metrics";
import { getScenario, publicScenario } from "../sim/scenarios";
import type { Scenario } from "../sim/types";
import { registerRun, releaseRun } from "./context";
import type { Approval, PlanState, RunEvent, RunEventBody, RunOutcome } from "./events";
import { getGraph, type IncidentGraph } from "./graph";
import { decodeSnapshot, encodeSnapshot } from "./snapshot";
import type { State } from "./state";

export interface RunOptions {
  graph?: IncidentGraph;
  llm?: LlmClient;
  signal?: AbortSignal;
}

function outcomeOf(state: State): RunOutcome {
  if (state.approvalDecision?.decision === "reject") return "declined";
  if (state.verification) return state.verification.healthy ? "resolved" : "unresolved";
  const last = state.routes[state.routes.length - 1];
  if (last?.next === "close") return "closed";
  return "unresolved";
}

/**
 * Drives one segment of a run (start until pause or end, or resume until end)
 * and yields the events the UI renders. Graph events arrive through
 * LangGraph's "custom" stream mode; interrupts arrive through "updates".
 */
async function* drive(
  graph: IncidentGraph,
  input: unknown,
  meta: { runId: string; scenario: Scenario; llm: LlmClient; phase: "start" | "resume"; signal?: AbortSignal; first: RunEventBody; priorLlmCalls?: number },
): AsyncGenerator<RunEvent> {
  const cfg = appConfig();
  const started = Date.now();
  let seq = 0;
  const stamp = (body: RunEventBody): RunEvent => ({ ...body, seq: seq++, ts: Date.now() });
  const timeout = AbortSignal.timeout(cfg.runTimeoutMs);
  const signal = meta.signal ? AbortSignal.any([meta.signal, timeout]) : timeout;
  const thread = { configurable: { thread_id: meta.runId } };
  const m = metrics();

  registerRun({ runId: meta.runId, scenario: meta.scenario, llm: meta.llm, signal, llmCalls: meta.priorLlmCalls ?? 0, maxLlmCalls: cfg.maxLlmCalls });
  m.runsInFlight.inc();
  let outcome: RunOutcome | "paused" = "failed";
  try {
    yield stamp(meta.first);
    let interrupted = false;
    const stream = await graph.stream(input as never, { ...thread, streamMode: ["custom", "updates"], recursionLimit: 40, signal });
    for await (const [mode, chunk] of stream as AsyncIterable<[string, unknown]>) {
      if (mode === "custom") yield stamp(chunk as RunEventBody);
      else if (mode === "updates" && chunk && typeof chunk === "object" && "__interrupt__" in chunk) interrupted = true;
    }
    const snapshot = await graph.getState(thread);
    const state = snapshot.values as State;
    if (interrupted || snapshot.next.length > 0) {
      outcome = "paused";
      yield stamp({ type: "interrupt", runId: meta.runId, plan: state.plan as PlanState, snapshot: encodeSnapshot(state) });
    } else {
      outcome = outcomeOf(state);
      yield stamp({ type: "run_completed", runId: meta.runId, outcome, usage: state.usage, elapsedMs: Date.now() - started });
      await (graph.checkpointer as { deleteThread?: (id: string) => Promise<void> } | undefined)?.deleteThread?.(meta.runId);
    }
  } catch (err) {
    const aborted = signal.aborted;
    // Parallel nodes that fail together arrive wrapped in one aggregate error.
    const inner = (err as { errors?: unknown[] })?.errors?.[0] ?? err;
    const message = aborted ? (timeout.aborted ? `Run timed out after ${Math.round(cfg.runTimeoutMs / 1000)}s.` : "Run cancelled.") : scrub(String((inner as Error)?.message ?? inner));
    logger.error("run failed", { run_id: meta.runId, scenario: meta.scenario.id, provider: meta.llm.provider, error: message });
    m.errors.inc({ stage: "run" });
    yield stamp({ type: "error", message, stage: meta.phase });
  } finally {
    releaseRun(meta.runId);
    m.runsInFlight.dec();
    const seconds = (Date.now() - started) / 1000;
    m.runDuration.observe({ provider: meta.llm.provider, phase: meta.phase }, seconds);
    if (outcome !== "paused") m.runsTotal.inc({ provider: meta.llm.provider, outcome });
    logSpan({ trace_id: meta.runId, span_id: newSpanId(), name: `run.${meta.phase}`, kind: "run", start_ms: started, duration_ms: Date.now() - started, status: outcome === "failed" ? "error" : "ok", attributes: { scenario: meta.scenario.id, provider: meta.llm.provider, outcome } });
    logger.info("run segment finished", { run_id: meta.runId, scenario: meta.scenario.id, provider: meta.llm.provider, phase: meta.phase, outcome, duration_s: seconds });
  }
}

export function startRun(args: { scenarioId: string; provider?: string }, opts: RunOptions = {}): AsyncGenerator<RunEvent> {
  const scenario = getScenario(args.scenarioId);
  if (!scenario) throw new Error(`unknown scenario "${args.scenarioId}"`);
  const llm = opts.llm ?? createLlm(args.provider);
  const runId = randomUUID();
  const cfg = appConfig();
  logger.info("run started", { run_id: runId, scenario: scenario.id, provider: llm.provider });
  return drive(opts.graph ?? getGraph(), { runId, scenarioId: scenario.id }, {
    runId,
    scenario,
    llm,
    phase: "start",
    signal: opts.signal,
    first: {
      type: "run_started",
      runId,
      scenario: publicScenario(scenario),
      provider: llm.provider,
      providerLabel: llm.label,
      models: llm.models,
      limits: { maxLlmCalls: cfg.maxLlmCalls, maxInvestigationRounds: cfg.maxInvestigationRounds, maxToolCallsPerRound: cfg.maxToolCallsPerRound, runTimeoutSeconds: Math.round(cfg.runTimeoutMs / 1000) },
    },
  });
}

/**
 * Rebuilds a paused thread from a signed snapshot: write the state as if the
 * planner had just finished, then let the graph run into the approval
 * interrupt again. After this the thread can be resumed normally.
 */
export async function rehydrate(graph: IncidentGraph, state: State): Promise<void> {
  const thread = { configurable: { thread_id: state.runId } };
  await graph.updateState(thread, state, "planner");
  const stream = await graph.stream(null, { ...thread, streamMode: "updates" });
  for await (const chunk of stream) void chunk;
}

export async function* resumeRun(
  args: { runId: string; decision: Approval["decision"]; note?: string; snapshot?: string; provider?: string },
  opts: RunOptions = {},
): AsyncGenerator<RunEvent> {
  const graph = opts.graph ?? getGraph();
  const thread = { configurable: { thread_id: args.runId } };
  let current = await graph.getState(thread);
  let rehydrated = false;
  if (current.next.length === 0) {
    if (!args.snapshot) throw new Error("this run is not waiting for approval on this server, and no snapshot was provided");
    const restored = decodeSnapshot(args.snapshot);
    if (restored.runId !== args.runId) throw new Error("snapshot does not belong to this run");
    const scenarioForRestore = getScenario(restored.scenarioId);
    if (!scenarioForRestore) throw new Error("snapshot refers to an unknown scenario");
    // The approval node needs a context while it replays up to the interrupt.
    registerRun({ runId: args.runId, scenario: scenarioForRestore, llm: opts.llm ?? createLlm(args.provider), llmCalls: 0, maxLlmCalls: 0 });
    try {
      await rehydrate(graph, restored);
    } finally {
      releaseRun(args.runId);
    }
    current = await graph.getState(thread);
    rehydrated = true;
    logger.info("run rehydrated from snapshot", { run_id: args.runId });
  }
  if (!current.next.includes("approval")) throw new Error("this run is not waiting for approval");
  const state = current.values as State;
  const scenario = getScenario(state.scenarioId);
  if (!scenario) throw new Error("unknown scenario");
  const llm = opts.llm ?? createLlm(args.provider);
  const decision: Approval = { decision: args.decision === "approve" ? "approve" : "reject", note: args.note };
  yield* drive(graph, new Command({ resume: decision }), {
    runId: args.runId,
    scenario,
    llm,
    phase: "resume",
    signal: opts.signal,
    priorLlmCalls: state.usage.llmCalls,
    first: { type: "run_resumed", runId: args.runId, decision: decision.decision, rehydrated },
  });
}

/** Convenience for tests, evals and the webhook: run to completion with an automatic decision. */
export async function runToCompletion(
  args: { scenarioId: string; provider?: string; decision?: Approval["decision"] },
  opts: RunOptions & { onEvent?: (e: RunEvent) => void } = {},
): Promise<{ runId: string; events: RunEvent[]; pausedState: State | null }> {
  const graph = opts.graph ?? getGraph();
  const events: RunEvent[] = [];
  let runId = "";
  let snapshot: string | undefined;
  const push = (e: RunEvent) => {
    events.push(e);
    opts.onEvent?.(e);
  };
  for await (const e of startRun(args, { ...opts, graph })) {
    if (e.type === "run_started") runId = e.runId;
    if (e.type === "interrupt") snapshot = e.snapshot;
    push(e);
  }
  if (snapshot) {
    for await (const e of resumeRun({ runId, decision: args.decision ?? "approve", snapshot, provider: args.provider }, { ...opts, graph })) push(e);
  }
  return { runId, events, pausedState: snapshot ? decodeSnapshot(snapshot) : null };
}
