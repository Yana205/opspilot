import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { RunbookMatch } from "../graph/events";
import { searchRunbooks } from "../runbooks/library";
import { callStructured, emit, node } from "./common";
import { RUNBOOK_SYSTEM, alertBlock, findingsBlock } from "./prompts";
import { RunbookChoiceSchema } from "./schemas";

export const runbookNode = node("runbook", async (state, config, tally, ctx, spanId) => {
  const route = state.routes[state.routes.length - 1];
  const query = [ctx.scenario.alert.title, ctx.scenario.alert.condition, state.triageResult?.category ?? "", route?.hypothesis ?? "", ...state.findings.map((f) => f.summary)].join(" ");
  const hits = searchRunbooks(query, 3);
  const candidates = hits.map((h) => ({ id: h.runbook.id, title: h.runbook.title, score: h.score }));

  if (!hits.length) {
    const none: RunbookMatch = { id: "", title: "No runbook found", matches: false, why: "Keyword search returned no candidates.", steps: [], cautions: [], candidates };
    emit(config, { type: "runbook", runbook: none });
    return { runbookMatch: none };
  }

  const choice = await callStructured(ctx, config, tally, {
    node: "runbook",
    agent: "runbook",
    name: "select_runbook",
    description: "Select the runbook that fits this incident and list the steps that apply.",
    schema: RunbookChoiceSchema,
    parentSpanId: spanId,
    messages: [
      new SystemMessage(RUNBOOK_SYSTEM),
      new HumanMessage(
        [
          alertBlock(ctx.scenario),
          `\nRoot cause hypothesis: ${route?.hypothesis ?? "unknown"}`,
          `\nFindings:\n${findingsBlock(state)}`,
          `\nCandidate runbooks (keyword search, best first):`,
          ...hits.map((h) => `\n<runbook id="${h.runbook.id}" score="${h.score}">\n${h.runbook.body}\n</runbook>`),
        ].join("\n"),
      ),
    ],
  });
  // The model can only pick from what retrieval returned.
  const picked = hits.find((h) => h.runbook.id === choice.runbook_id) ?? hits[0];
  const match: RunbookMatch = { id: picked.runbook.id, title: picked.runbook.title, matches: choice.matches, why: choice.why, steps: choice.steps, cautions: choice.cautions, candidates };
  emit(config, { type: "runbook", runbook: match });
  return { runbookMatch: match };
});
