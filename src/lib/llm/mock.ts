import { AIMessage } from "@langchain/core/messages";
import { config } from "../config";
import { getScenario } from "../sim/scenarios";
import type { LlmClient, LlmRequest, LlmResponse } from "./types";

const sleep = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

function chars(value: unknown): number {
  return typeof value === "string" ? value.length : JSON.stringify(value ?? "").length;
}

/** Rewrites a scripted report for a run where nothing was executed (plan rejected, or no valid plan). */
function declinedReport(report: Record<string, unknown>, alertTime: string, rejected: boolean): Record<string, unknown> {
  const timeline = (report.timeline as { time: string; event: string; evidence_ids: string[] }[]).filter(
    (entry) => !entry.evidence_ids.some((id) => /^[XVH]/.test(id)),
  );
  const rootIds = (report.root_cause as { evidence_ids: string[] }).evidence_ids;
  const last = rejected
    ? { time: alertTime, event: "Alert fires. The proposed remediation plan is rejected by the operator. Nothing is executed.", evidence_ids: ["H1"] }
    : { time: alertTime, event: "Alert fires. No allowlisted remediation was available, so nothing is executed and the incident is escalated.", evidence_ids: rootIds.slice(0, 1) };
  return {
    ...report,
    summary: `${String(report.summary).split(". ")[0]}. ${rejected ? "A remediation plan was proposed and the operator rejected it" : "No valid remediation plan could be produced"}, so nothing was executed and the incident is still open.`,
    timeline: [...timeline, last],
    actions_taken: [],
    resolution_status: "unresolved",
    follow_ups: ["Decide on a remediation with the service owner: the root cause is still in place.", ...(report.follow_ups as string[]).slice(0, 2)],
  };
}

/**
 * The scripted model. It replays a fixed policy per scenario (which tools to
 * call in which turn, and what to conclude) so the whole graph, the UI demo,
 * the tests and CI run offline with no API key.
 *
 * It exercises everything around the model for real: tool execution, evidence
 * ids, the allowlist, the interrupt, verification and the review loop. It says
 * nothing about model quality, which is what the live eval run is for.
 */
export class MockLlm implements LlmClient {
  provider = "mock" as const;
  label = "Simulated model";
  models = ["scripted-policy"];
  private n = 0;

  async call(req: LlmRequest): Promise<LlmResponse> {
    const started = Date.now();
    const speed = config().mockSpeed;
    const scenario = getScenario(req.scenarioId);
    if (!scenario) throw new Error(`scripted model has no script for scenario "${req.scenarioId}"`);
    const script = scenario.mock;
    const turn = req.hint?.turn ?? 0;
    const round = req.hint?.round ?? 0;
    const attempt = req.hint?.attempt ?? 0;

    let payload: Record<string, unknown> | undefined;
    let text = "";
    let toolCalls: { name: string; args: Record<string, unknown>; id: string; type: "tool_call" }[] = [];

    switch (req.agent) {
      case "triage":
        payload = script.triage;
        break;
      case "supervisor":
        payload = script.supervisor[Math.min(turn, script.supervisor.length - 1)];
        break;
      case "runbook":
        payload = script.runbook;
        break;
      case "planner":
        payload = script.plan;
        break;
      case "reporter": {
        const draft = script.reports[Math.min(attempt, script.reports.length - 1)];
        // The scripts describe the approved path. If nothing was executed, the
        // scripted reporter writes the honest version instead.
        const prompt = String(req.messages[req.messages.length - 1]?.content ?? "");
        payload = /Executed actions: none/.test(prompt)
          ? declinedReport(script.reports[script.reports.length - 1], scenario.firedAt.slice(11, 16), /Human decision: reject/.test(prompt))
          : draft;
        break;
      }
      case "reviewer":
        payload = { approved: true, unsupported_claims: [], notes: "Every claim cites evidence that exists and the cited results support it." };
        break;
      case "metrics_investigator":
      case "logs_investigator": {
        const rounds = script[req.agent];
        const plan = rounds[Math.min(round, rounds.length - 1)];
        const calls = req.tools?.length ? plan.turns[turn] : undefined;
        if (calls) {
          toolCalls = calls.map((c) => ({ name: c.tool, args: c.args, id: `call_${++this.n}`, type: "tool_call" as const }));
        } else {
          text = plan.summary;
        }
        break;
      }
    }

    if (payload) {
      if (!req.toolChoice) throw new Error(`scripted model expected a forced tool for agent ${req.agent}`);
      toolCalls = [{ name: req.toolChoice, args: payload, id: `call_${++this.n}`, type: "tool_call" as const }];
    }

    await sleep(350 * speed);
    if (text) {
      const words = text.split(/(?<=\s)/);
      for (const word of words) {
        if (req.signal?.aborted) throw new Error("aborted");
        req.onToken?.(word);
        await sleep(14 * speed);
      }
    }

    const inputTokens = Math.ceil(req.messages.reduce((sum, m) => sum + chars(m.content), 0) / 4);
    const outputTokens = Math.ceil((text.length + chars(toolCalls.map((c) => c.args))) / 4);
    return {
      message: new AIMessage({ content: text, tool_calls: toolCalls }),
      usage: { inputTokens, outputTokens, estimated: true },
      model: "scripted-policy",
      latencyMs: Date.now() - started,
      retries: 0,
    };
  }
}
