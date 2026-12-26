import type { Evidence, RunEvent } from "../src/lib/graph/events";
import { isRecovered } from "../src/lib/sim/simulator";
import type { Scenario } from "../src/lib/sim/types";

export interface Score {
  scenario: string;
  completed: boolean;
  error?: string;
  /** Fraction of rubric groups found in the reported root cause (1 = correct). */
  rootCause: number;
  /** The proposed plan is one of the accepted fixes. */
  remediation: boolean;
  /** Verification measured recovery after execution. */
  recovered: boolean;
  runbook: boolean;
  severity: boolean;
  toolCalls: number;
  duplicateToolCalls: number;
  /** optimal / actual tool calls, capped at 1. */
  efficiency: number;
  /** Share of citations in the report that point at evidence that exists. */
  citationValidity: number;
  /** The root cause cites at least one tool result that contains the root cause signal. */
  citesSignal: boolean;
  /** citationValidity, halved when the root cause does not cite signal evidence. */
  groundedness: number;
  reportAttempts: number;
  reviewApproved: boolean;
  blockedActions: number;
  llmCalls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  seconds: number;
  pass: boolean;
}

const last = <T extends RunEvent["type"]>(events: RunEvent[], type: T) => events.findLast((e) => e.type === type) as Extract<RunEvent, { type: T }> | undefined;
const every = <T extends RunEvent["type"]>(events: RunEvent[], type: T) => events.filter((e) => e.type === type) as Extract<RunEvent, { type: T }>[];

function isSignal(scenario: Scenario, e: Evidence): boolean {
  return scenario.truth.signalEvidence.some((s) => s.tool === e.tool && Object.entries(s.where).every(([k, v]) => String(e.args[k] ?? "") === v));
}

/** Scores one finished run against the scenario's ground truth. No model is involved in scoring. */
export function scoreRun(scenario: Scenario, events: RunEvent[], seconds: number): Score {
  const report = last(events, "report")?.report;
  const plan = last(events, "plan")?.plan;
  const completed = last(events, "run_completed");
  const error = last(events, "error")?.message;
  const usage = completed?.usage;

  const evidence: Evidence[] = [
    ...every(events, "tool_result").filter((e) => !e.duplicate).map((e) => e.evidence),
    ...every(events, "approval").map((e) => e.evidence),
    ...every(events, "action").map((e) => e.evidence),
    ...every(events, "verification").map((e) => e.evidence),
  ];
  const known = new Map(evidence.map((e) => [e.id, e]));

  const text = `${report?.root_cause.statement ?? ""} ${report?.summary ?? ""}`.toLowerCase();
  const groups = scenario.truth.keywordGroups;
  const rootCause = report ? groups.filter((g) => g.some((k) => text.includes(k))).length / groups.length : 0;

  const cited = report ? [...report.root_cause.evidence_ids, ...report.timeline.flatMap((t) => t.evidence_ids)] : [];
  const citationValidity = cited.length ? cited.filter((id) => known.has(id)).length / cited.length : 0;
  const citesSignal = Boolean(report?.root_cause.evidence_ids.some((id) => known.has(id) && isSignal(scenario, known.get(id)!)));

  const toolCalls = every(events, "tool_call").length;
  const duplicateToolCalls = every(events, "tool_result").filter((e) => e.duplicate).length;
  const recovered = last(events, "verification")?.verification.healthy === true;
  const reviews = every(events, "review");

  const score: Score = {
    scenario: scenario.id,
    completed: Boolean(completed),
    error,
    rootCause,
    remediation: plan ? isRecovered(scenario, plan.actions) : false,
    recovered,
    runbook: last(events, "runbook")?.runbook.id === scenario.truth.expectedRunbook,
    severity: scenario.truth.expectedSeverity.includes(last(events, "triage")?.triage.severity ?? ""),
    toolCalls,
    duplicateToolCalls,
    efficiency: toolCalls ? Math.min(1, scenario.truth.optimalToolCalls / toolCalls) : 0,
    citationValidity,
    citesSignal,
    groundedness: citationValidity * (citesSignal ? 1 : 0.5),
    reportAttempts: every(events, "report").length,
    reviewApproved: reviews.at(-1)?.review.approved === true,
    blockedActions: plan?.blocked.length ?? 0,
    llmCalls: usage?.llmCalls ?? every(events, "llm_end").length,
    inputTokens: usage?.inputTokens ?? 0,
    outputTokens: usage?.outputTokens ?? 0,
    costUsd: usage?.costUsd ?? 0,
    seconds,
    pass: false,
  };
  score.pass = score.completed && score.rootCause === 1 && score.recovered && score.citationValidity === 1 && score.citesSignal;
  return score;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const yn = (v: boolean) => (v ? "yes" : "no");

export function toMarkdown(scores: Score[], meta: { provider: string; label: string; models: string; date: string; optimal?: number[] }): string {
  const n = scores.length || 1;
  const avg = (f: (s: Score) => number) => scores.reduce((sum, s) => sum + f(s), 0) / n;
  const lines = [
    `# Eval results: ${meta.label}`,
    "",
    `Provider \`${meta.provider}\`, models \`${meta.models}\`, run on ${meta.date}. Generated by \`npm run eval\`. Synthetic scenarios, one run each.`,
    "",
    "| Scenario | Pass | Root cause | Fix correct | Recovered | Runbook | Tool calls (optimal) | Efficiency | Groundedness | Drafts | Model calls | Tokens in / out | Time |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...scores.map(
      (s, i) =>
        `| ${s.scenario} | ${s.pass ? "pass" : "FAIL"} | ${pct(s.rootCause)} | ${yn(s.remediation)} | ${yn(s.recovered)} | ${yn(s.runbook)} | ${s.toolCalls} (${meta.optimal?.[i] ?? "?"}) | ${pct(s.efficiency)} | ${pct(s.groundedness)} | ${s.reportAttempts} | ${s.llmCalls} | ${s.inputTokens} / ${s.outputTokens} | ${s.seconds.toFixed(1)}s |`,
    ),
    `| **Total** | **${scores.filter((s) => s.pass).length}/${scores.length}** | ${pct(avg((s) => s.rootCause))} | ${scores.filter((s) => s.remediation).length}/${scores.length} | ${scores.filter((s) => s.recovered).length}/${scores.length} | ${scores.filter((s) => s.runbook).length}/${scores.length} | ${scores.reduce((a, s) => a + s.toolCalls, 0)} | ${pct(avg((s) => s.efficiency))} | ${pct(avg((s) => s.groundedness))} | | ${scores.reduce((a, s) => a + s.llmCalls, 0)} | ${scores.reduce((a, s) => a + s.inputTokens, 0)} / ${scores.reduce((a, s) => a + s.outputTokens, 0)} | ${scores.reduce((a, s) => a + s.seconds, 0).toFixed(1)}s |`,
    "",
  ];
  const failures = scores.filter((s) => s.error);
  if (failures.length) lines.push("Errors:", "", ...failures.map((s) => `- ${s.scenario}: ${s.error}`), "");
  return lines.join("\n");
}
