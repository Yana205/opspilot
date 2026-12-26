import { Annotation } from "@langchain/langgraph";
import type { Report, Triage } from "../agents/schemas";
import type { RemediationAction } from "../sim/types";
import type { Approval, Evidence, Finding, PlanState, ReviewState, RouteDecision, RunbookMatch, Usage, Verification } from "./events";

const last = <T>(initial: T) => Annotation<T>({ reducer: (_prev, next) => next, default: () => initial });
const append = <T>() => Annotation<T[]>({ reducer: (prev, next) => prev.concat(next), default: () => [] });

export const ZERO_USAGE: Usage = { llmCalls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 0 };

/**
 * Graph state. Everything is plain JSON on purpose: no message objects, no
 * class instances. That keeps checkpoints small and lets a paused run be
 * serialised, signed and rebuilt on another server instance.
 */
export const IncidentState = Annotation.Root({
  runId: last(""),
  scenarioId: last(""),
  triageResult: last<Triage | null>(null),
  routes: append<RouteDecision>(),
  /** Investigation rounds started so far. */
  rounds: last(0),
  findings: append<Finding>(),
  evidence: append<Evidence>(),
  runbookMatch: last<RunbookMatch | null>(null),
  plan: last<PlanState | null>(null),
  approvalDecision: last<Approval | null>(null),
  /** Actions that have been executed against the simulator. Only the execute node writes here. */
  appliedActions: append<RemediationAction>(),
  verification: last<Verification | null>(null),
  report: last<Report | null>(null),
  reportMarkdown: last(""),
  reportAttempts: last(0),
  review: last<ReviewState | null>(null),
  usage: Annotation<Usage>({
    reducer: (a, b) => ({
      llmCalls: a.llmCalls + (b.llmCalls ?? 0),
      inputTokens: a.inputTokens + (b.inputTokens ?? 0),
      outputTokens: a.outputTokens + (b.outputTokens ?? 0),
      costUsd: a.costUsd + (b.costUsd ?? 0),
      toolCalls: a.toolCalls + (b.toolCalls ?? 0),
    }),
    default: () => ({ ...ZERO_USAGE }),
  }),
});

export type State = typeof IncidentState.State;
export type StateUpdate = typeof IncidentState.Update;
