import { log, repeatLogs } from "../helpers";
import type { Scenario } from "../types";

/**
 * Root cause: a new embeddings index (1.9 GiB) is loaded into memory at startup
 * and no longer fits in the 1Gi container limit, so new pods are OOMKilled.
 * The service deploy three days ago is a red herring.
 */
export const crashloop: Scenario = {
  id: "crashloop",
  title: "CrashLoopBackOff on recommendation-svc",
  blurb: "Pods restart in a loop with no recent code deploy. Something else changed.",
  category: "Crash",
  firedAt: "2026-03-18T14:08:00Z",
  alert: {
    id: "ALR-20671",
    title: "Pods in CrashLoopBackOff: recommendation-svc",
    service: "recommendation-svc",
    namespace: "discovery",
    environment: "prod (synthetic)",
    source: "synthetic monitor",
    condition: "kube_pod_container_status_waiting_reason{reason=CrashLoopBackOff} > 0 for 10m (2 of 3 pods)",
    description: "Two of three recommendation-svc pods are crash looping. Product pages fall back to non-personalised results.",
    labels: { team: "discovery", tier: "2", region: "eu-west-1" },
  },
  services: [
    {
      name: "recommendation-svc",
      kind: "deployment",
      namespace: "discovery",
      description: "Serves product recommendations. Loads the current embeddings index into memory at startup.",
      dependsOn: ["reco-index", "feature-store"],
      metrics: {
        memory_working_set_mb: {
          unit: "MiB",
          baseline: 640,
          noise: 0.02,
          incident: { start: -24, ramp: 3, to: 1012 },
          recoveredTo: (applied) => (applied.some((a) => a.action === "set_memory_limit") ? 2340 : 640),
        },
        container_restarts_total: { unit: "restarts", baseline: 0, noise: 0, incident: { start: -24, ramp: 24, to: 13 }, integer: true, recoveredTo: 13 },
        available_replicas: { unit: "pods", baseline: 3, noise: 0, incident: { start: -23, ramp: 2, to: 1 }, integer: true },
        request_success_rate_pct: { unit: "%", baseline: 99.9, noise: 0.0005, incident: { start: -23, ramp: 4, to: 71 } },
        cpu_utilization_pct: { unit: "%", baseline: 31, noise: 0.06 },
      },
    },
    {
      name: "reco-index",
      kind: "job",
      namespace: "ml",
      description: "Pointer to the current embeddings index artifact, published by the ml-pipeline batch job.",
      metrics: {
        index_size_gib: {
          unit: "GiB",
          baseline: 0.6,
          noise: 0,
          incident: { start: -26, ramp: 0.01, to: 1.9 },
          recoversWhen: (a) => a.some((x) => x.action === "rollback_deploy"),
        },
      },
    },
    {
      name: "feature-store",
      kind: "deployment",
      namespace: "ml",
      description: "Online feature lookups for recommendation-svc.",
      metrics: {
        p99_latency_ms: { unit: "ms", baseline: 165, noise: 0.08 },
        error_rate_pct: { unit: "%", baseline: 0.1, noise: 0.2 },
      },
    },
  ],
  logs: [
    log(-4320, "recommendation-svc", "INFO", "started recommendation-svc v1.18.0"),
    log(-4319, "recommendation-svc", "INFO", "loading embeddings index v6 from s3://ml-artifacts/reco/index-v6 (size 0.6 GiB)"),
    log(-4318, "recommendation-svc", "INFO", "index v6 loaded in 8.2s, serving"),
    ...repeatLogs({
      service: "recommendation-svc",
      level: "WARN",
      from: -120,
      to: 0,
      every: 17,
      messages: ["feature store latency 180ms above 150ms budget, using cached features"],
    }),
    ...repeatLogs({
      service: "recommendation-svc",
      level: "INFO",
      from: -24,
      to: 0,
      every: 4,
      messages: ["started recommendation-svc v1.18.0", "loading embeddings index v7 from s3://ml-artifacts/reco/index-v7 (size 1.9 GiB)"],
    }),
    ...repeatLogs({
      service: "recommendation-svc",
      level: "ERROR",
      from: -22,
      to: 0,
      every: 4,
      messages: ["readiness probe failed: index not loaded", "container terminated before index load completed (signal: killed)"],
    }),
    log(-25, "recommendation-svc", "INFO", "index pointer changed: reco/index-current now v7, pods will load it on next start"),
    ...repeatLogs({ service: "feature-store", level: "INFO", from: -120, to: 0, every: 25, messages: ["compaction finished in 3.1s"] }),
    log(3, "recommendation-svc", "INFO", "index loaded, serving", true),
    log(4, "recommendation-svc", "INFO", "readiness probe passed on 3/3 pods", true),
  ],
  changes: [
    { t: -4320, service: "recommendation-svc", kind: "deploy", version: "v1.18.0", previous_version: "v1.17.4", description: "Add category diversity re-ranker", author: "ci" },
    { t: -1500, service: "feature-store", kind: "config", description: "Raise compaction interval to 30m", author: "ml-platform" },
    {
      t: -26,
      service: "reco-index",
      kind: "artifact",
      version: "v7",
      previous_version: "v6",
      description: "ml-pipeline published embeddings index v7 (1.9 GiB, was 0.6 GiB) and moved pointer reco/index-current to v7",
      author: "job/ml-pipeline",
    },
  ],
  k8s: ({ applied, recovered }) => {
    const limit = applied.find((a) => a.action === "set_memory_limit")?.memory_limit ?? "1Gi";
    return [
      {
        target: "recommendation-svc",
        kind: "Deployment",
        namespace: "discovery",
        spec: { image: "recommendation-svc:v1.18.0", replicas: 3, resources: { memory_request: "768Mi", memory_limit: limit, cpu_limit: "1000m" } },
        pods: recovered
          ? ["q8rt", "w3np", "j6ks"].map((s) => ({
              name: `recommendation-svc-84b5-${s}`,
              status: "Running",
              ready: "1/1",
              restarts: 0,
              age: "9m",
              version: "v1.18.0",
            }))
          : [
              {
                name: "recommendation-svc-7d9c-f4hx",
                status: "CrashLoopBackOff",
                ready: "0/1",
                restarts: 7,
                age: "24m",
                version: "v1.18.0",
                last_state: "Terminated: reason OOMKilled, exit code 137",
              },
              {
                name: "recommendation-svc-7d9c-l2bn",
                status: "CrashLoopBackOff",
                ready: "0/1",
                restarts: 6,
                age: "21m",
                version: "v1.18.0",
                last_state: "Terminated: reason OOMKilled, exit code 137",
              },
              {
                name: "recommendation-svc-7d9c-v8ma",
                status: "Running",
                ready: "1/1",
                restarts: 0,
                age: "3d",
                version: "v1.18.0",
                notes: "has not restarted since the index pointer moved: still serving index v6",
              },
            ],
      },
      {
        target: "feature-store",
        kind: "Deployment",
        namespace: "ml",
        spec: { image: "feature-store:v0.31.2", replicas: 3 },
        pods: ["a", "b", "c"].map((s) => ({ name: `feature-store-55d-${s}`, status: "Running", ready: "1/1", restarts: 0, age: "8d" })),
      },
    ];
  },
  events: [
    { t: -24, target: "recommendation-svc", type: "Normal", reason: "Killing", message: "Pod recommendation-svc-7d9c-f4hx rescheduled after node maintenance drain" },
    { t: -23, target: "recommendation-svc", type: "Warning", reason: "OOMKilling", message: "Memory cgroup out of memory: container recommendation-svc exceeded its memory limit (1Gi)" },
    { t: -21, target: "recommendation-svc", type: "Warning", reason: "BackOff", message: "Back-off restarting failed container recommendation-svc in pod recommendation-svc-7d9c-f4hx" },
    { t: -9, target: "recommendation-svc", type: "Warning", reason: "OOMKilling", message: "Memory cgroup out of memory: container recommendation-svc exceeded its memory limit (1Gi)" },
    { t: -6, target: "recommendation-svc", type: "Warning", reason: "BackOff", message: "Back-off restarting failed container recommendation-svc in pod recommendation-svc-7d9c-l2bn" },
    { t: 3, target: "recommendation-svc", type: "Normal", reason: "Started", message: "All 3 pods of recommendation-svc are Ready", afterFix: true },
  ],
  health: [
    { service: "recommendation-svc", metric: "available_replicas", op: ">", threshold: 2, label: "All 3 replicas available" },
    { service: "recommendation-svc", metric: "request_success_rate_pct", op: ">", threshold: 99, label: "Request success rate above 99%" },
  ],
  truth: {
    rootCause:
      "The ml-pipeline published embeddings index v7 (1.9 GiB, up from 0.6 GiB). recommendation-svc loads the index into memory at startup and its container limit is 1Gi, so every restarted pod is OOMKilled before it becomes ready.",
    keywordGroups: [
      ["oom", "memory limit", "out of memory", "1gi", "1 gi"],
      ["index", "v7", "embedding"],
    ],
    signalEvidence: [
      { tool: "get_k8s_state", where: { target: "recommendation-svc" } },
      { tool: "get_k8s_events", where: {} },
      { tool: "search_logs", where: { service: "recommendation-svc" } },
      { tool: "list_recent_changes", where: {} },
      { tool: "query_metrics", where: { service: "reco-index" } },
    ],
    fixes: [
      [{ action: "set_memory_limit", target: "recommendation-svc", memory_limit: "2560Mi" }],
      [{ action: "rollback_deploy", target: "reco-index", to_version: "v6" }],
    ],
    optimalToolCalls: 4,
    expectedRunbook: "crashloop-oomkilled",
    expectedSeverity: ["SEV2", "SEV3"],
  },
  mock: {
    triage: {
      severity: "SEV2",
      category: "crash",
      affected_service: "recommendation-svc",
      blast_radius: "2 of 3 pods are down. Product pages fall back to non-personalised results; one healthy pod carries all traffic.",
      customer_impact: "Degraded: recommendations are generic or missing. Checkout is not affected.",
      signals: ["CrashLoopBackOff on 2 of 3 pods", "firing for 10 minutes", "fallback path is active"],
      initial_questions: ["Why does the container exit?", "Was there a recent deploy or config change?", "Why is one pod still healthy?"],
    },
    supervisor: [
      {
        next: "investigate",
        investigators: ["metrics", "logs"],
        focus: "Find the container exit reason from pod state and events. Check memory and restart metrics for onset.",
        hypothesis: "Unknown. Candidates: bad deploy, missing config, resource limit.",
        confidence: 0.2,
        reasoning: "A crash loop needs the exit reason first, which lives in pod state and logs. Metrics give the onset time.",
      },
      {
        next: "investigate",
        investigators: ["metrics"],
        focus: "Pods are OOMKilled while loading index v7. Find what changed about the index and when: check recent changes and the reco-index size metric.",
        hypothesis: "Containers are OOMKilled at startup while loading a larger embeddings index.",
        confidence: 0.6,
        reasoning: "The exit reason is known but not why memory use changed with no service deploy. One more targeted look at change history closes the gap.",
      },
      {
        next: "remediate",
        investigators: [],
        focus: "Find the OOM runbook and plan a memory limit increase.",
        hypothesis: "Index v7 (1.9 GiB) no longer fits in the 1Gi container limit, so restarted pods are OOMKilled during index load.",
        confidence: 0.93,
        reasoning: "The index publish at 13:42 lines up with onset and its size explains the OOM kills. The healthy pod still serves v6 because it has not restarted.",
      },
    ],
    metrics_investigator: [
      {
        turns: [
          [
            { tool: "query_metrics", args: { service: "recommendation-svc", metric: "memory_working_set_mb", window_minutes: 60 } },
            { tool: "query_metrics", args: { service: "recommendation-svc", metric: "container_restarts_total", window_minutes: 60 } },
            { tool: "query_metrics", args: { service: "recommendation-svc", metric: "available_replicas", window_minutes: 60 } },
          ],
        ],
        summary:
          "Memory working set on recommendation-svc jumped from about 640 MiB to about 1010 MiB at 13:44 and sits just under the 1Gi limit [M1]. Restarts climb steadily from the same minute [M2] and available replicas fell from 3 to 1 [M3]. The pattern is consistent with containers hitting a memory ceiling, but metrics alone do not show what changed.",
      },
      {
        turns: [
          [
            { tool: "list_recent_changes", args: { since_minutes: 4500 } },
            { tool: "query_metrics", args: { service: "reco-index", metric: "index_size_gib", window_minutes: 60 } },
          ],
        ],
        summary:
          "The only change near onset is the ml-pipeline publishing embeddings index v7 and moving the reco/index-current pointer at 13:42 [M4]. The index grew from 0.6 GiB to 1.9 GiB at that moment [M5]. The recommendation-svc deploy v1.18.0 was 3 days ago and the feature-store config change about a day ago; neither lines up [M4]. A 1.9 GiB index cannot fit in a 1Gi container.",
      },
    ],
    logs_investigator: [
      {
        turns: [
          [
            { tool: "get_k8s_state", args: { target: "recommendation-svc" } },
            { tool: "get_k8s_events", args: { target: "recommendation-svc" } },
          ],
          [{ tool: "search_logs", args: { service: "recommendation-svc", query: "index", limit: 12 } }],
        ],
        summary:
          "Two pods are in CrashLoopBackOff with last state OOMKilled (exit code 137); the container memory limit is 1Gi [L1]. Events show repeated OOM kills against that limit [L2]. Each restart logs loading embeddings index v7 (1.9 GiB) and is killed before the load completes; the previous index v6 was 0.6 GiB [L3]. The one healthy pod is 3 days old and still serves v6 because it has not restarted [L1].",
      },
    ],
    runbook: {
      runbook_id: "crashloop-oomkilled",
      matches: true,
      why: "Pods are in CrashLoopBackOff with last state OOMKilled and a known reason for higher memory use.",
      steps: [
        "Confirm last state OOMKilled and the container memory limit.",
        "Identify what raised memory use (here the larger index).",
        "Raise the memory limit above the new working set with headroom, or roll back the artifact.",
        "Confirm all replicas become Ready.",
      ],
      cautions: ["Check node allocatable memory before raising limits.", "Do not delete the one healthy pod: it is serving all traffic."],
    },
    plan: {
      summary: "Raise the recommendation-svc memory limit from 1Gi to 3Gi so index v7 fits with headroom.",
      actions: [
        {
          action: "set_memory_limit",
          target: "recommendation-svc",
          memory_limit: "3Gi",
          reason: "Index v7 is 1.9 GiB plus about 0.4 GiB of process baseline. 3Gi leaves headroom.",
        },
      ],
      risk: "medium",
      expected_effect: "New pods finish loading index v7 and become Ready; available replicas return to 3.",
      rollback_plan: "Roll the reco-index pointer back to v6 and restore the 1Gi limit.",
      evidence_ids: ["L1", "L3", "M4", "M5"],
    },
    reports: [
      {
        title: "recommendation-svc crash loop: index v7 does not fit in the 1Gi memory limit",
        summary:
          "A new 1.9 GiB embeddings index was published and restarted pods were OOMKilled while loading it into a 1Gi container. Raising the limit to 3Gi brought all replicas back.",
        severity: "SEV2",
        root_cause: {
          statement:
            "ml-pipeline published embeddings index v7 at 1.9 GiB (v6 was 0.6 GiB). recommendation-svc loads the index into memory at startup and its container memory limit was 1Gi, so each restarted pod was OOMKilled before becoming ready.",
          evidence_ids: ["M4", "M5", "L1", "L2", "L3"],
        },
        timeline: [
          { time: "13:42", event: "ml-pipeline publishes index v7 (1.9 GiB) and moves the reco/index-current pointer.", evidence_ids: ["M4", "M5"] },
          { time: "13:44", event: "A rescheduled pod loads v7, hits the 1Gi limit and is OOMKilled. Restarts begin.", evidence_ids: ["M1", "M2", "L2"] },
          { time: "13:47", event: "Available replicas drop to 1; the remaining pod still serves index v6.", evidence_ids: ["M3", "L1"] },
          { time: "14:08", event: "Alert fires. Memory limit increase to 3Gi approved and executed.", evidence_ids: ["H1", "X1"] },
          { time: "14:20", event: "All 3 replicas available and success rate above 99%.", evidence_ids: ["V1"] },
        ],
        actions_taken: ["Raised the recommendation-svc memory limit from 1Gi to 3Gi after human approval."],
        resolution_status: "resolved",
        follow_ups: [
          "Add an index size check to ml-pipeline that compares against consumer memory limits before moving the pointer.",
          "Load the index with memory mapping instead of fully in RAM.",
          "Alert on OOMKilled events, not only on CrashLoopBackOff.",
        ],
      },
    ],
  },
};
