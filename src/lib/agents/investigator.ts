import { HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { config as appConfig } from "../config";
import type { Evidence, Finding } from "../graph/events";
import { logSpan, newSpanId } from "../obs/logger";
import { metrics } from "../obs/metrics";
import { Simulator } from "../sim/simulator";
import { LOGS_TOOLS, METRICS_TOOLS, TOOL_SPECS, runTool, type ToolName } from "../tools/observability";
import { callModel, citedIds, emit, node } from "./common";
import { LOGS_SYSTEM, METRICS_SYSTEM, alertBlock, catalogBlock, findingsBlock } from "./prompts";

type Kind = "metrics_investigator" | "logs_investigator";

const SETUP: Record<Kind, { prefix: string; system: string; tools: ToolName[] }> = {
  metrics_investigator: { prefix: "M", system: METRICS_SYSTEM, tools: METRICS_TOOLS },
  logs_investigator: { prefix: "L", system: LOGS_SYSTEM, tools: LOGS_TOOLS },
};

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p === "string" ? p : p && typeof p === "object" && "text" in p && (p as { type?: string }).type !== "thinking" ? String((p as { text: unknown }).text ?? "") : "")).join("");
  return "";
}

const sameCall = (e: Evidence, tool: string, args: unknown) => e.tool === tool && JSON.stringify(e.args) === JSON.stringify(args);

/**
 * A bounded tool-using loop: the model asks for tools, code runs them against
 * the simulator and hands back results tagged with an evidence id. The loop
 * ends when the model answers in text, or when the turn or tool budget runs out.
 */
function investigator(kind: Kind) {
  const setup = SETUP[kind];
  return node(kind, async (state, config, tally, ctx, spanId) => {
    const cfg = appConfig();
    const sim = new Simulator(ctx.scenario, state.appliedActions);
    const tools = setup.tools.map((name) => ({ name, description: TOOL_SPECS[name].description, schema: TOOL_SPECS[name].schema }));
    const route = state.routes[state.routes.length - 1];
    const round = state.rounds;
    let nextId = state.evidence.filter((e) => e.id.startsWith(setup.prefix)).length;
    const gathered: Evidence[] = [];
    let toolBudget = cfg.maxToolCallsPerRound;

    const messages: BaseMessage[] = [
      new SystemMessage(setup.system),
      new HumanMessage(
        [
          alertBlock(ctx.scenario),
          `\nTriage: ${JSON.stringify(state.triageResult)}`,
          `\nService catalog:\n${catalogBlock(ctx.scenario)}`,
          `\nSupervisor instructions for this round: ${route?.focus ?? "Investigate the alert."}`,
          state.findings.length ? `\nFindings from earlier rounds:\n${findingsBlock(state)}` : "",
          `\nBudget: ${cfg.maxInvestigatorTurns} turns and ${cfg.maxToolCallsPerRound} tool calls.`,
        ].join("\n"),
      ),
    ];

    let summary = "";
    for (let turn = 0; turn < cfg.maxInvestigatorTurns && !summary; turn++) {
      const res = await callModel(ctx, config, tally, { node: kind, agent: kind, messages, tools, hint: { turn, round: round - 1 }, stream: true, parentSpanId: spanId });
      messages.push(res.message);
      const calls = res.message.tool_calls ?? [];
      if (!calls.length) {
        summary = textOf(res.message.content).trim();
        break;
      }
      for (const call of calls) {
        const callId = call.id ?? newSpanId();
        const args = (call.args ?? {}) as Record<string, unknown>;
        const started = Date.now();
        emit(config, { type: "tool_call", node: kind, agent: kind, callId, tool: call.name, args });
        tally.toolCalls += 1;
        metrics().toolCalls.inc({ tool: call.name });
        let content: string;
        if (!setup.tools.includes(call.name as ToolName)) {
          content = JSON.stringify({ error: `tool "${call.name}" is not available to this agent` });
        } else if (toolBudget <= 0) {
          content = JSON.stringify({ error: "tool budget for this round is exhausted. Write your findings now." });
        } else {
          toolBudget--;
          const previous = [...state.evidence, ...gathered].find((e) => sameCall(e, call.name, args));
          const evidence: Evidence = previous ?? { id: `${setup.prefix}${++nextId}`, agent: kind, tool: call.name, args, result: runTool(sim, call.name, args) };
          if (!previous) gathered.push(evidence);
          emit(config, { type: "tool_result", node: kind, agent: kind, callId, evidence, durationMs: Date.now() - started, duplicate: Boolean(previous) });
          content = JSON.stringify(previous ? { evidence_id: evidence.id, note: "duplicate call: same result as before", result: evidence.result } : { evidence_id: evidence.id, result: evidence.result });
        }
        logSpan({ trace_id: ctx.runId, span_id: newSpanId(), parent_span_id: spanId, name: `tool.${call.name}`, kind: "tool", start_ms: started, duration_ms: Date.now() - started, status: "ok", attributes: { "tool.name": call.name, "tool.args": JSON.stringify(args).slice(0, 200) } });
        messages.push(new ToolMessage({ tool_call_id: callId, name: call.name, content }));
      }
    }

    if (!summary) {
      // Budget ran out while the model was still calling tools: ask once for findings, with no tools bound.
      messages.push(new HumanMessage("Your budget is used up. Do not call tools. Write your findings now, citing evidence ids."));
      const res = await callModel(ctx, config, tally, { node: kind, agent: kind, messages, hint: { turn: 99, round: round - 1 }, stream: true, parentSpanId: spanId });
      summary = textOf(res.message.content).trim() || "No findings were produced.";
    }

    const known = new Set([...state.evidence, ...gathered].map((e) => e.id));
    const finding: Finding = { agent: kind, round, summary, evidenceIds: citedIds(summary).filter((id) => known.has(id)) };
    emit(config, { type: "finding", finding });
    return { findings: [finding], evidence: gathered };
  });
}

export const metricsInvestigatorNode = investigator("metrics_investigator");
export const logsInvestigatorNode = investigator("logs_investigator");
