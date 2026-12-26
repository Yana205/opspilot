import { END, MemorySaver, START, StateGraph, type BaseCheckpointSaver } from "@langchain/langgraph";
import { logsInvestigatorNode, metricsInvestigatorNode } from "../agents/investigator";
import { plannerNode, routeAfterPlanner } from "../agents/planner";
import { approvalNode, executeNode, routeAfterApproval, verifyNode } from "../agents/remediation";
import { reporterNode, reviewerNode, routeAfterReview } from "../agents/report";
import { runbookNode } from "../agents/runbook";
import { routeAfterSupervisor, supervisorNode } from "../agents/supervisor";
import { triageNode } from "../agents/triage";
import { IncidentState } from "./state";

/**
 * The incident graph.
 *
 *   START -> triage -> supervisor -+-> metrics_investigator -+
 *                        ^         +-> logs_investigator ----+   (fan out, fan in, bounded rounds)
 *                        +-----------------------------------+
 *            supervisor -> runbook -> planner -> approval (interrupt) -> execute -> verify
 *            verify / rejected approval / empty plan / close -> reporter <-> reviewer -> END
 */
export function buildGraph(checkpointer: BaseCheckpointSaver = new MemorySaver()) {
  return new StateGraph(IncidentState)
    .addNode("triage", triageNode)
    .addNode("supervisor", supervisorNode)
    .addNode("metrics_investigator", metricsInvestigatorNode)
    .addNode("logs_investigator", logsInvestigatorNode)
    .addNode("runbook", runbookNode)
    .addNode("planner", plannerNode)
    .addNode("approval", approvalNode)
    .addNode("execute", executeNode)
    .addNode("verify", verifyNode)
    .addNode("reporter", reporterNode)
    .addNode("reviewer", reviewerNode)
    .addEdge(START, "triage")
    .addEdge("triage", "supervisor")
    .addConditionalEdges("supervisor", routeAfterSupervisor, ["metrics_investigator", "logs_investigator", "runbook", "reporter"])
    .addEdge("metrics_investigator", "supervisor")
    .addEdge("logs_investigator", "supervisor")
    .addEdge("runbook", "planner")
    .addConditionalEdges("planner", routeAfterPlanner, ["approval", "reporter"])
    .addConditionalEdges("approval", routeAfterApproval, ["execute", "reporter"])
    .addEdge("execute", "verify")
    .addEdge("verify", "reporter")
    .addEdge("reporter", "reviewer")
    .addConditionalEdges("reviewer", routeAfterReview, ["reporter", END])
    .compile({ checkpointer });
}

export type IncidentGraph = ReturnType<typeof buildGraph>;

const store = globalThis as unknown as { __opspilotGraph?: IncidentGraph };

/** One compiled graph and one in-memory checkpointer per server process. */
export function getGraph(): IncidentGraph {
  if (!store.__opspilotGraph) store.__opspilotGraph = buildGraph();
  return store.__opspilotGraph;
}
