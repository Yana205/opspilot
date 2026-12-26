import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { buildServer } from "../mcp/server";

async function connect() {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([buildServer().connect(serverSide), client.connect(clientSide)]);
  return client;
}

const text = (result: unknown) => JSON.parse((result as { content: { text: string }[] }).content[0].text);

describe("MCP server", () => {
  it("lists the observability tools and nothing that can change state", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["get_k8s_events", "get_k8s_state", "list_incidents", "list_recent_changes", "query_metrics", "search_logs"]);
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
    expect(tools.find((t) => t.name === "query_metrics")!.inputSchema.required).toEqual(expect.arrayContaining(["scenario", "service", "metric"]));
  });

  it("answers a tool call with simulator data", async () => {
    const client = await connect();
    const incidents = text(await client.callTool({ name: "list_incidents", arguments: {} }));
    expect(incidents).toHaveLength(5);
    const result = await client.callTool({ name: "search_logs", arguments: { scenario: "deploy-5xx", service: "orders-api", level: "ERROR", limit: 3 } });
    expect(result.isError).toBeFalsy();
    expect(text(result).lines).toHaveLength(3);
    expect(JSON.stringify(text(result))).toContain("v3.8.0");
  });

  it("reports unknown scenarios as tool errors", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "get_k8s_state", arguments: { scenario: "nope", target: "x" } });
    expect(result.isError).toBe(true);
  });
});
