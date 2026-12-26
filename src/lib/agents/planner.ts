import { HumanMessage, SystemMessage, type BaseMessage } from "@langchain/core/messages";
import type { PlanState } from "../graph/events";
import type { State } from "../graph/state";
import { metrics } from "../obs/metrics";
import { validateAction } from "../sim/actions";
import type { RemediationAction } from "../sim/types";
import { callStructured, digestEvidence, emit, node } from "./common";
import { PLANNER_SYSTEM, alertBlock, catalogBlock, findingsBlock } from "./prompts";
import { PlanSchema, type Plan } from "./schemas";

export const plannerNode = node("planner", async (state, config, tally, ctx, spanId) => {
  const route = state.routes[state.routes.length - 1];
  const base: BaseMessage[] = [
    new SystemMessage(PLANNER_SYSTEM),
    new HumanMessage(
      [
        alertBlock(ctx.scenario),
        `\nService catalog:\n${catalogBlock(ctx.scenario)}`,
        `\nRoot cause hypothesis: ${route?.hypothesis ?? "unknown"}`,
        `\nFindings:\n${findingsBlock(state)}`,
        `\nEvidence:\n${digestEvidence(state.evidence, 900)}`,
        `\nRunbook: ${state.runbookMatch?.matches ? `${state.runbookMatch.title}\nSteps:\n${state.runbookMatch.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}\nCautions:\n${state.runbookMatch.cautions.map((c) => `- ${c}`).join("\n")}` : "no matching runbook"}`,
        "\nPropose the remediation plan.",
      ].join("\n"),
    ),
  ];

  let plan: PlanState | undefined;
  let messages = base;
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw: Plan = await callStructured(ctx, config, tally, {
      node: "planner",
      agent: "planner",
      name: "propose_plan",
      description: "Propose a remediation plan made only of allowlisted actions.",
      schema: PlanSchema,
      parentSpanId: spanId,
      messages,
    });
    // The allowlist is checked here and again in the executor.
    const actions: RemediationAction[] = [];
    const blocked: PlanState["blocked"] = [];
    for (const proposed of raw.actions.slice(0, 3)) {
      const check = validateAction(ctx.scenario, proposed);
      if (check.ok && check.action) actions.push(check.action);
      else blocked.push({ action: proposed, error: check.error ?? "invalid action" });
    }
    plan = { ...raw, actions, blocked };
    if (!blocked.length) break;
    if (attempt === 0) {
      messages = [...base, new HumanMessage(`The executor refused these actions:\n${blocked.map((b) => `- ${b.error}`).join("\n")}\nPropose the plan again using only valid allowlisted actions.`)];
    }
  }
  const final = plan as PlanState;
  if (final.blocked.length) metrics().blockedActions.inc(final.blocked.length);
  emit(config, { type: "plan", plan: final });
  return { plan: final };
});

export function routeAfterPlanner(state: State): string {
  return state.plan && state.plan.actions.length > 0 ? "approval" : "reporter";
}
