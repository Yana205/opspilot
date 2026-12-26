import { log, repeatLogs } from "../helpers";
import type { Scenario } from "../types";

/**
 * Root cause: a marketing campaign more than doubles traffic while the HPA is
 * capped at maxReplicas 4, so the fleet saturates on CPU. The checkout-api
 * deploy six hours earlier is a red herring, and the database is healthy.
 */
export const checkoutLatency: Scenario = {
  id: "checkout-latency",
  title: "p99 latency spike on checkout-api",
  blurb: "Checkout is slow and timing out. Is it the deploy, the database, or something else?",
  category: "Latency",
  firedAt: "2026-03-14T10:42:00Z",
  alert: {
    id: "ALR-20418",
    title: "p99 latency above SLO on checkout-api",
    service: "checkout-api",
    namespace: "shop",
    environment: "prod (synthetic)",
    source: "synthetic monitor",
    condition: "p99_latency_ms > 1000 for 10m (current 2580 ms, SLO 500 ms)",
    description: "Checkout requests are slow and a share of them time out. The alert has been firing for 10 minutes.",
    labels: { team: "payments", tier: "1", region: "eu-west-1" },
  },
  services: [
    {
      name: "checkout-api",
      kind: "deployment",
      namespace: "shop",
      description: "Handles cart checkout. Stateless HTTP service behind the edge load balancer.",
      dependsOn: ["inventory-db", "payments-gateway"],
      metrics: {
        p99_latency_ms: { unit: "ms", baseline: 210, noise: 0.06, incident: { start: -38, ramp: 12, to: 2600 }, recoveredTo: 235 },
        p50_latency_ms: { unit: "ms", baseline: 82, noise: 0.05, incident: { start: -38, ramp: 12, to: 430 }, recoveredTo: 88 },
        request_rate_rps: { unit: "rps", baseline: 420, noise: 0.04, incident: { start: -45, ramp: 9, to: 985 }, recoversWhen: () => false },
        error_rate_pct: { unit: "%", baseline: 0.2, noise: 0.2, incident: { start: -34, ramp: 10, to: 1.9 } },
        cpu_utilization_pct: { unit: "%", baseline: 47, noise: 0.03, incident: { start: -44, ramp: 9, to: 97 }, recoveredTo: 55 },
        replicas: { unit: "pods", baseline: 4, noise: 0, integer: true, recoveredTo: (applied) => applied.find((a) => a.action === "scale_workload")?.replicas ?? 4 },
      },
    },
    {
      name: "inventory-db",
      kind: "database",
      namespace: "shop",
      description: "PostgreSQL primary used by checkout-api for stock reservations.",
      metrics: {
        query_latency_ms: { unit: "ms", baseline: 12, noise: 0.08 },
        connections_active: { unit: "connections", baseline: 58, noise: 0.05, incident: { start: -45, ramp: 9, to: 86 }, integer: true, recoversWhen: () => false },
        cpu_utilization_pct: { unit: "%", baseline: 29, noise: 0.05, incident: { start: -45, ramp: 9, to: 41 }, recoversWhen: () => false },
      },
    },
    {
      name: "payments-gateway",
      kind: "deployment",
      namespace: "shop",
      description: "Talks to the payment service provider. Called by checkout-api.",
      metrics: {
        p99_latency_ms: { unit: "ms", baseline: 340, noise: 0.05 },
        error_rate_pct: { unit: "%", baseline: 0.1, noise: 0.2 },
      },
    },
  ],
  logs: [
    ...repeatLogs({
      service: "checkout-api",
      level: "INFO",
      from: -90,
      to: 0,
      every: 7,
      messages: ["POST /checkout 200 in 198ms", "POST /checkout 200 in 224ms", "GET /checkout/summary 200 in 61ms"],
    }),
    ...repeatLogs({
      service: "checkout-api",
      level: "WARN",
      from: -36,
      to: 0,
      every: 3,
      messages: [
        "request queue saturated: 212 pending, worker pool 32/32 busy",
        "request queue saturated: 187 pending, worker pool 32/32 busy",
        "event loop lag 840ms, shedding low priority work",
      ],
    }),
    ...repeatLogs({
      service: "checkout-api",
      level: "ERROR",
      from: -33,
      to: 0,
      every: 2.5,
      messages: [
        "request timed out after 3000ms while queued: POST /checkout",
        "request timed out after 3000ms while queued: POST /checkout (client aborted)",
      ],
    }),
    log(-371, "checkout-api", "INFO", "started checkout-api v5.12.3"),
    ...repeatLogs({
      service: "inventory-db",
      level: "INFO",
      from: -90,
      to: 0,
      every: 15,
      messages: ["checkpoint complete: wrote 412 buffers", "autovacuum: table reservations, 0 dead tuples removed"],
    }),
    ...repeatLogs({
      service: "checkout-api",
      level: "INFO",
      from: 3,
      to: 12,
      every: 3,
      messages: ["POST /checkout 200 in 205ms", "request queue drained: 0 pending"],
      afterFix: true,
    }),
  ],
  changes: [
    { t: -12960, service: "checkout-api", kind: "config", description: "HPA maxReplicas lowered from 12 to 4 (quarterly cost cap)", author: "platform-bot" },
    { t: -371, service: "checkout-api", kind: "deploy", version: "v5.12.3", previous_version: "v5.12.2", description: "Update checkout page copy strings", author: "ci" },
    { t: -46, service: "marketing-site", kind: "deploy", version: "v88", previous_version: "v87", description: "Launch spring sale campaign banner and email blast", author: "ci" },
  ],
  k8s: ({ applied, recovered }) => {
    const replicas = applied.find((a) => a.action === "scale_workload" && a.target === "checkout-api")?.replicas ?? 4;
    return [
      {
        target: "checkout-api",
        kind: "Deployment",
        namespace: "shop",
        spec: { image: "checkout-api:v5.12.3", replicas, resources: { cpu_limit: "1000m", memory_limit: "1Gi" } },
        hpa: recovered
          ? { min_replicas: 2, max_replicas: replicas, current_replicas: replicas, desired_replicas: replicas, target_cpu_pct: 60, current_cpu_pct: 55, condition: "ScalingActive" }
          : {
              min_replicas: 2,
              max_replicas: 4,
              current_replicas: 4,
              desired_replicas: 9,
              target_cpu_pct: 60,
              current_cpu_pct: 97,
              condition: "ScalingLimited: the desired replica count is more than the maximum replica count",
            },
        pods: Array.from({ length: Math.min(replicas, 6) }, (_, i) => ({
          name: `checkout-api-6d5f9c-${["x2kq", "p8wn", "m4vt", "r7ja", "c9de", "h3lb"][i]}`,
          status: "Running",
          ready: "1/1",
          restarts: 0,
          age: i < 4 ? "6h11m" : "9m",
          version: "v5.12.3",
          notes: recovered ? "cpu 54% of limit" : "cpu 97% of limit (throttled)",
        })),
      },
      {
        target: "inventory-db",
        kind: "StatefulSet",
        namespace: "shop",
        spec: { image: "postgres:16", replicas: 1 },
        pods: [{ name: "inventory-db-0", status: "Running", ready: "1/1", restarts: 0, age: "41d" }],
      },
    ];
  },
  events: [
    { t: -40, target: "checkout-api", type: "Normal", reason: "SuccessfulRescale", message: "HorizontalPodAutoscaler checkout-api: New size: 4; reason: cpu resource utilization above target" },
    { t: -37, target: "checkout-api", type: "Warning", reason: "ScalingLimited", message: "HorizontalPodAutoscaler checkout-api: desired replica count 9 is more than the maximum replica count 4" },
    { t: -20, target: "checkout-api", type: "Warning", reason: "ScalingLimited", message: "HorizontalPodAutoscaler checkout-api: desired replica count 9 is more than the maximum replica count 4" },
    { t: 2, target: "checkout-api", type: "Normal", reason: "SuccessfulRescale", message: "Scaled up deployment checkout-api: new pods are Ready", afterFix: true },
  ],
  health: [
    { service: "checkout-api", metric: "p99_latency_ms", op: "<", threshold: 500, label: "p99 latency under the 500 ms SLO" },
    { service: "checkout-api", metric: "cpu_utilization_pct", op: "<", threshold: 80, label: "CPU utilization under 80%" },
  ],
  truth: {
    rootCause:
      "A marketing campaign more than doubled traffic to checkout-api while its HPA was capped at maxReplicas 4, so the pods saturated on CPU and requests queued until they timed out.",
    keywordGroups: [
      ["hpa", "maxreplicas", "max replicas", "maximum replica", "autoscal", "scaling limit", "capped"],
      ["traffic", "request rate", "load", "campaign", "surge", "rps"],
    ],
    signalEvidence: [
      { tool: "get_k8s_state", where: { target: "checkout-api" } },
      { tool: "get_k8s_events", where: { target: "checkout-api" } },
      { tool: "query_metrics", where: { service: "checkout-api", metric: "request_rate_rps" } },
      { tool: "query_metrics", where: { service: "checkout-api", metric: "cpu_utilization_pct" } },
    ],
    fixes: [[{ action: "scale_workload", target: "checkout-api", replicas: 8 }]],
    optimalToolCalls: 5,
    expectedRunbook: "hpa-capacity-saturation",
    expectedSeverity: ["SEV1", "SEV2"],
  },
  mock: {
    triage: {
      severity: "SEV2",
      category: "latency",
      affected_service: "checkout-api",
      blast_radius: "All checkout traffic. Revenue path, tier 1 service.",
      customer_impact: "Customers see slow checkouts and a share of requests time out.",
      signals: ["p99 latency 2580 ms against a 500 ms SLO", "alert firing for 10 minutes", "timeouts reported on POST /checkout"],
      initial_questions: ["Did traffic change?", "Was there a recent deploy?", "Is a dependency such as inventory-db slow?"],
    },
    supervisor: [
      {
        next: "investigate",
        investigators: ["metrics", "logs"],
        focus: "Compare latency against traffic, CPU and dependency latency. Check pod and autoscaler state for checkout-api.",
        hypothesis: "Unknown. Candidates: bad deploy, slow dependency, or capacity.",
        confidence: 0.2,
        reasoning: "A latency alert alone does not say whether this is code, a dependency or capacity, so both investigators run in parallel.",
      },
      {
        next: "remediate",
        investigators: [],
        focus: "Find the capacity runbook and plan a scale up.",
        hypothesis: "Traffic more than doubled after the campaign launch and the HPA is capped at 4 replicas, so checkout-api is CPU saturated.",
        confidence: 0.9,
        reasoning: "Metrics and cluster state agree, the database is healthy and the only deploy does not line up with onset. No further investigation is needed.",
      },
    ],
    metrics_investigator: [
      {
        turns: [
          [
            { tool: "query_metrics", args: { service: "checkout-api", metric: "p99_latency_ms", window_minutes: 60 } },
            { tool: "query_metrics", args: { service: "checkout-api", metric: "request_rate_rps", window_minutes: 60 } },
            { tool: "query_metrics", args: { service: "checkout-api", metric: "cpu_utilization_pct", window_minutes: 60 } },
          ],
          [
            { tool: "query_metrics", args: { service: "inventory-db", metric: "query_latency_ms", window_minutes: 60 } },
            { tool: "list_recent_changes", args: { since_minutes: 1440 } },
          ],
        ],
        summary:
          "p99 latency on checkout-api climbed from about 210 ms to about 2600 ms, starting near 10:04 [M1]. Request rate started rising a few minutes earlier, around 09:57, and more than doubled from roughly 420 to 980 rps [M2]. CPU utilization followed traffic and is pinned near 97% [M3]. inventory-db query latency stayed flat at about 12 ms, so the database is not the bottleneck [M4]. The checkout-api deploy (v5.12.3) happened six hours before onset and does not line up; the change that does line up is the marketing-site campaign launch at 09:56 [M5]. Hypothesis: a traffic surge is saturating a fleet that is not scaling out.",
      },
    ],
    logs_investigator: [
      {
        turns: [
          [
            { tool: "search_logs", args: { service: "checkout-api", level: "ERROR", limit: 10 } },
            { tool: "get_k8s_state", args: { target: "checkout-api" } },
          ],
          [
            { tool: "get_k8s_events", args: { target: "checkout-api" } },
            { tool: "search_logs", args: { service: "checkout-api", query: "queue", limit: 8 } },
          ],
        ],
        summary:
          "Errors on checkout-api are requests timing out after 3000 ms while queued, with no database or dependency errors [L1]. Warnings show the worker pool fully busy and a growing request queue [L4]. All 4 pods are Running with zero restarts and CPU at 97% of limit, so this is saturation, not crashing [L2]. The autoscaler reports ScalingLimited: it wants 9 replicas but maxReplicas is 4 [L2][L3].",
      },
    ],
    runbook: {
      runbook_id: "hpa-capacity-saturation",
      matches: true,
      why: "The service is CPU saturated under a traffic surge and the HPA reports ScalingLimited at its maximum.",
      steps: [
        "Confirm the HPA is at maxReplicas and desired replicas is higher.",
        "Check that dependencies have headroom for more replicas.",
        "Raise the replica ceiling and scale out to at least the desired count.",
        "Watch p99 latency and CPU for 10 minutes.",
      ],
      cautions: ["More replicas means more database connections: check inventory-db headroom first."],
    },
    plan: {
      summary: "Scale checkout-api from 4 to 10 replicas so the fleet can absorb the campaign traffic.",
      actions: [
        {
          action: "scale_workload",
          target: "checkout-api",
          replicas: 10,
          reason: "HPA wants 9 replicas but is capped at 4. Ten gives one replica of headroom.",
        },
      ],
      risk: "low",
      expected_effect: "CPU per pod drops to roughly 50 to 60% and p99 latency returns under the 500 ms SLO within about 5 minutes.",
      rollback_plan: "Scale back to 4 replicas. The change is additive and does not touch code or data.",
      evidence_ids: ["M2", "M3", "L2", "L3"],
    },
    reports: [
      {
        title: "Checkout latency: traffic surge with autoscaler capped at 4 replicas",
        summary:
          "checkout-api p99 latency rose to about 2.6 s because a marketing campaign more than doubled traffic while the HPA could not scale past 4 replicas. Scaling to 10 replicas restored latency.",
        severity: "SEV2",
        root_cause: {
          statement:
            "Traffic to checkout-api more than doubled after the spring sale campaign launched, and the HPA was capped at maxReplicas 4, so the pods saturated on CPU and requests queued until they timed out.",
          evidence_ids: ["M2", "M3", "M5", "L2", "L3"],
        },
        timeline: [
          { time: "09:56", event: "marketing-site v88 ships the spring sale campaign.", evidence_ids: ["M5"] },
          { time: "09:57", event: "Request rate on checkout-api starts rising from about 420 rps toward 980 rps.", evidence_ids: ["M2"] },
          { time: "10:04", event: "p99 latency starts climbing; CPU reaches about 97%.", evidence_ids: ["M1", "M3"] },
          { time: "10:05", event: "HPA reports ScalingLimited: desired 9 replicas, maximum 4.", evidence_ids: ["L3"] },
          { time: "10:09", event: "First queued requests time out after 3000 ms.", evidence_ids: ["L1"] },
          { time: "10:42", event: "Alert fires. Scale up to 10 replicas approved and executed.", evidence_ids: ["H1", "X1"] },
          { time: "10:54", event: "p99 latency and CPU are back within thresholds.", evidence_ids: ["V1"] },
        ],
        actions_taken: ["Scaled checkout-api from 4 to 10 replicas after human approval."],
        resolution_status: "resolved",
        follow_ups: [
          "Review the HPA maxReplicas cost cap for tier 1 services.",
          "Have marketing announce campaign launches so capacity can be pre-scaled.",
          "Add an alert on the HPA ScalingLimited condition.",
        ],
      },
    ],
  },
};
