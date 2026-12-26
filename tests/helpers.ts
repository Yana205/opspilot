import type { RunEvent } from "@/lib/graph/events";
import { buildGraph } from "@/lib/graph/graph";
import { resumeRun, startRun } from "@/lib/graph/run";
import type { LlmClient } from "@/lib/llm/types";

export type EventOf<T extends RunEvent["type"]> = Extract<RunEvent, { type: T }>;

export const all = <T extends RunEvent["type"]>(events: RunEvent[], type: T) => events.filter((e) => e.type === type) as EventOf<T>[];
export const one = <T extends RunEvent["type"]>(events: RunEvent[], type: T) => all(events, type).at(-1);

export async function collect(stream: AsyncGenerator<RunEvent>): Promise<RunEvent[]> {
  const events: RunEvent[] = [];
  for await (const e of stream) events.push(e);
  return events;
}

/** Runs a scenario until the approval gate (or the end, if it never pauses) on a private graph. */
export async function runUntilPause(scenarioId: string, llm?: LlmClient) {
  const graph = buildGraph();
  const events = await collect(startRun({ scenarioId, provider: "mock" }, { graph, llm }));
  const runId = one(events, "run_started")!.runId;
  return { graph, events, runId, pause: one(events, "interrupt") };
}

export async function decide(ctx: Awaited<ReturnType<typeof runUntilPause>>, decision: "approve" | "reject", llm?: LlmClient) {
  return collect(resumeRun({ runId: ctx.runId, decision, snapshot: ctx.pause?.snapshot, provider: "mock" }, { graph: ctx.graph, llm }));
}
