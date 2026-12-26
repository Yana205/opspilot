import { describe, expect, it } from "vitest";
import { checkCitations, renderReport } from "@/lib/agents/report";
import type { Report } from "@/lib/agents/schemas";
import { applyRouteGuards } from "@/lib/agents/supervisor";
import { citedIds } from "@/lib/citations";
import type { Evidence, RouteDecision, Verification } from "@/lib/graph/events";

const decision = (over: Partial<RouteDecision>): RouteDecision => ({ next: "investigate", investigators: ["metrics"], focus: "", hypothesis: "", confidence: 0.5, reasoning: "", round: 0, ...over });

describe("supervisor guardrails", () => {
  it("forces a first investigation round before any remediation", () => {
    const out = applyRouteGuards(decision({ next: "remediate", investigators: [] }), { rounds: 0 }, 2);
    expect(out.next).toBe("investigate");
    expect(out.investigators).toEqual(["metrics", "logs"]);
    expect(out.overridden).toBeTruthy();
  });

  it("forces a first round before closing too", () => {
    expect(applyRouteGuards(decision({ next: "close", investigators: [] }), { rounds: 0 }, 2).next).toBe("investigate");
  });

  it("stops investigating when the round budget is used up", () => {
    const out = applyRouteGuards(decision({ next: "investigate" }), { rounds: 2 }, 2);
    expect(out.next).toBe("remediate");
    expect(out.overridden).toContain("budget");
  });

  it("leaves a valid decision alone and removes duplicate investigators", () => {
    const out = applyRouteGuards(decision({ investigators: ["logs", "logs"] }), { rounds: 1 }, 2);
    expect(out).toMatchObject({ next: "investigate", investigators: ["logs"] });
    expect(out.overridden).toBeUndefined();
  });

  it("runs both investigators when the model names none", () => {
    expect(applyRouteGuards(decision({ investigators: [] }), { rounds: 1 }, 2).investigators).toEqual(["metrics", "logs"]);
  });
});

const evidence = ["M1", "L1", "H1", "X1", "V1"].map((id): Evidence => ({ id, agent: "a", tool: "t", args: {}, result: {} }));
const healthy = { healthy: true } as Verification;
const report = (over: Partial<Report> = {}): Report => ({
  title: "t",
  summary: "s",
  severity: "SEV2",
  root_cause: { statement: "cause", evidence_ids: ["M1", "L1"] },
  timeline: [{ time: "10:00", event: "it broke", evidence_ids: ["M1"] }],
  actions_taken: ["Rolled back."],
  resolution_status: "resolved",
  follow_ups: ["f"],
  ...over,
});
const applied = [{ action: "restart_workload" as const, target: "x" }];

describe("citation check", () => {
  it("passes a grounded report", () => {
    expect(checkCitations(report(), evidence, { verification: healthy, appliedActions: applied })).toEqual([]);
  });

  it("flags evidence ids that do not exist", () => {
    const issues = checkCitations(report({ timeline: [{ time: "10:00", event: "failover", evidence_ids: ["M9"] }] }), evidence, { verification: healthy, appliedActions: applied });
    expect(issues.join(" ")).toContain("[M9]");
  });

  it("flags claims with no citation", () => {
    const issues = checkCitations(report({ root_cause: { statement: "cause", evidence_ids: [] } }), evidence, { verification: healthy, appliedActions: applied });
    expect(issues[0]).toContain("Root cause cites no evidence");
  });

  it("flags a resolved status that verification did not measure", () => {
    expect(checkCitations(report(), evidence, { verification: null, appliedActions: applied }).join(" ")).toContain("resolved");
    expect(checkCitations(report(), evidence, { verification: { healthy: false } as Verification, appliedActions: applied }).join(" ")).toContain("resolved");
  });

  it("flags actions that were never executed", () => {
    const issues = checkCitations(report({ resolution_status: "unresolved" }), evidence, { verification: null, appliedActions: [] });
    expect(issues.join(" ")).toContain("nothing was executed");
  });

  it("parses single and grouped citations", () => {
    expect(citedIds("up [M1] then [L2, M3] and [X1;V1] but not [Z9] or [M]")).toEqual(["M1", "L2", "M3", "X1", "V1"]);
  });

  it("renders markdown with citations and no long dashes", () => {
    const md = renderReport(report(), { alertId: "ALR-1" });
    expect(md).toContain("## Root cause");
    expect(md).toContain("cause [M1][L1]");
    expect(md).not.toMatch(/\u2014|\u2013/);
  });
});
