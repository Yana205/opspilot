import type { LlmClient } from "../llm/types";
import type { Scenario } from "../sim/types";

/**
 * Per request, non-serialisable run dependencies (model client, abort signal,
 * call budget). Graph state stays plain JSON; nodes look this up by run id.
 */
export interface RunContext {
  runId: string;
  scenario: Scenario;
  llm: LlmClient;
  signal?: AbortSignal;
  llmCalls: number;
  maxLlmCalls: number;
}

const store = globalThis as unknown as { __opspilotRuns?: Map<string, RunContext> };

function contexts(): Map<string, RunContext> {
  if (!store.__opspilotRuns) store.__opspilotRuns = new Map();
  return store.__opspilotRuns;
}

export function registerRun(ctx: RunContext) {
  contexts().set(ctx.runId, ctx);
}

export function releaseRun(runId: string) {
  contexts().delete(runId);
}

export function getRunContext(runId: string): RunContext {
  const ctx = contexts().get(runId);
  if (!ctx) throw new Error(`no active run context for ${runId}`);
  return ctx;
}

export class BudgetExceededError extends Error {
  constructor(limit: number) {
    super(`model call budget exhausted (${limit} calls). The run was stopped by a guardrail.`);
    this.name = "BudgetExceededError";
  }
}
