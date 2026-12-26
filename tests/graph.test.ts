import { describe, expect, it } from "vitest";
import type { NodeName } from "@/lib/graph/events";
import { runToCompletion } from "@/lib/graph/run";
import { buildGraph } from "@/lib/graph/graph";
import { SCENARIOS } from "@/lib/sim/scenarios";
import { isRecovered } from "@/lib/sim/simulator";
import { all, one } from "./helpers";

const nodeOrder = (events: Parameters<typeof all>[0]) => all(events, "node_start").map((e) => e.node);

describe("incident graph with the scripted model (offline)", () => {
  it.each(SCENARIOS.map((s) => [s.id, s] as const))("%s: runs end to end, pauses for approval and verifies recovery", async (_id, scenario) => {
    const { events } = await runToCompletion({ scenarioId: scenario.id, provider: "mock" }, { graph: buildGraph() });

    expect(one(events, "error")).toBeUndefined();
    expect(one(events, "run_completed")?.outcome).toBe("resolved");

    // Triage, then the supervisor, then investigation before anything else.
    const order = nodeOrder(events);
    expect(order.slice(0, 2)).toEqual(["triage", "supervisor"]);
    expect(order.indexOf("runbook")).toBeGreaterThan(order.indexOf("metrics_investigator"));
    for (const n of ["planner", "approval", "execute", "verify", "reporter", "reviewer"] as NodeName[]) expect(order).toContain(n);

    // The plan the human saw is one of the scenario's accepted fixes.
    const plan = one(events, "plan")!.plan;
    expect(plan.blocked).toEqual([]);
    expect(isRecovered(scenario, plan.actions)).toBe(true);
    expect(one(events, "runbook")!.runbook.id).toBe(scenario.truth.expectedRunbook);
    expect(scenario.truth.expectedSeverity).toContain(one(events, "triage")!.triage.severity);

    // Recovery is measured by code.
    expect(one(events, "verification")!.verification.healthy).toBe(true);

    // The final report is approved and every citation resolves to real evidence.
    const review = one(events, "review")!.review;
    expect(review.approved).toBe(true);
    const known = new Set([...all(events, "tool_result").map((e) => e.evidence.id), ...all(events, "action").map((e) => e.evidence.id), one(events, "approval")!.evidence.id, one(events, "verification")!.evidence.id]);
    const report = one(events, "report")!.report;
    for (const id of [...report.root_cause.evidence_ids, ...report.timeline.flatMap((t) => t.evidence_ids)]) expect(known, `evidence ${id}`).toContain(id);
  });

  it("fans out to both investigators in the same superstep and merges their evidence", async () => {
    const { events } = await runToCompletion({ scenarioId: "checkout-latency", provider: "mock" }, { graph: buildGraph() });
    const order = nodeOrder(events);
    const firstSupervisor = order.indexOf("supervisor");
    expect(order.slice(firstSupervisor + 1, firstSupervisor + 3).sort()).toEqual(["logs_investigator", "metrics_investigator"]);
    // Both start before either finishes.
    const starts = all(events, "node_start").filter((e) => e.node.endsWith("investigator")).map((e) => e.seq);
    const firstEnd = Math.min(...all(events, "node_end").filter((e) => e.node.endsWith("investigator")).map((e) => e.seq));
    expect(Math.max(...starts)).toBeLessThan(firstEnd);
    const ids = all(events, "tool_result").map((e) => e.evidence.id);
    expect(ids.filter((id) => id.startsWith("M"))).toEqual(["M1", "M2", "M3", "M4", "M5"]);
    expect(ids.filter((id) => id.startsWith("L"))).toEqual(["L1", "L2", "L3", "L4"]);
    expect(all(events, "finding")).toHaveLength(2);
  });

  it("lets the supervisor ask for a second, narrower investigation round", async () => {
    const { events } = await runToCompletion({ scenarioId: "crashloop", provider: "mock" }, { graph: buildGraph() });
    const routes = all(events, "route").map((e) => e.decision);
    expect(routes.map((r) => r.next)).toEqual(["investigate", "investigate", "remediate"]);
    expect(routes[1].investigators).toEqual(["metrics"]);
    expect(routes[1].round).toBe(2);
    expect(nodeOrder(events).filter((n) => n === "logs_investigator")).toHaveLength(1);
    // Evidence ids continue across rounds.
    expect(all(events, "tool_result").map((e) => e.evidence.id)).toContain("M5");
  });

  it("rejects a report that cites evidence that does not exist, then accepts the retry", async () => {
    const { events } = await runToCompletion({ scenarioId: "deploy-5xx", provider: "mock" }, { graph: buildGraph() });
    const reviews = all(events, "review").map((e) => e.review);
    expect(reviews).toHaveLength(2);
    expect(reviews[0].approved).toBe(false);
    expect(reviews[0].citationIssues.join(" ")).toContain("[M9]");
    expect(reviews[1].approved).toBe(true);
    expect(all(events, "report").map((e) => e.attempt)).toEqual([1, 2]);
    expect(one(events, "report")!.markdown).not.toContain("fails over");
  });

  it("accounts for every model call and tool call", async () => {
    const { events } = await runToCompletion({ scenarioId: "airflow-dag", provider: "mock" }, { graph: buildGraph() });
    const usage = one(events, "run_completed")!.usage;
    expect(usage.llmCalls).toBe(all(events, "llm_end").length);
    expect(usage.toolCalls).toBe(all(events, "tool_call").length);
    expect(usage.inputTokens).toBe(all(events, "llm_end").reduce((sum, e) => sum + e.inputTokens, 0));
    expect(usage.costUsd).toBe(0);
  });

  it("stops with a clear error when the model call budget is exhausted", async () => {
    process.env.MAX_LLM_CALLS = "3";
    try {
      const { events } = await runToCompletion({ scenarioId: "checkout-latency", provider: "mock" }, { graph: buildGraph() });
      expect(one(events, "error")?.message).toContain("budget");
      expect(one(events, "run_completed")).toBeUndefined();
      expect(all(events, "action")).toEqual([]);
    } finally {
      delete process.env.MAX_LLM_CALLS;
    }
  });
});
