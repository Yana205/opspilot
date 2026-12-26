import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { callStructured, emit, node } from "./common";
import { TRIAGE_SYSTEM, alertBlock } from "./prompts";
import { TriageSchema } from "./schemas";

export const triageNode = node("triage", async (_state, config, tally, ctx, spanId) => {
  const triage = await callStructured(ctx, config, tally, {
    node: "triage",
    agent: "triage",
    name: "submit_triage",
    description: "Record the triage classification for this alert.",
    schema: TriageSchema,
    parentSpanId: spanId,
    messages: [new SystemMessage(TRIAGE_SYSTEM), new HumanMessage(`Classify this alert.\n\n${alertBlock(ctx.scenario)}`)],
  });
  emit(config, { type: "triage", triage });
  return { triageResult: triage };
});
