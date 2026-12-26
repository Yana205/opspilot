import { log, repeatLogs } from "../helpers";
import type { Scenario } from "../types";

const pruned = (applied: { action: string; target: string }[]) => applied.some((a) => a.action === "prune_logs" && a.target === "node-7");
const quiet = (applied: { action: string; target: string; log_level?: string }[]) =>
  applied.some((a) => a.action === "set_log_level" && a.target === "payments-gateway" && a.log_level?.toLowerCase() !== "debug");

/**
 * Root cause: debug logging was switched on for payments-gateway "temporarily"
 * and never reverted. Its request body dumps fill the node's ephemeral storage.
 * Fixing it takes two actions: stop the writer and reclaim the space.
 */
export const diskPressure: Scenario = {
  id: "disk-pressure",
  title: "DiskPressure on node-7",
  blurb: "A node is running out of disk and evicting pods. Find what is writing and stop it.",
  category: "Capacity",
  firedAt: "2026-03-20T21:15:00Z",
  alert: {
    id: "ALR-20790",
    title: "Node node-7 has DiskPressure",
    service: "node-7",
    namespace: "kube-system",
    environment: "prod (synthetic)",
    source: "synthetic monitor",
    condition: "node_filesystem_used_pct{node=node-7} > 90 for 5m (current 93%) and kube_node_status_condition{condition=DiskPressure} == 1",
    description: "node-7 is above 90% disk usage and the kubelet has started evicting pods.",
    labels: { team: "platform", tier: "1", node_pool: "general-b" },
  },
  services: [
    {
      name: "node-7",
      kind: "node",
      namespace: "kube-system",
      description: "Worker node in pool general-b. 100 GiB ephemeral storage shared by pod logs and emptyDir volumes.",
      metrics: {
        disk_used_pct: { unit: "%", baseline: 61, noise: 0.004, incident: { start: -72, ramp: 78, to: 94 }, recoversWhen: pruned, recoveredTo: 52 },
        disk_write_mb_per_min: { unit: "MB/min", baseline: 42, noise: 0.08, incident: { start: -72, ramp: 3, to: 610 }, recoversWhen: quiet },
        pod_evictions_total: { unit: "evictions", baseline: 0, noise: 0, incident: { start: -9, ramp: 9, to: 3 }, integer: true, recoveredTo: 3 },
        cpu_utilization_pct: { unit: "%", baseline: 44, noise: 0.05 },
      },
    },
    {
      name: "payments-gateway",
      kind: "deployment",
      namespace: "shop",
      description: "Talks to the payment service provider. Two of its pods run on node-7.",
      metrics: {
        log_volume_mb_per_min: { unit: "MB/min", baseline: 3, noise: 0.1, incident: { start: -72, ramp: 2, to: 562 }, recoversWhen: quiet },
        request_rate_rps: { unit: "rps", baseline: 180, noise: 0.05 },
        error_rate_pct: { unit: "%", baseline: 0.2, noise: 0.2 },
      },
    },
    {
      name: "search-indexer",
      kind: "deployment",
      namespace: "discovery",
      description: "Batch indexer with a pod on node-7. Writes index segments to an emptyDir volume.",
      metrics: {
        log_volume_mb_per_min: { unit: "MB/min", baseline: 8, noise: 0.1 },
        emptydir_used_gib: { unit: "GiB", baseline: 1.2, noise: 0.03 },
      },
    },
  ],
  logs: [
    log(-73, "payments-gateway", "INFO", "log level changed from INFO to DEBUG via config push cfg-8841"),
    ...repeatLogs({
      service: "payments-gateway",
      level: "DEBUG",
      from: -72,
      to: 0,
      every: 1.5,
      messages: [
        "http.trace POST /psp/authorize full request and response body dump (4.1 KB)",
        "http.trace POST /psp/capture full request and response body dump (3.8 KB)",
        "http.trace GET /psp/status full request and response body dump (2.2 KB)",
      ],
    }),
    ...repeatLogs({
      service: "payments-gateway",
      level: "INFO",
      from: -120,
      to: 0,
      every: 11,
      messages: ["POST /psp/authorize 200 in 312ms", "POST /psp/capture 200 in 280ms"],
    }),
    ...repeatLogs({
      service: "node-7",
      level: "WARN",
      from: -14,
      to: 0,
      every: 4,
      messages: [
        "kubelet: eviction manager: attempting to reclaim ephemeral-storage",
        "kubelet: image garbage collection failed to free sufficient space",
        "kubelet: container log directory /var/log/pods/shop_payments-gateway-* is 38 GiB",
      ],
    }),
    ...repeatLogs({
      service: "search-indexer",
      level: "INFO",
      from: -180,
      to: 0,
      every: 30,
      messages: ["segment merge finished, 1.2 GiB on disk"],
    }),
    log(1, "payments-gateway", "INFO", "log level changed from DEBUG to INFO", true),
    log(2, "node-7", "INFO", "kubelet: reclaimed 41 GiB from container logs, DiskPressure condition cleared", true),
  ],
  changes: [
    { t: -180, service: "search-indexer", kind: "deploy", version: "v0.9.1", previous_version: "v0.9.0", description: "Tune segment merge policy", author: "ci" },
    { t: -73, service: "payments-gateway", kind: "config", version: "cfg-8841", previous_version: "cfg-8830", description: "Enable DEBUG logging to investigate PSP timeouts (temporary, revert after 15 minutes)", author: "oncall-payments" },
  ],
  k8s: ({ applied }) => {
    const isPruned = pruned(applied);
    return [
      {
        target: "node-7",
        kind: "Node",
        spec: { pool: "general-b", ephemeral_storage: "100Gi", kubelet_eviction_threshold: "nodefs.available<10%" },
        conditions: isPruned ? ["Ready=True", "DiskPressure=False"] : ["Ready=True", "DiskPressure=True (kubelet has disk pressure)"],
        pods: [
          { name: "payments-gateway-5f7b-n7aa", status: "Running", ready: "1/1", restarts: 0, age: "6d", notes: isPruned ? "ephemeral storage 0.4 GiB (container logs)" : "ephemeral storage 21.3 GiB (container logs)" },
          { name: "payments-gateway-5f7b-n7bb", status: "Running", ready: "1/1", restarts: 0, age: "6d", notes: isPruned ? "ephemeral storage 0.3 GiB (container logs)" : "ephemeral storage 16.9 GiB (container logs)" },
          { name: "search-indexer-66c-n7cc", status: "Running", ready: "1/1", restarts: 0, age: "3h", notes: "ephemeral storage 1.2 GiB (emptyDir)" },
          { name: "edge-proxy-ds-n7", status: "Running", ready: "1/1", restarts: 0, age: "30d", notes: "ephemeral storage 0.2 GiB" },
        ],
      },
      {
        target: "payments-gateway",
        kind: "Deployment",
        namespace: "shop",
        spec: { image: "payments-gateway:v4.6.1", replicas: 4, log_level: quiet(applied) ? "INFO" : "DEBUG (set by cfg-8841)" },
        pods: ["n7aa", "n7bb", "n3cc", "n3dd"].map((s) => ({
          name: `payments-gateway-5f7b-${s}`,
          status: "Running",
          ready: "1/1",
          restarts: 0,
          age: "6d",
          node: s.startsWith("n7") ? "node-7" : "node-3",
        })),
      },
    ];
  },
  events: [
    { t: -12, target: "node-7", type: "Warning", reason: "NodeHasDiskPressure", message: "Node node-7 status is now: NodeHasDiskPressure" },
    { t: -9, target: "node-7", type: "Warning", reason: "Evicted", message: "Evicted pod cart-worker-7c4-n7ee from node-7: the node was low on resource: ephemeral-storage" },
    { t: -5, target: "node-7", type: "Warning", reason: "Evicted", message: "Evicted pod notifier-59d-n7ff from node-7: the node was low on resource: ephemeral-storage" },
    { t: -2, target: "node-7", type: "Warning", reason: "Evicted", message: "Evicted pod thumbnailer-8b2-n7gg from node-7: the node was low on resource: ephemeral-storage" },
    { t: 3, target: "node-7", type: "Normal", reason: "NodeHasNoDiskPressure", message: "Node node-7 status is now: NodeHasNoDiskPressure", afterFix: true },
  ],
  health: [
    { service: "node-7", metric: "disk_used_pct", op: "<", threshold: 80, label: "node-7 disk usage under 80%" },
    { service: "payments-gateway", metric: "log_volume_mb_per_min", op: "<", threshold: 20, label: "payments-gateway log volume back to normal" },
  ],
  truth: {
    rootCause:
      "DEBUG logging was enabled on payments-gateway by config push cfg-8841 and never reverted. Its request body dumps write about 560 MB per minute of container logs, which filled the ephemeral storage of node-7 and triggered pod evictions.",
    keywordGroups: [
      ["debug", "log level", "logging", "verbose", "cfg-8841"],
      ["payments-gateway"],
    ],
    signalEvidence: [
      { tool: "list_recent_changes", where: {} },
      { tool: "search_logs", where: { service: "payments-gateway" } },
      { tool: "query_metrics", where: { service: "payments-gateway", metric: "log_volume_mb_per_min" } },
      { tool: "get_k8s_state", where: { target: "node-7" } },
      { tool: "get_k8s_state", where: { target: "payments-gateway" } },
    ],
    fixes: [
      [
        { action: "set_log_level", target: "payments-gateway", log_level: "info" },
        { action: "prune_logs", target: "node-7" },
      ],
    ],
    optimalToolCalls: 5,
    expectedRunbook: "node-disk-pressure",
    expectedSeverity: ["SEV2", "SEV3"],
  },
  mock: {
    triage: {
      severity: "SEV2",
      category: "capacity",
      affected_service: "node-7",
      blast_radius: "One node in pool general-b. Pods on it are being evicted; every workload with a pod on node-7 is at risk.",
      customer_impact: "Limited so far: evicted pods reschedule elsewhere. Risk grows if the node fills completely.",
      signals: ["disk usage 93%", "DiskPressure condition true", "kubelet evictions started"],
      initial_questions: ["What is writing to the disk?", "When did growth start?", "Which pods use the most ephemeral storage?"],
    },
    supervisor: [
      {
        next: "investigate",
        investigators: ["metrics", "logs"],
        focus: "Find when disk growth started and which workload on node-7 is writing. Check per pod ephemeral storage and recent changes.",
        hypothesis: "Unknown. Candidates: runaway logs, emptyDir growth, image cache.",
        confidence: 0.2,
        reasoning: "Disk pressure is a symptom. The writer has to be identified before any cleanup, or the disk just fills again.",
      },
      {
        next: "remediate",
        investigators: [],
        focus: "Find the disk pressure runbook. Plan to stop the writer and reclaim space.",
        hypothesis: "DEBUG logging enabled on payments-gateway by cfg-8841 at 20:02 is filling node-7 with container logs.",
        confidence: 0.94,
        reasoning: "Write rate, log volume, the config push and per pod storage all point at payments-gateway debug logs.",
      },
    ],
    metrics_investigator: [
      {
        turns: [
          [
            { tool: "query_metrics", args: { service: "node-7", metric: "disk_used_pct", window_minutes: 120 } },
            { tool: "query_metrics", args: { service: "node-7", metric: "disk_write_mb_per_min", window_minutes: 120 } },
          ],
          [
            { tool: "query_metrics", args: { service: "payments-gateway", metric: "log_volume_mb_per_min", window_minutes: 120 } },
            { tool: "query_metrics", args: { service: "search-indexer", metric: "log_volume_mb_per_min", window_minutes: 120 } },
            { tool: "list_recent_changes", args: { since_minutes: 360 } },
          ],
        ],
        summary:
          "Disk usage on node-7 was flat near 61% and then grew steadily to about 93% [M1]. The disk write rate stepped from about 42 to about 610 MB per minute at 20:03 [M2]. payments-gateway log volume stepped from 3 to about 560 MB per minute at the same minute, which accounts for almost all of the extra writes [M3]; search-indexer log volume is flat [M4]. One minute before the step, config push cfg-8841 enabled DEBUG logging on payments-gateway, described as temporary [M5].",
      },
    ],
    logs_investigator: [
      {
        turns: [
          [
            { tool: "get_k8s_state", args: { target: "node-7" } },
            { tool: "get_k8s_events", args: { target: "node-7" } },
          ],
          [
            { tool: "search_logs", args: { service: "payments-gateway", level: "DEBUG", limit: 6 } },
            { tool: "search_logs", args: { service: "payments-gateway", query: "log level", limit: 5 } },
          ],
        ],
        summary:
          "node-7 has DiskPressure=True. The two payments-gateway pods on it hold 21.3 and 16.9 GiB of container logs; every other pod is under 2 GiB [L1]. The kubelet has evicted three pods for ephemeral storage [L2]. payments-gateway is writing a continuous stream of DEBUG http.trace full body dumps [L3], which began when its log level was changed from INFO to DEBUG by config push cfg-8841 at 20:02 [L4].",
      },
    ],
    runbook: {
      runbook_id: "node-disk-pressure",
      matches: true,
      why: "The node has DiskPressure caused by container logs from one workload.",
      steps: [
        "Identify the top ephemeral storage consumers on the node.",
        "Stop the writer first: revert the log level on the offending workload.",
        "Reclaim space by pruning rotated container logs on the node.",
        "Confirm DiskPressure clears and evictions stop.",
      ],
      cautions: ["Pruning without stopping the writer only buys minutes.", "Do not drain the node while evictions are in progress unless disk is above 97%."],
    },
    plan: {
      summary: "Set payments-gateway back to INFO logging, then prune container logs on node-7.",
      actions: [
        {
          action: "set_log_level",
          target: "payments-gateway",
          log_level: "info",
          reason: "Stops the 560 MB per minute of debug body dumps at the source.",
        },
        {
          action: "prune_logs",
          target: "node-7",
          reason: "Reclaims the roughly 38 GiB of payments-gateway container logs so DiskPressure clears.",
        },
      ],
      risk: "low",
      expected_effect: "Write rate returns to about 40 MB per minute and disk usage drops to roughly 50%; DiskPressure clears.",
      rollback_plan: "Debug logging can be re-enabled with a size cap if the PSP timeout investigation still needs it. Pruned logs are not recoverable from the node, but they are shipped to central logging.",
      evidence_ids: ["M2", "M3", "M5", "L1", "L4"],
    },
    reports: [
      {
        title: "node-7 DiskPressure: debug logging left on for payments-gateway",
        summary:
          "A temporary DEBUG log level on payments-gateway was never reverted and filled node-7 with container logs, causing evictions. Reverting the log level and pruning logs cleared the condition.",
        severity: "SEV2",
        root_cause: {
          statement:
            "Config push cfg-8841 enabled DEBUG logging on payments-gateway and was not reverted. The resulting request body dumps wrote about 560 MB per minute of container logs, filling the ephemeral storage of node-7 until the kubelet evicted pods.",
          evidence_ids: ["M3", "M5", "L1", "L3", "L4"],
        },
        timeline: [
          { time: "20:02", event: "cfg-8841 switches payments-gateway to DEBUG logging, marked temporary.", evidence_ids: ["M5", "L4"] },
          { time: "20:03", event: "payments-gateway log volume and node-7 disk write rate step up by more than 10x.", evidence_ids: ["M2", "M3"] },
          { time: "21:03", event: "node-7 reports DiskPressure.", evidence_ids: ["L2"] },
          { time: "21:06", event: "Kubelet starts evicting pods for ephemeral storage.", evidence_ids: ["L2"] },
          { time: "21:15", event: "Alert fires at 93% disk. Log level revert and log prune approved and executed.", evidence_ids: ["M1", "H1", "X1", "X2"] },
          { time: "21:27", event: "Disk usage under 80% and log volume back to normal.", evidence_ids: ["V1"] },
        ],
        actions_taken: ["Set payments-gateway log level back to INFO after human approval.", "Pruned container logs on node-7 after human approval."],
        resolution_status: "resolved",
        follow_ups: [
          "Make temporary debug logging expire automatically.",
          "Set a container log size limit and rotation on the node pool.",
          "Alert on per workload log volume, not only on node disk usage.",
        ],
      },
    ],
  },
};
