import client from "prom-client";

/**
 * Prometheus metrics for the app itself. The registry lives on globalThis so
 * Next.js dev reloads and multiple route bundles share one set of series.
 */
function build() {
  const registry = new client.Registry();
  registry.setDefaultLabels({ app: "opspilot" });
  client.collectDefaultMetrics({ register: registry, prefix: "opspilot_" });
  return {
    registry,
    runsTotal: new client.Counter({
      name: "opspilot_runs_total",
      help: "Incident runs by provider and outcome",
      labelNames: ["provider", "outcome"] as const,
      registers: [registry],
    }),
    runsInFlight: new client.Gauge({ name: "opspilot_runs_in_flight", help: "Runs currently streaming", registers: [registry] }),
    runDuration: new client.Histogram({
      name: "opspilot_run_duration_seconds",
      help: "Wall time of one streamed segment of a run (start to pause, or resume to end)",
      labelNames: ["provider", "phase"] as const,
      buckets: [0.5, 1, 2, 5, 10, 20, 40, 80, 160, 300],
      registers: [registry],
    }),
    nodeDuration: new client.Histogram({
      name: "opspilot_node_duration_seconds",
      help: "Wall time per graph node",
      labelNames: ["node"] as const,
      buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 40, 80],
      registers: [registry],
    }),
    llmCalls: new client.Counter({
      name: "opspilot_llm_calls_total",
      help: "Model calls by provider, model and agent",
      labelNames: ["provider", "model", "agent"] as const,
      registers: [registry],
    }),
    llmTokens: new client.Counter({
      name: "opspilot_llm_tokens_total",
      help: "Tokens by provider and direction",
      labelNames: ["provider", "direction"] as const,
      registers: [registry],
    }),
    llmRetries: new client.Counter({
      name: "opspilot_llm_retries_total",
      help: "Model call retries by provider and reason",
      labelNames: ["provider", "reason"] as const,
      registers: [registry],
    }),
    toolCalls: new client.Counter({
      name: "opspilot_tool_calls_total",
      help: "Tool calls by tool name",
      labelNames: ["tool"] as const,
      registers: [registry],
    }),
    approvals: new client.Counter({
      name: "opspilot_approvals_total",
      help: "Human approval decisions",
      labelNames: ["decision"] as const,
      registers: [registry],
    }),
    blockedActions: new client.Counter({
      name: "opspilot_blocked_actions_total",
      help: "Remediation actions refused by the allowlist",
      registers: [registry],
    }),
    errors: new client.Counter({
      name: "opspilot_errors_total",
      help: "Errors by stage",
      labelNames: ["stage"] as const,
      registers: [registry],
    }),
  };
}

type Metrics = ReturnType<typeof build>;
const store = globalThis as unknown as { __opspilotMetrics?: Metrics };

export function metrics(): Metrics {
  if (!store.__opspilotMetrics) store.__opspilotMetrics = build();
  return store.__opspilotMetrics;
}
