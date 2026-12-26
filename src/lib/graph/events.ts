import type { Plan, Report, Review, Route, Triage } from "../agents/schemas";
import type { PublicScenario } from "../sim/scenarios";
import type { HealthResult, MetricResult } from "../sim/simulator";
import type { RemediationAction } from "../sim/types";

/** Types shared by the server (graph, API) and the browser (UI). No runtime code. */

export type NodeName =
  | "triage"
  | "supervisor"
  | "metrics_investigator"
  | "logs_investigator"
  | "runbook"
  | "planner"
  | "approval"
  | "execute"
  | "verify"
  | "reporter"
  | "reviewer";

export interface Evidence {
  /** M1.. metrics investigator, L1.. logs investigator, H1 human decision, X1.. executed actions, V1 verification. */
  id: string;
  agent: string;
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
}

export interface Finding {
  agent: "metrics_investigator" | "logs_investigator";
  round: number;
  summary: string;
  evidenceIds: string[];
}

export interface RouteDecision extends Route {
  round: number;
  /** Set when a guardrail in code replaced the model's choice. */
  overridden?: string;
}

export interface RunbookMatch {
  id: string;
  title: string;
  matches: boolean;
  why: string;
  steps: string[];
  cautions: string[];
  candidates: { id: string; title: string; score: number }[];
}

export interface PlanState extends Omit<Plan, "actions"> {
  actions: RemediationAction[];
  /** Proposed actions the allowlist refused, with the reason. */
  blocked: { action: unknown; error: string }[];
}

export interface Approval {
  decision: "approve" | "reject";
  note?: string;
}

export interface Verification extends HealthResult {
  series: MetricResult[];
  checkedAt: string;
}

export interface ReviewState extends Review {
  attempt: number;
  /** Problems found by the deterministic citation check. */
  citationIssues: string[];
}

export interface Usage {
  llmCalls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  toolCalls: number;
}

export type RunOutcome = "resolved" | "unresolved" | "declined" | "closed" | "failed";

type Body =
  | { type: "run_started"; runId: string; scenario: PublicScenario; provider: string; providerLabel: string; models: string[]; limits: Record<string, number> }
  | { type: "run_resumed"; runId: string; decision: string; rehydrated: boolean }
  | { type: "node_start"; node: NodeName; spanId: string }
  | { type: "node_end"; node: NodeName; spanId: string; durationMs: number; status: "ok" | "error" }
  | { type: "llm_start"; node: NodeName; agent: string; callId: string }
  | { type: "llm_end"; node: NodeName; agent: string; callId: string; model: string; latencyMs: number; inputTokens: number; outputTokens: number; costUsd: number; estimated: boolean; retries: number }
  | { type: "llm_retry"; node: NodeName; agent: string; attempt: number; waitMs: number; reason: string; model: string }
  | { type: "token"; node: NodeName; agent: string; callId: string; text: string }
  | { type: "tool_call"; node: NodeName; agent: string; callId: string; tool: string; args: Record<string, unknown> }
  | { type: "tool_result"; node: NodeName; agent: string; callId: string; evidence: Evidence; durationMs: number; duplicate: boolean }
  | { type: "triage"; triage: Triage }
  | { type: "route"; decision: RouteDecision }
  | { type: "finding"; finding: Finding }
  | { type: "runbook"; runbook: RunbookMatch }
  | { type: "plan"; plan: PlanState }
  | { type: "interrupt"; runId: string; plan: PlanState; snapshot: string }
  | { type: "approval"; approval: Approval; evidence: Evidence }
  | { type: "action"; evidence: Evidence; ok: boolean; description: string }
  | { type: "verification"; verification: Verification; evidence: Evidence }
  | { type: "report"; report: Report; markdown: string; attempt: number }
  | { type: "review"; review: ReviewState }
  | { type: "run_completed"; runId: string; outcome: RunOutcome; usage: Usage; elapsedMs: number }
  | { type: "error"; message: string; stage: string };

export type RunEventBody = Body;
export type RunEvent = Body & { seq: number; ts: number };
