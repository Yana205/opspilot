import { tool } from "@langchain/core/tools";
import { z } from "zod";
import type { Simulator } from "../sim/simulator";

/**
 * Read-only observability tools, bound to one simulator instance.
 * The same definitions back the LangGraph agents and the MCP server.
 */
export const TOOL_SPECS = {
  query_metrics: {
    description:
      "Fetch a metric time series for a service. Returns [time, value] points at 2 minute resolution plus min, max, first and last. Use it to find when a metric changed.",
    schema: z.object({
      service: z.string().describe("Service name from the service catalog"),
      metric: z.string().describe("Metric name listed for that service in the catalog"),
      window_minutes: z.number().optional().describe("How far back to look, 10 to 180. Default 60"),
    }),
  },
  list_recent_changes: {
    description: "List recent deploys, config pushes, secret rotations and artifact publishes, oldest first. Omit service to see every service.",
    schema: z.object({
      service: z.string().optional().describe("Limit to one service"),
      since_minutes: z.number().optional().describe("How far back to look. Default 1440 (24 hours)"),
    }),
  },
  search_logs: {
    description:
      "Search a service's logs. Returns the most recent matching lines (oldest first), the total match count and a count per level. Every word in query must appear in the line.",
    schema: z.object({
      service: z.string().describe("Service name from the service catalog"),
      query: z.string().optional().describe("Words that must all appear in the log line"),
      level: z.string().optional().describe("DEBUG, INFO, WARN or ERROR"),
      limit: z.number().optional().describe("Max lines to return, 1 to 40. Default 20"),
      since_minutes: z.number().optional().describe("How far back to look. Default 90"),
    }),
  },
  get_k8s_state: {
    description: "Describe a Kubernetes workload or node: spec, resource limits, autoscaler status, node conditions and pods with status, restarts and last state.",
    schema: z.object({ target: z.string().describe("Workload or node name") }),
  },
  get_k8s_events: {
    description: "List recent Kubernetes events, oldest first. Omit target to see cluster wide events.",
    schema: z.object({
      target: z.string().optional().describe("Workload, node or object name"),
      since_minutes: z.number().optional().describe("How far back to look. Default 120"),
    }),
  },
} as const;

export type ToolName = keyof typeof TOOL_SPECS;

export const METRICS_TOOLS: ToolName[] = ["query_metrics", "list_recent_changes"];
export const LOGS_TOOLS: ToolName[] = ["search_logs", "get_k8s_state", "get_k8s_events"];

/** Runs one tool against the simulator. Unknown tools and bad arguments return an error object, never throw. */
export function runTool(sim: Simulator, name: string, rawArgs: unknown): unknown {
  if (!(name in TOOL_SPECS)) return { error: `unknown tool "${name}"` };
  const spec = TOOL_SPECS[name as ToolName];
  const parsed = spec.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    return { error: `invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}` };
  }
  const args = parsed.data as never;
  switch (name as ToolName) {
    case "query_metrics":
      return sim.queryMetrics(args);
    case "list_recent_changes":
      return sim.listChanges(args);
    case "search_logs":
      return sim.searchLogs(args);
    case "get_k8s_state":
      return sim.k8sState(args);
    case "get_k8s_events":
      return sim.k8sEvents(args);
  }
}

/** LangChain tool objects for binding to a chat model. */
export function buildTools(sim: Simulator, names: ToolName[]) {
  return names.map((name) =>
    tool(async (args: unknown) => JSON.stringify(runTool(sim, name, args)), {
      name,
      description: TOOL_SPECS[name].description,
      schema: TOOL_SPECS[name].schema,
    }),
  );
}
