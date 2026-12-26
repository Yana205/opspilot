import { describe, expect, it } from "vitest";
import { SCENARIOS, getScenario } from "@/lib/sim/scenarios";
import { FIX_SETTLE_MINUTES, Simulator, isRecovered, type MetricResult } from "@/lib/sim/simulator";
import { runTool } from "@/lib/tools/observability";

const checkout = getScenario("checkout-latency")!;

describe("simulator", () => {
  it("is deterministic: the same query returns the same series", () => {
    const a = new Simulator(checkout).queryMetrics({ service: "checkout-api", metric: "p99_latency_ms" });
    const b = new Simulator(checkout).queryMetrics({ service: "checkout-api", metric: "p99_latency_ms" });
    expect(a).toEqual(b);
  });

  it("contains the incident in the data: latency is far above baseline at alert time", () => {
    const m = new Simulator(checkout).queryMetrics({ service: "checkout-api", metric: "p99_latency_ms", window_minutes: 90 }) as MetricResult;
    expect(m.stats.first).toBeLessThan(300);
    expect(m.stats.last).toBeGreaterThan(2000);
    expect(m.points).toHaveLength(46);
  });

  it("keeps healthy dependencies flat (the database is a red herring)", () => {
    const m = new Simulator(checkout).queryMetrics({ service: "inventory-db", metric: "query_latency_ms" }) as MetricResult;
    expect(m.stats.max / m.stats.min).toBeLessThan(1.3);
  });

  it("returns a helpful error for unknown services and metrics instead of throwing", () => {
    const sim = new Simulator(checkout);
    expect(sim.queryMetrics({ service: "nope", metric: "x" })).toMatchObject({ error: expect.stringContaining("Known services") });
    expect(sim.queryMetrics({ service: "checkout-api", metric: "x" })).toMatchObject({ error: expect.stringContaining("Available") });
    expect(runTool(sim, "drop_database", {})).toMatchObject({ error: expect.stringContaining("unknown tool") });
    expect(runTool(sim, "query_metrics", { service: 1 })).toMatchObject({ error: expect.stringContaining("invalid arguments") });
  });

  it("filters logs by level and by every query word", () => {
    const sim = new Simulator(checkout);
    type Logs = { total_matches: number; lines: { level: string; message: string }[] };
    const errors = sim.searchLogs({ service: "checkout-api", level: "error" }) as Logs;
    expect(errors.lines.length).toBeGreaterThan(0);
    expect(errors.lines.every((l) => l.level === "ERROR")).toBe(true);
    const queue = sim.searchLogs({ service: "checkout-api", query: "queue saturated" }) as Logs;
    expect(queue.total_matches).toBeGreaterThan(0);
    expect(queue.lines.every((l) => l.message.includes("queue saturated"))).toBe(true);
  });

  it("exposes the autoscaler ceiling in cluster state", () => {
    const state = new Simulator(checkout).k8sState({ target: "checkout-api" });
    expect(JSON.stringify(state)).toContain("ScalingLimited");
  });

  it("does not recover with the wrong action, and recovers with the right one", () => {
    const wrong = new Simulator(checkout, [{ action: "restart_workload", target: "checkout-api" }]);
    expect(wrong.recovered).toBe(false);
    expect(wrong.health().healthy).toBe(false);
    const tooSmall = new Simulator(checkout, [{ action: "scale_workload", target: "checkout-api", replicas: 5 }]);
    expect(tooSmall.health().healthy).toBe(false);
    const right = new Simulator(checkout, [{ action: "scale_workload", target: "checkout-api", replicas: 10 }]);
    expect(right.now).toBe(FIX_SETTLE_MINUTES);
    expect(right.health().healthy).toBe(true);
  });

  it("needs both actions to fix disk pressure", () => {
    const disk = getScenario("disk-pressure")!;
    const prune = { action: "prune_logs" as const, target: "node-7" };
    const quiet = { action: "set_log_level" as const, target: "payments-gateway", log_level: "info" };
    expect(new Simulator(disk, [prune]).health().healthy).toBe(false);
    expect(new Simulator(disk, [quiet]).health().healthy).toBe(false);
    expect(new Simulator(disk, [quiet, prune]).health().healthy).toBe(true);
  });

  it.each(SCENARIOS.map((s) => [s.id, s] as const))("%s: unhealthy at alert time, healthy after its documented fix", (_id, scenario) => {
    expect(new Simulator(scenario).health().healthy).toBe(false);
    for (const fix of scenario.truth.fixes) {
      const applied = fix.map((f) => ({ ...f }) as never);
      expect(isRecovered(scenario, applied)).toBe(true);
      expect(new Simulator(scenario, applied).health().healthy).toBe(true);
    }
  });

  it.each(SCENARIOS.map((s) => [s.id, s] as const))("%s: the scripted tool calls are all valid", (_id, scenario) => {
    const sim = new Simulator(scenario);
    for (const round of [...scenario.mock.metrics_investigator, ...scenario.mock.logs_investigator]) {
      for (const call of round.turns.flat()) {
        expect(runTool(sim, call.tool, call.args), `${call.tool} ${JSON.stringify(call.args)}`).not.toHaveProperty("error");
      }
    }
  });
});
