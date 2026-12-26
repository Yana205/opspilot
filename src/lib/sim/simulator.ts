import { noiseAt } from "./prng";
import type {
  ChangeEvent,
  HealthCheck,
  K8sEvent,
  K8sState,
  LogLevel,
  LogLine,
  RemediationAction,
  Scenario,
  SeriesSpec,
} from "./types";

/** Minutes the virtual clock advances once a remediation has been executed. */
export const FIX_SETTLE_MINUTES = 12;
/** Step between metric samples, in minutes. */
export const STEP_MINUTES = 2;
const RECOVERY_RAMP_MINUTES = 5;

export interface MetricResult {
  service: string;
  metric: string;
  unit: string;
  step_minutes: number;
  window_minutes: number;
  /** [HH:MM, value] pairs, oldest first. */
  points: [string, number][];
  stats: { min: number; max: number; first: number; last: number };
}

export interface HealthResult {
  healthy: boolean;
  checks: (HealthCheck & { value: number; pass: boolean })[];
}

function parseMemory(value: string | undefined): number {
  if (!value) return NaN;
  const m = /^(\d+(?:\.\d+)?)\s*(Mi|Gi|M|G)?$/i.exec(value.trim());
  if (!m) return NaN;
  const n = Number(m[1]);
  const unit = (m[2] ?? "Mi").toLowerCase();
  return unit.startsWith("g") ? n * 1024 : n;
}

/** Does an applied action satisfy one required action of a fix? */
export function actionSatisfies(applied: RemediationAction, required: Partial<RemediationAction>): boolean {
  if (required.action && applied.action !== required.action) return false;
  if (required.target && applied.target !== required.target) return false;
  if (required.to_version && applied.to_version !== required.to_version) return false;
  if (required.replicas !== undefined && !((applied.replicas ?? 0) >= required.replicas)) return false;
  if (required.memory_limit && !(parseMemory(applied.memory_limit) >= parseMemory(required.memory_limit))) return false;
  if (required.log_level && applied.log_level?.toLowerCase() !== required.log_level.toLowerCase()) return false;
  return true;
}

export function isRecovered(scenario: Scenario, applied: RemediationAction[]): boolean {
  return scenario.truth.fixes.some((fix) => fix.every((req) => applied.some((a) => actionSatisfies(a, req))));
}

function smooth(p: number): number {
  const x = Math.min(1, Math.max(0, p));
  return x * x * (3 - 2 * x);
}

/**
 * The simulated observability backend for one scenario.
 * It is a pure function of (scenario, applied actions): nothing is stored
 * between calls, which is what lets a paused run be rebuilt on another instance.
 */
export class Simulator {
  readonly recovered: boolean;
  /** Current virtual time, in minutes after the alert fired. */
  readonly now: number;

  constructor(
    readonly scenario: Scenario,
    readonly applied: RemediationAction[] = [],
  ) {
    this.recovered = isRecovered(scenario, applied);
    this.now = applied.length > 0 ? FIX_SETTLE_MINUTES : 0;
  }

  clock(t: number): string {
    const d = new Date(Date.parse(this.scenario.firedAt) + Math.round(t * 60_000));
    return d.toISOString().slice(11, 16);
  }

  isoNow(): string {
    return new Date(Date.parse(this.scenario.firedAt) + this.now * 60_000).toISOString();
  }

  private service(name: string) {
    return this.scenario.services.find((s) => s.name === name);
  }

  serviceNames(): string[] {
    return this.scenario.services.map((s) => s.name);
  }

  /** Service catalog handed to the agents (the kind of thing a CMDB would return). */
  catalog() {
    return this.scenario.services.map((s) => ({
      name: s.name,
      kind: s.kind,
      namespace: s.namespace,
      description: s.description,
      depends_on: s.dependsOn ?? [],
      metrics: Object.keys(s.metrics),
    }));
  }

  private valueAt(key: string, spec: SeriesSpec, t: number): number {
    let v = spec.baseline;
    if (spec.incident && t >= spec.incident.start) {
      const p = (t - spec.incident.start) / Math.max(spec.incident.ramp, 0.001);
      v = spec.baseline + (spec.incident.to - spec.baseline) * smooth(p);
    }
    const fixed = spec.recoversWhen ? spec.recoversWhen(this.applied) : this.recovered;
    if (fixed && t > 0) {
      const target =
        typeof spec.recoveredTo === "function" ? spec.recoveredTo(this.applied) : (spec.recoveredTo ?? spec.baseline);
      v = v + (target - v) * smooth(t / RECOVERY_RAMP_MINUTES);
    }
    const index = Math.round(t / STEP_MINUTES);
    v = v * (1 + (spec.noise ?? 0.03) * noiseAt(key, index));
    v = Math.max(0, v);
    return spec.integer ? Math.round(v) : Math.round(v * 100) / 100;
  }

  queryMetrics(args: { service: string; metric: string; window_minutes?: number }): MetricResult | { error: string } {
    const svc = this.service(args.service);
    if (!svc) return { error: `unknown service "${args.service}". Known services: ${this.serviceNames().join(", ")}` };
    const spec = svc.metrics[args.metric];
    if (!spec) {
      return { error: `unknown metric "${args.metric}" for ${svc.name}. Available: ${Object.keys(svc.metrics).join(", ")}` };
    }
    const window = Math.min(180, Math.max(10, Math.round(args.window_minutes ?? 60)));
    const key = `${this.scenario.id}:${svc.name}:${args.metric}`;
    const points: [string, number][] = [];
    const end = Math.floor(this.now / STEP_MINUTES) * STEP_MINUTES;
    for (let t = end - window; t <= end; t += STEP_MINUTES) {
      points.push([this.clock(t), this.valueAt(key, spec, t)]);
    }
    const values = points.map((p) => p[1]);
    return {
      service: svc.name,
      metric: args.metric,
      unit: spec.unit,
      step_minutes: STEP_MINUTES,
      window_minutes: window,
      points,
      stats: {
        min: Math.min(...values),
        max: Math.max(...values),
        first: values[0],
        last: values[values.length - 1],
      },
    };
  }

  private visibleLogs(): LogLine[] {
    return this.scenario.logs.filter((l) => l.t <= this.now && (!l.afterFix || this.recovered));
  }

  searchLogs(args: { service: string; query?: string; level?: string; limit?: number; since_minutes?: number }) {
    if (!this.service(args.service)) {
      return { error: `unknown service "${args.service}". Known services: ${this.serviceNames().join(", ")}` };
    }
    const since = this.now - Math.min(720, Math.max(5, args.since_minutes ?? 90));
    const level = args.level?.toUpperCase() as LogLevel | undefined;
    const terms = (args.query ?? "")
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const inScope = this.visibleLogs().filter((l) => l.service === args.service && l.t >= since);
    const level_counts: Record<string, number> = {};
    for (const l of inScope) level_counts[l.level] = (level_counts[l.level] ?? 0) + 1;
    const matches = inScope
      .filter((l) => (level ? l.level === level : true))
      .filter((l) => terms.every((term) => l.message.toLowerCase().includes(term)))
      .sort((a, b) => a.t - b.t);
    const limit = Math.min(40, Math.max(1, args.limit ?? 20));
    return {
      service: args.service,
      query: args.query ?? "",
      level: level ?? "any",
      total_matches: matches.length,
      level_counts,
      first_match_at: matches.length ? this.clock(matches[0].t) : null,
      /** Most recent matches, oldest first. */
      lines: matches.slice(-limit).map((l) => ({ time: this.clock(l.t), level: l.level, message: l.message })),
    };
  }

  listChanges(args: { service?: string; since_minutes?: number }) {
    if (args.service && !this.service(args.service) && !this.scenario.changes.some((c) => c.service === args.service)) {
      return { error: `unknown service "${args.service}". Known services: ${this.serviceNames().join(", ")}` };
    }
    const since = this.now - Math.min(60 * 24 * 14, Math.max(10, args.since_minutes ?? 60 * 24));
    const changes: ChangeEvent[] = this.scenario.changes
      .filter((c) => c.t <= this.now && c.t >= since && (!args.service || c.service === args.service))
      .sort((a, b) => a.t - b.t);
    return {
      scope: args.service ?? "all services",
      changes: changes.map((c) => ({
        time: this.when(c.t),
        minutes_before_alert: Math.round(-c.t),
        service: c.service,
        kind: c.kind,
        version: c.version,
        previous_version: c.previous_version,
        description: c.description,
        author: c.author,
      })),
    };
  }

  /** HH:MM for today, or a relative day marker for older entries. */
  private when(t: number): string {
    if (t > -600) return this.clock(t);
    const days = Math.round(-t / 1440);
    return days >= 1 ? `${days}d ago` : `${Math.round(-t / 60)}h ago`;
  }

  k8sState(args: { target: string }): K8sState | { error: string } {
    const states = this.scenario.k8s({ applied: this.applied, recovered: this.recovered });
    const state = states.find((s) => s.target === args.target);
    if (!state) return { error: `no workload or node named "${args.target}". Known targets: ${states.map((s) => s.target).join(", ")}` };
    return state;
  }

  k8sEvents(args: { target?: string; since_minutes?: number }) {
    const since = this.now - Math.min(1440, Math.max(5, args.since_minutes ?? 120));
    const events: K8sEvent[] = this.scenario.events
      .filter((e) => e.t <= this.now && e.t >= since && (!e.afterFix || this.recovered))
      .filter((e) => !args.target || e.target === args.target || e.message.includes(args.target))
      .sort((a, b) => a.t - b.t);
    return {
      scope: args.target ?? "all",
      events: events.map((e) => ({ time: this.clock(e.t), type: e.type, target: e.target, reason: e.reason, message: e.message })),
    };
  }

  health(): HealthResult {
    const checks = this.scenario.health.map((check) => {
      const result = this.queryMetrics({ service: check.service, metric: check.metric, window_minutes: 10 });
      const value = "error" in result ? NaN : result.stats.last;
      const pass = check.op === "<" ? value < check.threshold : value > check.threshold;
      return { ...check, value, pass };
    });
    return { healthy: checks.every((c) => c.pass), checks };
  }
}
