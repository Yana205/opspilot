import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { config as appConfig } from "../config";
import type { RouteDecision } from "../graph/events";
import type { State } from "../graph/state";
import { callStructured, emit, node } from "./common";
import { SUPERVISOR_SYSTEM, alertBlock, findingsBlock } from "./prompts";
import { RouteSchema } from "./schemas";

/**
 * The model chooses the route; code enforces the bounds.
 * - No remediation or close before at least one investigation round.
 * - No more than maxInvestigationRounds rounds.
 */
export function applyRouteGuards(decision: RouteDecision, state: Pick<State, "rounds">, maxRounds: number): RouteDecision {
  const out = { ...decision, investigators: [...new Set(decision.investigators)] };
  if (out.next !== "investigate" && state.rounds === 0) {
    return { ...out, next: "investigate", investigators: ["metrics", "logs"], overridden: "No evidence yet: a first investigation round is mandatory." };
  }
  if (out.next === "investigate" && state.rounds >= maxRounds) {
    return { ...out, next: "remediate", investigators: [], overridden: `Investigation budget reached (${maxRounds} rounds): moving on with the current hypothesis.` };
  }
  if (out.next === "investigate" && out.investigators.length === 0) out.investigators = ["metrics", "logs"];
  if (out.next !== "investigate") out.investigators = [];
  return out;
}

export const supervisorNode = node("supervisor", async (state, config, tally, ctx, spanId) => {
  const maxRounds = appConfig().maxInvestigationRounds;
  const decision = await callStructured(ctx, config, tally, {
    node: "supervisor",
    agent: "supervisor",
    name: "route",
    description: "Decide the next step of the incident response.",
    schema: RouteSchema,
    parentSpanId: spanId,
    hint: { turn: state.routes.length },
    messages: [
      new SystemMessage(SUPERVISOR_SYSTEM),
      new HumanMessage(
        [
          alertBlock(ctx.scenario),
          `\nTriage: ${JSON.stringify(state.triageResult)}`,
          `\nInvestigation rounds used: ${state.rounds} of ${maxRounds}.`,
          `\nFindings so far:\n${findingsBlock(state)}`,
          "\nDecide the next step.",
        ].join("\n"),
      ),
    ],
  });
  const guarded = applyRouteGuards({ ...decision, round: state.rounds }, state, maxRounds);
  const round = guarded.next === "investigate" ? state.rounds + 1 : state.rounds;
  const final: RouteDecision = { ...guarded, round };
  emit(config, { type: "route", decision: final });
  return { routes: [final], rounds: round };
});

/** Conditional edge: fan out to the chosen investigators, or move on. */
export function routeAfterSupervisor(state: State): string | string[] {
  const decision = state.routes[state.routes.length - 1];
  if (decision.next === "investigate") {
    return decision.investigators.map((i) => (i === "metrics" ? "metrics_investigator" : "logs_investigator"));
  }
  return decision.next === "remediate" ? "runbook" : "reporter";
}
