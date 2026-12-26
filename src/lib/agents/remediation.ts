import { interrupt } from "@langchain/langgraph";
import type { Approval, Evidence, Verification } from "../graph/events";
import type { State } from "../graph/state";
import { metrics } from "../obs/metrics";
import { describeAction, validateAction } from "../sim/actions";
import { Simulator } from "../sim/simulator";
import type { RemediationAction } from "../sim/types";
import { emit, node } from "./common";

/**
 * Human in the loop. interrupt() checkpoints the run and returns control to the
 * caller; nothing after this line runs until a person resumes the thread with a
 * decision. Nothing has touched the simulator at this point.
 */
export const approvalNode = node("approval", async (state, config, _tally, ctx) => {
  const answer = interrupt({ kind: "approval_required", plan: state.plan }) as Partial<Approval> | undefined;
  const approval: Approval = { decision: answer?.decision === "approve" ? "approve" : "reject", note: typeof answer?.note === "string" ? answer.note.slice(0, 500) : undefined };
  metrics().approvals.inc({ decision: approval.decision });
  // The human decision is evidence too, so the report can cite it.
  const evidence: Evidence = {
    id: `H${state.evidence.filter((e) => e.id.startsWith("H")).length + 1}`,
    agent: "operator",
    tool: "human_approval",
    args: { plan: state.plan?.summary ?? "" },
    result: { decision: approval.decision, note: approval.note ?? null, decided_at: new Simulator(ctx.scenario, state.appliedActions).clock(0) },
  };
  emit(config, { type: "approval", approval, evidence });
  return { approvalDecision: approval, evidence: [evidence] };
});

export function routeAfterApproval(state: State): string {
  return state.approvalDecision?.decision === "approve" ? "execute" : "reporter";
}

/**
 * The only node that changes the environment. It refuses to run without a
 * recorded approval and re-validates every action against the allowlist, so a
 * plan that was tampered with between proposal and execution is still refused.
 */
export const executeNode = node("execute", async (state, config, _tally, ctx) => {
  const executedAt = new Simulator(ctx.scenario, state.appliedActions).clock(0);
  if (state.approvalDecision?.decision !== "approve") throw new Error("execute reached without an approval: refusing to act");
  const applied: RemediationAction[] = [];
  const evidence: Evidence[] = [];
  let n = state.evidence.filter((e) => e.id.startsWith("X")).length;
  for (const proposed of state.plan?.actions ?? []) {
    const check = validateAction(ctx.scenario, proposed);
    const id = `X${++n}`;
    if (!check.ok || !check.action) {
      metrics().blockedActions.inc();
      const item: Evidence = { id, agent: "executor", tool: "execute_action", args: proposed as unknown as Record<string, unknown>, result: { status: "refused", error: check.error } };
      evidence.push(item);
      emit(config, { type: "action", evidence: item, ok: false, description: `Refused: ${check.error}` });
      continue;
    }
    applied.push(check.action);
    const description = describeAction(check.action);
    const item: Evidence = {
      id,
      agent: "executor",
      tool: "execute_action",
      args: check.action as unknown as Record<string, unknown>,
      result: { status: "executed", executed_at: executedAt, description, approved_by: "human operator", note: state.approvalDecision.note ?? null, simulated: true },
    };
    evidence.push(item);
    emit(config, { type: "action", evidence: item, ok: true, description });
  }
  return { appliedActions: applied, evidence };
});

/** Verification is code, not a model's opinion: it re-reads the health metrics after the fix has had time to settle. */
export const verifyNode = node("verify", async (state, config, _tally, ctx) => {
  const sim = new Simulator(ctx.scenario, state.appliedActions);
  const health = sim.health();
  const series = ctx.scenario.health.flatMap((check) => {
    const result = sim.queryMetrics({ service: check.service, metric: check.metric, window_minutes: 60 });
    return "error" in result ? [] : [result];
  });
  const verification: Verification = { ...health, series, checkedAt: sim.clock(sim.now) };
  const evidence: Evidence = {
    id: `V${state.evidence.filter((e) => e.id.startsWith("V")).length + 1}`,
    agent: "verifier",
    tool: "verify_health",
    args: { checks: ctx.scenario.health.map((c) => `${c.service}.${c.metric} ${c.op} ${c.threshold}`) },
    result: { healthy: health.healthy, checked_at: verification.checkedAt, checks: health.checks.map((c) => ({ check: c.label, value: c.value, threshold: `${c.op} ${c.threshold}`, pass: c.pass })) },
  };
  emit(config, { type: "verification", verification, evidence });
  return { verification, evidence: [evidence] };
});
