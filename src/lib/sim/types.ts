/**
 * Types for the simulated observability backend.
 * Everything here is synthetic fixture data. Time is expressed in minutes
 * relative to the moment the alert fired (t = 0); negative values are the past.
 */

export type ActionType =
  | "rollback_deploy"
  | "restart_workload"
  | "scale_workload"
  | "set_memory_limit"
  | "set_log_level"
  | "prune_logs";

export interface RemediationAction {
  action: ActionType;
  target: string;
  to_version?: string;
  replicas?: number;
  memory_limit?: string;
  log_level?: string;
  reason?: string;
}

export interface SimContext {
  /** Actions applied to the simulated environment so far. */
  applied: RemediationAction[];
  /** True when every remediation the scenario needs has been applied. */
  recovered: boolean;
}

export interface SeriesSpec {
  unit: string;
  /** Value before the incident. */
  baseline: number;
  /** Multiplicative noise amplitude (0.05 = plus or minus 5%). */
  noise?: number;
  /** Incident shape: starts at `start`, ramps over `ramp` minutes to `to`. */
  incident?: { start: number; ramp: number; to: number };
  /** Rounds values to integers (counts, replicas). */
  integer?: boolean;
  /** Value the series settles at after a fix. Defaults to `baseline`. */
  recoveredTo?: number | ((applied: RemediationAction[]) => number);
  /** Overrides the scenario level `recovered` flag for this series. */
  recoversWhen?: (applied: RemediationAction[]) => boolean;
}

export interface ServiceDef {
  name: string;
  kind: "deployment" | "node" | "database" | "job";
  namespace: string;
  description: string;
  dependsOn?: string[];
  metrics: Record<string, SeriesSpec>;
}

export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR";

export interface LogLine {
  t: number;
  service: string;
  level: LogLevel;
  message: string;
  /** Only present once the incident is fixed. */
  afterFix?: boolean;
}

export interface ChangeEvent {
  t: number;
  service: string;
  kind: "deploy" | "config" | "secret" | "artifact";
  version?: string;
  previous_version?: string;
  description: string;
  author: string;
}

export interface PodState {
  name: string;
  status: string;
  ready: string;
  restarts: number;
  age: string;
  node?: string;
  version?: string;
  last_state?: string;
  notes?: string;
}

export interface K8sState {
  target: string;
  kind: string;
  namespace?: string;
  spec?: Record<string, unknown>;
  conditions?: string[];
  pods?: PodState[];
  hpa?: Record<string, unknown>;
}

export interface K8sEvent {
  t: number;
  target: string;
  type: "Normal" | "Warning";
  reason: string;
  message: string;
  afterFix?: boolean;
}

export interface HealthCheck {
  service: string;
  metric: string;
  op: "<" | ">";
  threshold: number;
  label: string;
}

export interface Alert {
  id: string;
  title: string;
  service: string;
  namespace: string;
  environment: string;
  source: string;
  condition: string;
  description: string;
  labels: Record<string, string>;
}

export interface ToolCallSpec {
  tool: string;
  args: Record<string, unknown>;
}

export interface MockInvestigation {
  /** Tool calls per model turn. Calls inside one turn run in parallel. */
  turns: ToolCallSpec[][];
  summary: string;
}

/** What the scripted (offline) model does for a scenario. */
export interface MockScript {
  triage: Record<string, unknown>;
  supervisor: Record<string, unknown>[];
  /** One entry per investigation round the supervisor asks for. */
  metrics_investigator: MockInvestigation[];
  logs_investigator: MockInvestigation[];
  runbook: Record<string, unknown>;
  plan: Record<string, unknown>;
  /** One or two drafts. A first draft with a bad citation exercises the review loop. */
  reports: Record<string, unknown>[];
}

export interface GroundTruth {
  rootCause: string;
  /** Root cause rubric: every group needs at least one keyword to match. */
  keywordGroups: string[][];
  /** Tool calls whose results contain the root cause signal. */
  signalEvidence: { tool: string; where: Record<string, string> }[];
  /** Any one of these action sets fixes the incident. */
  fixes: Partial<RemediationAction>[][];
  /** Fewest tool calls that surface the root cause. Used by the efficiency eval. */
  optimalToolCalls: number;
  expectedRunbook: string;
  expectedSeverity: string[];
}

export interface Scenario {
  id: string;
  title: string;
  blurb: string;
  category: string;
  /** Wall clock time of t = 0. */
  firedAt: string;
  alert: Alert;
  services: ServiceDef[];
  logs: LogLine[];
  changes: ChangeEvent[];
  k8s: (ctx: SimContext) => K8sState[];
  events: K8sEvent[];
  health: HealthCheck[];
  truth: GroundTruth;
  mock: MockScript;
}
