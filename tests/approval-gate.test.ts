import { describe, expect, it } from "vitest";
import { executeNode } from "@/lib/agents/remediation";
import { registerRun, releaseRun } from "@/lib/graph/context";
import { buildGraph } from "@/lib/graph/graph";
import { rehydrate, resumeRun } from "@/lib/graph/run";
import { decodeSnapshot, encodeSnapshot } from "@/lib/graph/snapshot";
import type { State } from "@/lib/graph/state";
import { MockLlm } from "@/lib/llm/mock";
import { getScenario } from "@/lib/sim/scenarios";
import { Simulator } from "@/lib/sim/simulator";
import { all, collect, decide, one, runUntilPause } from "./helpers";

const scenario = getScenario("deploy-5xx")!;

describe("human approval gate", () => {
  it("pauses before execution: nothing is applied and the environment is still broken", async () => {
    const ctx = await runUntilPause("deploy-5xx");
    expect(ctx.pause).toBeDefined();
    expect(one(ctx.events, "run_completed")).toBeUndefined();
    expect(all(ctx.events, "action")).toEqual([]);
    expect(all(ctx.events, "node_start").map((e) => e.node)).not.toContain("execute");

    // The checkpoint agrees: the graph is parked on the approval node with no applied actions.
    const snapshot = await ctx.graph.getState({ configurable: { thread_id: ctx.runId } });
    expect(snapshot.next).toEqual(["approval"]);
    const state = snapshot.values as State;
    expect(state.appliedActions).toEqual([]);
    expect(state.approvalDecision).toBeNull();
    expect(new Simulator(scenario, state.appliedActions).health().healthy).toBe(false);
  });

  it("executes only after approval, in order: decision, action, verification", async () => {
    const ctx = await runUntilPause("deploy-5xx");
    const events = await decide(ctx, "approve");
    const approval = one(events, "approval")!;
    const action = one(events, "action")!;
    const verification = one(events, "verification")!;
    expect(approval.approval.decision).toBe("approve");
    expect(approval.seq).toBeLessThan(action.seq);
    expect(action.seq).toBeLessThan(verification.seq);
    expect(action.evidence.result).toMatchObject({ status: "executed", simulated: true });
    expect(verification.verification.healthy).toBe(true);
    expect(one(events, "run_completed")!.outcome).toBe("resolved");
  });

  it("a rejection ends the run safely: no action, no verification, an honest report", async () => {
    const ctx = await runUntilPause("deploy-5xx");
    const events = await decide(ctx, "reject");
    expect(one(events, "approval")!.approval.decision).toBe("reject");
    expect(all(events, "action")).toEqual([]);
    expect(all(events, "verification")).toEqual([]);
    expect(all(events, "node_start").map((e) => e.node)).not.toContain("execute");
    expect(one(events, "run_completed")!.outcome).toBe("declined");
    const report = one(events, "report")!.report;
    expect(report.resolution_status).toBe("unresolved");
    expect(report.actions_taken).toEqual([]);
    expect(one(events, "review")!.review.approved).toBe(true);
  });

  it("treats anything that is not an explicit approve as a rejection", async () => {
    const ctx = await runUntilPause("airflow-dag");
    const events = await collect(resumeRun({ runId: ctx.runId, decision: "yes please" as never, provider: "mock" }, { graph: ctx.graph }));
    expect(one(events, "approval")!.approval.decision).toBe("reject");
    expect(all(events, "action")).toEqual([]);
  });

  it("cannot be resumed twice, and unknown runs are refused", async () => {
    const ctx = await runUntilPause("airflow-dag");
    await decide(ctx, "approve");
    await expect(collect(resumeRun({ runId: ctx.runId, decision: "approve", provider: "mock" }, { graph: ctx.graph }))).rejects.toThrow(/not waiting for approval/);
    await expect(collect(resumeRun({ runId: "no-such-run", decision: "approve", provider: "mock" }, { graph: buildGraph() }))).rejects.toThrow(/no snapshot/);
  });

  it("the executor itself refuses to act without a recorded approval", async () => {
    const runId = "direct-call";
    registerRun({ runId, scenario, llm: new MockLlm(), llmCalls: 0, maxLlmCalls: 10 });
    try {
      const state = { runId, scenarioId: scenario.id, evidence: [], appliedActions: [], approvalDecision: null, plan: { actions: [{ action: "rollback_deploy", target: "orders-api", to_version: "v3.7.4" }] } } as unknown as State;
      await expect(executeNode(state, {})).rejects.toThrow(/without an approval/);
      await expect(executeNode({ ...state, approvalDecision: { decision: "reject" } } as State, {})).rejects.toThrow(/without an approval/);
    } finally {
      releaseRun(runId);
    }
  });
});

describe("paused run snapshot", () => {
  it("round trips and detects tampering", async () => {
    const ctx = await runUntilPause("deploy-5xx");
    const token = ctx.pause!.snapshot;
    const state = decodeSnapshot(token);
    expect(state.runId).toBe(ctx.runId);
    expect(state.plan?.actions[0]).toMatchObject({ action: "rollback_deploy", to_version: "v3.7.4" });

    // An attacker edits the plan inside the snapshot but cannot re-sign it.
    const forged = { ...state, plan: { ...state.plan!, actions: [{ action: "scale_workload", target: "orders-api", replicas: 0 }] } };
    const [, signature] = token.split(".");
    const forgedToken = `${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${signature}`;
    expect(() => decodeSnapshot(forgedToken)).toThrow(/signature/);
    expect(() => decodeSnapshot("garbage")).toThrow();
    expect(decodeSnapshot(encodeSnapshot(state))).toEqual(state);
  });

  it("resumes on a fresh instance that has never seen the run", async () => {
    const ctx = await runUntilPause("crashloop");
    const elsewhere = buildGraph();
    const events = await collect(resumeRun({ runId: ctx.runId, decision: "approve", snapshot: ctx.pause!.snapshot, provider: "mock" }, { graph: elsewhere }));
    expect(one(events, "run_resumed")!.rehydrated).toBe(true);
    expect(one(events, "run_completed")!.outcome).toBe("resolved");
    expect(one(events, "action")!.evidence.args).toMatchObject({ action: "set_memory_limit", memory_limit: "3Gi" });
  });

  it("rehydration alone does not execute anything", async () => {
    const ctx = await runUntilPause("crashloop");
    const elsewhere = buildGraph();
    const state = decodeSnapshot(ctx.pause!.snapshot);
    registerRun({ runId: state.runId, scenario: getScenario("crashloop")!, llm: new MockLlm(), llmCalls: 0, maxLlmCalls: 0 });
    try {
      await rehydrate(elsewhere, state);
    } finally {
      releaseRun(state.runId);
    }
    const snapshot = await elsewhere.getState({ configurable: { thread_id: state.runId } });
    expect(snapshot.next).toEqual(["approval"]);
    expect((snapshot.values as State).appliedActions).toEqual([]);
  });
});
