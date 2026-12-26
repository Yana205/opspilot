import type { Report, Triage } from "@/lib/agents/schemas";
import type {
  Approval,
  Evidence,
  Finding,
  NodeName,
  PlanState,
  ReviewState,
  RouteDecision,
  RunEvent,
  RunOutcome,
  RunbookMatch,
  Verification,
} from "@/lib/graph/events";
import type { PublicScenario } from "@/lib/sim/scenarios";

export const NODE_ORDER: NodeName[] = [
  "triage",
  "supervisor",
  "metrics_investigator",
  "logs_investigator",
  "runbook",
  "planner",
  "approval",
  "execute",
  "verify",
  "reporter",
  "reviewer",
];

export const NODE_LABELS: Record<NodeName, string> = {
  triage: "Triage",
  supervisor: "Supervisor",
  metrics_investigator: "Metrics investigator",
  logs_investigator: "Logs investigator",
  runbook: "Runbook",
  planner: "Planner",
  approval: "Human approval",
  execute: "Executor",
  verify: "Verification",
  reporter: "Reporter",
  reviewer: "Reviewer",
};

export type NodeStatus = "idle" | "active" | "waiting" | "done" | "error";

export interface NodeView {
  status: NodeStatus;
  runs: number;
  durationMs: number;
  llmCalls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  toolCalls: number;
}

export interface Span {
  node: NodeName;
  start: number;
  end?: number;
}

export type FeedItem = { key: string; node: NodeName; at: number } & (
  | { kind: "stage" }
  | { kind: "triage"; triage: Triage }
  | { kind: "route"; decision: RouteDecision }
  | { kind: "tool"; tool: string; args: Record<string, unknown>; evidence?: Evidence; duplicate?: boolean }
  | { kind: "text"; text: string; done: boolean }
  | { kind: "runbook"; runbook: RunbookMatch }
  | { kind: "plan"; plan: PlanState }
  | { kind: "waiting" }
  | { kind: "approval"; approval: Approval }
  | { kind: "action"; evidence: Evidence; ok: boolean; description: string }
  | { kind: "verification"; verification: Verification }
  | { kind: "report"; attempt: number; title: string }
  | { kind: "review"; review: ReviewState }
  | { kind: "retry"; message: string }
  | { kind: "error"; message: string }
);

export type RunStatus = "idle" | "running" | "awaiting_approval" | "completed" | "error";

export interface RunView {
  status: RunStatus;
  runId?: string;
  scenario?: PublicScenario;
  provider?: string;
  providerLabel?: string;
  models: string[];
  limits: Record<string, number>;
  nodes: Record<NodeName, NodeView>;
  spans: Span[];
  feed: FeedItem[];
  evidence: Evidence[];
  triage?: Triage;
  routes: RouteDecision[];
  findings: Finding[];
  runbook?: RunbookMatch;
  plan?: PlanState;
  approval?: Approval;
  verification?: Verification;
  report?: { report: Report; markdown: string; attempt: number };
  reviews: ReviewState[];
  snapshot?: string;
  outcome?: RunOutcome;
  error?: string;
  usage: { llmCalls: number; inputTokens: number; outputTokens: number; costUsd: number; toolCalls: number; estimated: boolean };
  lastModel?: string;
  /** Time spent with agents working, excluding the wait for a human. */
  activeMs: number;
  segmentStart?: number;
}

const emptyNode = (): NodeView => ({ status: "idle", runs: 0, durationMs: 0, llmCalls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 0 });

export function initialRun(): RunView {
  return {
    status: "idle",
    models: [],
    limits: {},
    nodes: Object.fromEntries(NODE_ORDER.map((n) => [n, emptyNode()])) as Record<NodeName, NodeView>,
    spans: [],
    feed: [],
    evidence: [],
    routes: [],
    findings: [],
    reviews: [],
    usage: { llmCalls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 0, estimated: false },
    activeMs: 0,
  };
}

export type RunAction = { type: "reset" } | { type: "event"; event: RunEvent } | { type: "resuming" } | { type: "client_error"; message: string };

function patchNode(state: RunView, node: NodeName, patch: (n: NodeView) => NodeView): RunView["nodes"] {
  return { ...state.nodes, [node]: patch(state.nodes[node]) };
}

function closeSegment(state: RunView, at: number): number {
  return state.segmentStart ? state.activeMs + (at - state.segmentStart) : state.activeMs;
}

/** Folds the server's event stream into what the UI renders. */
export function runReducer(state: RunView, action: RunAction): RunView {
  if (action.type === "reset") return initialRun();
  if (action.type === "resuming") return { ...state, status: "running", segmentStart: Date.now(), error: undefined };
  if (action.type === "client_error") {
    return { ...state, status: "error", error: action.message, activeMs: closeSegment(state, Date.now()), segmentStart: undefined };
  }
  const e = action.event;
  const key = `${e.type}-${e.ts}-${e.seq}`;
  const push = (item: FeedItem): FeedItem[] => [...state.feed, item];

  switch (e.type) {
    case "run_started":
      return { ...initialRun(), status: "running", runId: e.runId, scenario: e.scenario, provider: e.provider, providerLabel: e.providerLabel, models: e.models, limits: e.limits, segmentStart: e.ts };
    case "run_resumed":
      return { ...state, status: "running", segmentStart: state.segmentStart ?? e.ts };
    case "node_start": {
      const reentry = e.node === "approval" && state.nodes.approval.status === "waiting";
      return {
        ...state,
        nodes: patchNode(state, e.node, (n) => ({ ...n, status: "active", runs: reentry ? n.runs : n.runs + 1 })),
        spans: reentry ? state.spans : [...state.spans, { node: e.node, start: e.ts }],
        feed: reentry || e.node === "approval" ? state.feed : push({ key, node: e.node, at: e.ts, kind: "stage" }),
      };
    }
    case "node_end": {
      const spans = [...state.spans];
      const i = spans.findLastIndex((s) => s.node === e.node && s.end === undefined);
      if (i >= 0) spans[i] = { ...spans[i], end: e.ts };
      return {
        ...state,
        spans,
        nodes: patchNode(state, e.node, (n) => ({ ...n, status: e.status === "ok" ? "done" : "error", durationMs: n.durationMs + e.durationMs })),
      };
    }
    case "llm_start":
      return state;
    case "llm_end":
      return {
        ...state,
        lastModel: e.model,
        nodes: patchNode(state, e.node, (n) => ({ ...n, llmCalls: n.llmCalls + 1, inputTokens: n.inputTokens + e.inputTokens, outputTokens: n.outputTokens + e.outputTokens, costUsd: n.costUsd + e.costUsd })),
        usage: {
          ...state.usage,
          llmCalls: state.usage.llmCalls + 1,
          inputTokens: state.usage.inputTokens + e.inputTokens,
          outputTokens: state.usage.outputTokens + e.outputTokens,
          costUsd: state.usage.costUsd + e.costUsd,
          estimated: state.usage.estimated || e.estimated,
        },
      };
    case "llm_retry":
      return {
        ...state,
        feed: push({
          key,
          node: e.node,
          at: e.ts,
          kind: "retry",
          message: e.waitMs > 0 ? `${e.model}: ${e.reason.replace(/_/g, " ")}, retrying in ${(e.waitMs / 1000).toFixed(1)}s (attempt ${e.attempt})` : `Model unavailable, ${e.reason}`,
        }),
      };
    case "token": {
      const id = `text-${e.callId}`;
      const i = state.feed.findIndex((f) => f.key === id);
      if (i >= 0) {
        const feed = [...state.feed];
        const item = feed[i];
        if (item.kind === "text") feed[i] = { ...item, text: item.text + e.text };
        return { ...state, feed };
      }
      return { ...state, feed: push({ key: id, node: e.node, at: e.ts, kind: "text", text: e.text, done: false }) };
    }
    case "tool_call":
      return {
        ...state,
        usage: { ...state.usage, toolCalls: state.usage.toolCalls + 1 },
        nodes: patchNode(state, e.node, (n) => ({ ...n, toolCalls: n.toolCalls + 1 })),
        feed: push({ key: `tool-${e.callId}`, node: e.node, at: e.ts, kind: "tool", tool: e.tool, args: e.args }),
      };
    case "tool_result": {
      const feed = state.feed.map((f) => (f.key === `tool-${e.callId}` && f.kind === "tool" ? { ...f, evidence: e.evidence, duplicate: e.duplicate } : f));
      return { ...state, feed, evidence: e.duplicate ? state.evidence : [...state.evidence, e.evidence] };
    }
    case "triage":
      return { ...state, triage: e.triage, feed: push({ key, node: "triage", at: e.ts, kind: "triage", triage: e.triage }) };
    case "route":
      return { ...state, routes: [...state.routes, e.decision], feed: push({ key, node: "supervisor", at: e.ts, kind: "route", decision: e.decision }) };
    case "finding": {
      // The streamed text of this investigator is now final.
      const feed = state.feed.map((f) => (f.kind === "text" && f.node === e.finding.agent && !f.done ? { ...f, done: true } : f));
      const hasText = feed.some((f) => f.kind === "text" && f.node === e.finding.agent && f.text.trim().length > 0 && f.at >= (state.spans.findLast((s) => s.node === e.finding.agent)?.start ?? 0));
      return {
        ...state,
        findings: [...state.findings, e.finding],
        feed: hasText ? feed : [...feed, { key, node: e.finding.agent, at: e.ts, kind: "text", text: e.finding.summary, done: true }],
      };
    }
    case "runbook":
      return { ...state, runbook: e.runbook, feed: push({ key, node: "runbook", at: e.ts, kind: "runbook", runbook: e.runbook }) };
    case "plan":
      return { ...state, plan: e.plan, feed: push({ key, node: "planner", at: e.ts, kind: "plan", plan: e.plan }) };
    case "interrupt":
      return {
        ...state,
        status: "awaiting_approval",
        plan: e.plan,
        snapshot: e.snapshot,
        activeMs: closeSegment(state, e.ts),
        segmentStart: undefined,
        nodes: patchNode(state, "approval", (n) => ({ ...n, status: "waiting" })),
        feed: push({ key, node: "approval", at: e.ts, kind: "waiting" }),
      };
    case "approval":
      return { ...state, approval: e.approval, evidence: e.evidence ? [...state.evidence, e.evidence] : state.evidence, feed: [...state.feed.filter((f) => f.kind !== "waiting"), { key, node: "approval", at: e.ts, kind: "approval", approval: e.approval }] };
    case "action":
      return { ...state, evidence: e.evidence ? [...state.evidence, e.evidence] : state.evidence, feed: push({ key, node: "execute", at: e.ts, kind: "action", evidence: e.evidence, ok: e.ok, description: e.description }) };
    case "verification":
      return { ...state, verification: e.verification, evidence: e.evidence ? [...state.evidence, e.evidence] : state.evidence, feed: push({ key, node: "verify", at: e.ts, kind: "verification", verification: e.verification }) };
    case "report":
      return { ...state, report: { report: e.report, markdown: e.markdown, attempt: e.attempt }, feed: push({ key, node: "reporter", at: e.ts, kind: "report", attempt: e.attempt, title: e.report.title }) };
    case "review":
      return { ...state, reviews: [...state.reviews, e.review], feed: push({ key, node: "reviewer", at: e.ts, kind: "review", review: e.review }) };
    case "run_completed":
      return { ...state, status: "completed", outcome: e.outcome, activeMs: closeSegment(state, e.ts), segmentStart: undefined };
    case "error": {
      const nodes = { ...state.nodes };
      for (const n of NODE_ORDER) if (nodes[n].status === "active") nodes[n] = { ...nodes[n], status: "error" };
      return { ...state, status: "error", error: e.message, nodes, activeMs: closeSegment(state, e.ts), segmentStart: undefined, feed: push({ key, node: "supervisor", at: e.ts, kind: "error", message: e.message }) };
    }
  }
  return state;
}
