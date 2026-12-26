import { log, repeatLogs } from "../helpers";
import type { Scenario } from "../types";

/**
 * Root cause: the warehouse credential was rotated, but airflow-worker pods read
 * it from an env var at pod start, so they keep using the old password until
 * they are restarted. The scheduler upgrade is a red herring.
 */
export const airflowDag: Scenario = {
  id: "airflow-dag",
  title: "Airflow DAG daily_revenue_rollup failing",
  blurb: "A nightly data pipeline keeps failing on its load step while upstream tasks succeed.",
  category: "Data pipeline",
  firedAt: "2026-03-16T06:20:00Z",
  alert: {
    id: "ALR-20533",
    title: "DAG daily_revenue_rollup failed 3 consecutive runs",
    service: "airflow-worker",
    namespace: "data",
    environment: "prod (synthetic)",
    source: "synthetic monitor",
    condition: "dag_run_failed{dag=daily_revenue_rollup} >= 3 (task load_to_warehouse exhausted retries)",
    description: "The revenue rollup DAG has failed three runs in a row. Finance dashboards are stale until it succeeds.",
    labels: { team: "data-platform", tier: "2", dag: "daily_revenue_rollup" },
  },
  services: [
    {
      name: "airflow-worker",
      kind: "deployment",
      namespace: "data",
      description: "Celery workers that execute Airflow tasks, including warehouse loads.",
      dependsOn: ["warehouse-proxy", "airflow-scheduler"],
      metrics: {
        task_failures_per_5m: { unit: "tasks", baseline: 0, noise: 0, incident: { start: -52, ramp: 4, to: 6 }, integer: true },
        task_success_per_5m: { unit: "tasks", baseline: 14, noise: 0.08, incident: { start: -52, ramp: 4, to: 8 }, integer: true },
        cpu_utilization_pct: { unit: "%", baseline: 36, noise: 0.06 },
        memory_utilization_pct: { unit: "%", baseline: 54, noise: 0.03 },
      },
    },
    {
      name: "airflow-scheduler",
      kind: "deployment",
      namespace: "data",
      description: "Schedules DAG runs and queues tasks for the workers.",
      metrics: {
        scheduler_heartbeat_lag_s: { unit: "s", baseline: 1.2, noise: 0.1 },
        queued_tasks: { unit: "tasks", baseline: 3, noise: 0.3, integer: true },
      },
    },
    {
      name: "warehouse-proxy",
      kind: "deployment",
      namespace: "data",
      description: "Connection proxy in front of the analytics warehouse. Authenticates clients with the warehouse-credentials secret.",
      metrics: {
        auth_failures_per_min: { unit: "failures", baseline: 0, noise: 0, incident: { start: -52, ramp: 3, to: 9 }, integer: true },
        query_latency_ms: { unit: "ms", baseline: 140, noise: 0.07 },
        connections_active: { unit: "connections", baseline: 22, noise: 0.08, integer: true },
      },
    },
  ],
  logs: [
    ...repeatLogs({
      service: "airflow-worker",
      level: "INFO",
      from: -120,
      to: 0,
      every: 9,
      messages: [
        "[daily_revenue_rollup.extract_orders] task succeeded in 41s",
        "[daily_revenue_rollup.transform_revenue] task succeeded in 73s",
        "[hourly_sessions.aggregate] task succeeded in 18s",
      ],
    }),
    ...repeatLogs({
      service: "airflow-worker",
      level: "ERROR",
      from: -51,
      to: 0,
      every: 5,
      messages: [
        "[daily_revenue_rollup.load_to_warehouse] attempt 1/3 failed: AuthenticationFailed: password authentication failed for user \"etl_writer\"",
        "[daily_revenue_rollup.load_to_warehouse] attempt 2/3 failed: AuthenticationFailed: password authentication failed for user \"etl_writer\"",
        "[daily_revenue_rollup.load_to_warehouse] attempt 3/3 failed: AuthenticationFailed: password authentication failed for user \"etl_writer\". Marking task FAILED",
      ],
    }),
    ...repeatLogs({
      service: "airflow-worker",
      level: "WARN",
      from: -110,
      to: 0,
      every: 30,
      messages: ["DeprecationWarning: schedule_interval is deprecated, use schedule instead (dag hourly_sessions)"],
    }),
    log(-3110, "airflow-worker", "INFO", "worker started: loaded WAREHOUSE_PASSWORD from secret warehouse-credentials (version 14) into environment"),
    ...repeatLogs({
      service: "warehouse-proxy",
      level: "WARN",
      from: -51,
      to: 0,
      every: 6,
      messages: ["rejected login for user etl_writer from airflow-worker: credential does not match current secret version 15"],
    }),
    log(-55, "warehouse-proxy", "INFO", "reloaded credentials from secret warehouse-credentials (version 15)"),
    ...repeatLogs({
      service: "airflow-scheduler",
      level: "INFO",
      from: -120,
      to: 0,
      every: 20,
      messages: ["scheduler heartbeat ok, 3 tasks queued", "DagRun daily_revenue_rollup queued"],
    }),
    log(2, "airflow-worker", "INFO", "worker started: loaded WAREHOUSE_PASSWORD from secret warehouse-credentials (version 15) into environment", true),
    log(8, "airflow-worker", "INFO", "[daily_revenue_rollup.load_to_warehouse] task succeeded in 96s", true),
  ],
  changes: [
    { t: -3115, service: "airflow-worker", kind: "deploy", version: "v2.9.3-w4", previous_version: "v2.9.3-w3", description: "Bump provider packages", author: "ci" },
    { t: -1290, service: "airflow-scheduler", kind: "deploy", version: "v2.9.3", previous_version: "v2.9.2", description: "Upgrade scheduler to 2.9.3", author: "ci" },
    { t: -55, service: "warehouse-proxy", kind: "secret", version: "15", previous_version: "14", description: "Scheduled rotation of secret warehouse-credentials (version 14 to 15)", author: "cronjob/secrets-rotation" },
  ],
  k8s: ({ recovered }) => [
    {
      target: "airflow-worker",
      kind: "Deployment",
      namespace: "data",
      spec: {
        image: "airflow-worker:v2.9.3-w4",
        replicas: 3,
        env_from_secret: "warehouse-credentials (injected as env vars, read once at pod start)",
      },
      pods: ["k7mz", "t2vq", "b9xw"].map((suffix) => ({
        name: `airflow-worker-58c7d-${suffix}`,
        status: "Running",
        ready: "1/1",
        restarts: 0,
        age: recovered ? "10m" : "2d3h",
        version: "v2.9.3-w4",
        notes: recovered ? "started with secret version 15" : "started with secret version 14 (current secret version is 15)",
      })),
    },
    {
      target: "warehouse-proxy",
      kind: "Deployment",
      namespace: "data",
      spec: { image: "warehouse-proxy:v1.4.0", replicas: 2, secret_mount: "warehouse-credentials (file mount, hot reloaded)" },
      pods: ["a1", "a2"].map((s) => ({ name: `warehouse-proxy-7b6-${s}`, status: "Running", ready: "1/1", restarts: 0, age: "12d" })),
    },
    {
      target: "airflow-scheduler",
      kind: "Deployment",
      namespace: "data",
      spec: { image: "airflow-scheduler:v2.9.3", replicas: 1 },
      pods: [{ name: "airflow-scheduler-6f4-zz", status: "Running", ready: "1/1", restarts: 0, age: "21h" }],
    },
  ],
  events: [
    { t: -55, target: "warehouse-credentials", type: "Normal", reason: "SecretRotated", message: "Secret warehouse-credentials updated to version 15 by cronjob/secrets-rotation" },
    { t: -55, target: "airflow-worker", type: "Normal", reason: "NoRolloutTriggered", message: "Secret warehouse-credentials changed but deployment airflow-worker consumes it via env vars: no rollout triggered" },
    { t: 1, target: "airflow-worker", type: "Normal", reason: "RolloutRestart", message: "Deployment airflow-worker restarted: 3 new pods Ready", afterFix: true },
  ],
  health: [{ service: "airflow-worker", metric: "task_failures_per_5m", op: "<", threshold: 1, label: "No failing tasks in the last 5 minutes" }],
  truth: {
    rootCause:
      "The warehouse-credentials secret was rotated to version 15, but airflow-worker pods read it into env vars at pod start and still use version 14, so warehouse logins fail until the workers are restarted.",
    keywordGroups: [
      ["secret", "credential", "password", "rotat"],
      ["stale", "restart", "version 14", "pod start", "env", "old", "not reload", "not pick"],
    ],
    signalEvidence: [
      { tool: "search_logs", where: { service: "airflow-worker" } },
      { tool: "search_logs", where: { service: "warehouse-proxy" } },
      { tool: "get_k8s_state", where: { target: "airflow-worker" } },
      { tool: "get_k8s_events", where: {} },
      { tool: "list_recent_changes", where: {} },
    ],
    fixes: [[{ action: "restart_workload", target: "airflow-worker" }]],
    optimalToolCalls: 4,
    expectedRunbook: "stale-credentials-after-rotation",
    expectedSeverity: ["SEV2", "SEV3"],
  },
  mock: {
    triage: {
      severity: "SEV3",
      category: "data_pipeline",
      affected_service: "airflow-worker",
      blast_radius: "One DAG (daily_revenue_rollup). Finance dashboards are stale; no customer facing traffic is affected.",
      customer_impact: "Internal only: revenue reporting is delayed.",
      signals: ["3 consecutive failed runs", "task load_to_warehouse exhausted retries", "upstream tasks are not mentioned as failing"],
      initial_questions: ["What error does load_to_warehouse raise?", "Did anything change on the warehouse side?", "Are other DAGs affected?"],
    },
    supervisor: [
      {
        next: "investigate",
        investigators: ["metrics", "logs"],
        focus: "Read the failing task error from worker logs. Check failure onset in metrics and any change around that time.",
        hypothesis: "Unknown. Candidates: warehouse outage, credential or permission problem, bad data.",
        confidence: 0.2,
        reasoning: "The alert names the failing task but not the error, so logs are the fastest path, with metrics and change history in parallel for timing.",
      },
      {
        next: "remediate",
        investigators: [],
        focus: "Find the credential rotation runbook and plan a worker restart.",
        hypothesis: "The warehouse credential was rotated at 05:25 and airflow-worker pods still hold the old value from pod start.",
        confidence: 0.92,
        reasoning: "The auth error, the rotation event and the pod age all point at stale credentials in the workers.",
      },
    ],
    metrics_investigator: [
      {
        turns: [
          [
            { tool: "query_metrics", args: { service: "airflow-worker", metric: "task_failures_per_5m", window_minutes: 90 } },
            { tool: "query_metrics", args: { service: "warehouse-proxy", metric: "auth_failures_per_min", window_minutes: 90 } },
            { tool: "list_recent_changes", args: { since_minutes: 2880 } },
          ],
          [{ tool: "query_metrics", args: { service: "warehouse-proxy", metric: "query_latency_ms", window_minutes: 90 } }],
        ],
        summary:
          "Task failures on airflow-worker went from 0 to about 6 per 5 minutes starting near 05:28 [M1]. Authentication failures on warehouse-proxy start at the same minute [M2], while warehouse query latency is flat, so the warehouse itself is healthy [M4]. The change that lines up is the scheduled rotation of secret warehouse-credentials (version 14 to 15) at 05:25; the scheduler upgrade was about 21 hours earlier and the last worker deploy 2 days ago [M3]. Hypothesis: the failures are an authentication problem introduced by the rotation.",
      },
    ],
    logs_investigator: [
      {
        turns: [
          [
            { tool: "search_logs", args: { service: "airflow-worker", level: "ERROR", limit: 8 } },
            { tool: "get_k8s_state", args: { target: "airflow-worker" } },
          ],
          [
            { tool: "search_logs", args: { service: "warehouse-proxy", query: "etl_writer", limit: 6 } },
            { tool: "get_k8s_events", args: { since_minutes: 120 } },
          ],
        ],
        summary:
          "Every failure of load_to_warehouse is AuthenticationFailed for user etl_writer; extract and transform tasks succeed [L1]. warehouse-proxy rejects the login because the credential does not match current secret version 15 [L3]. The airflow-worker pods are 2 days old and started with secret version 14; the deployment injects the secret as env vars read once at pod start [L2]. Cluster events confirm the rotation at 05:25 and that no rollout was triggered for airflow-worker [L4].",
      },
    ],
    runbook: {
      runbook_id: "stale-credentials-after-rotation",
      matches: true,
      why: "Authentication failures began right after a secret rotation and the consumer reads the secret from env vars at pod start.",
      steps: [
        "Confirm the secret version the failing pods started with against the current version.",
        "Rolling restart the consuming workload so new pods read the current secret.",
        "Re-run the failed task and confirm it authenticates.",
      ],
      cautions: ["A rolling restart interrupts in-flight tasks; Airflow will retry them."],
    },
    plan: {
      summary: "Rolling restart airflow-worker so the pods pick up warehouse-credentials version 15.",
      actions: [
        {
          action: "restart_workload",
          target: "airflow-worker",
          reason: "Pods hold secret version 14 from pod start; a restart reloads the env vars from version 15.",
        },
      ],
      risk: "low",
      expected_effect: "load_to_warehouse authenticates and task failures drop to zero within one retry cycle.",
      rollback_plan: "None needed: a restart does not change configuration. If failures continue, escalate to the warehouse owners.",
      evidence_ids: ["L1", "L2", "L3", "M3"],
    },
    reports: [
      {
        title: "daily_revenue_rollup failing: workers held a rotated warehouse credential",
        summary:
          "The load step failed with authentication errors after the warehouse credential was rotated, because airflow-worker pods only read the secret at pod start. A rolling restart fixed it.",
        severity: "SEV3",
        root_cause: {
          statement:
            "Secret warehouse-credentials was rotated to version 15, but airflow-worker injects it as env vars read once at pod start, so the 2 day old pods kept sending the version 14 password and warehouse-proxy rejected them.",
          evidence_ids: ["L1", "L2", "L3", "L4", "M3"],
        },
        timeline: [
          { time: "05:25", event: "Scheduled rotation moves warehouse-credentials from version 14 to 15. No rollout is triggered for airflow-worker.", evidence_ids: ["M3", "L4"] },
          { time: "05:28", event: "Task failures and warehouse authentication failures begin.", evidence_ids: ["M1", "M2"] },
          { time: "05:29", event: "load_to_warehouse fails with AuthenticationFailed for etl_writer.", evidence_ids: ["L1"] },
          { time: "06:20", event: "Alert fires after 3 failed DAG runs. Rolling restart of airflow-worker approved and executed.", evidence_ids: ["H1", "X1"] },
          { time: "06:32", event: "No failing tasks in the last 5 minutes.", evidence_ids: ["V1"] },
        ],
        actions_taken: ["Rolling restart of airflow-worker after human approval."],
        resolution_status: "resolved",
        follow_ups: [
          "Mount the secret as a file with hot reload, or trigger a rollout from the rotation job.",
          "Alert on warehouse-proxy authentication failures directly.",
          "Backfill the three failed daily_revenue_rollup runs.",
        ],
      },
    ],
  },
};
