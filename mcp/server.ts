/**
 * OpsPilot MCP server (stdio).
 *
 * Exposes the same read-only observability tools the LangGraph agents use, so
 * an MCP client such as Claude Code can investigate a synthetic incident by
 * hand. One extra argument, `scenario`, selects which incident's data to read.
 *
 * There is deliberately no remediation tool here: changing the (simulated)
 * environment only happens inside the graph, behind the approval interrupt.
 *
 *   npm run mcp
 *
 * stdout carries the protocol, so nothing else may be written to it.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { SCENARIOS, getScenario } from "../src/lib/sim/scenarios";
import { Simulator } from "../src/lib/sim/simulator";
import { TOOL_SPECS, runTool, type ToolName } from "../src/lib/tools/observability";

const scenarioIds = SCENARIOS.map((s) => s.id);
const scenarioArg = z.string().describe(`Incident scenario id. One of: ${scenarioIds.join(", ")}`);

export function buildServer(): McpServer {
  const server = new McpServer({ name: "opspilot-observability", version: "0.1.0" });

  server.registerTool(
    "list_incidents",
    {
      title: "List synthetic incidents",
      description: "List the synthetic incident scenarios with their alert and the services and metrics that can be queried. Call this first.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => ({
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            SCENARIOS.map((s) => ({ scenario: s.id, alert: s.alert, catalog: new Simulator(s).catalog() })),
            null,
            2,
          ),
        },
      ],
    }),
  );

  for (const name of Object.keys(TOOL_SPECS) as ToolName[]) {
    const spec = TOOL_SPECS[name];
    server.registerTool(
      name,
      {
        title: name,
        description: `${spec.description} Data is synthetic and comes from the OpsPilot simulator.`,
        inputSchema: { scenario: scenarioArg, ...spec.schema.shape },
        annotations: { readOnlyHint: true },
      },
      async (args: Record<string, unknown>) => {
        const { scenario: id, ...rest } = args;
        const scenario = getScenario(String(id));
        const result = scenario ? runTool(new Simulator(scenario), name, rest) : { error: `unknown scenario "${String(id)}". Known: ${scenarioIds.join(", ")}` };
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
          isError: Boolean(result && typeof result === "object" && "error" in result),
        };
      },
    );
  }
  return server;
}

async function main() {
  await buildServer().connect(new StdioServerTransport());
  console.error("opspilot-observability MCP server ready on stdio");
}

if (process.argv[1]?.includes("mcp/server")) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
