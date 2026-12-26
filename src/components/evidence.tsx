"use client";

import type { Evidence } from "@/lib/graph/events";
import type { MetricResult } from "@/lib/sim/simulator";
import { MetricChart } from "./metric-chart";

/* The simulator's result shapes, as the browser needs them. */
interface LogsResult {
  service: string;
  query: string;
  level: string;
  total_matches: number;
  level_counts: Record<string, number>;
  first_match_at: string | null;
  lines: { time: string; level: string; message: string }[];
}
interface ChangesResult {
  scope: string;
  changes: { time: string; minutes_before_alert: number; service: string; kind: string; version?: string; previous_version?: string; description: string; author: string }[];
}
interface K8sResult {
  target: string;
  kind: string;
  namespace?: string;
  spec?: Record<string, unknown>;
  conditions?: string[];
  hpa?: Record<string, unknown>;
  pods?: { name: string; status: string; ready: string; restarts: number; age: string; version?: string; last_state?: string; notes?: string; node?: string }[];
}
interface EventsResult {
  scope: string;
  events: { time: string; type: string; target: string; reason: string; message: string }[];
}
interface VerifyResult {
  healthy: boolean;
  checked_at: string;
  checks: { check: string; value: number; threshold: string; pass: boolean }[];
}

const isError = (r: unknown): r is { error: string } => Boolean(r && typeof r === "object" && "error" in (r as object));

const num = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : String(Math.round(v * 100) / 100));

/** One line that says what a tool call returned. Used in the activity feed. */
export function summarize(e: Evidence): string {
  const r = e.result;
  if (isError(r)) return `Error: ${r.error}`;
  switch (e.tool) {
    case "query_metrics": {
      const m = r as MetricResult;
      return `${m.stats.first === m.stats.last ? "flat at" : `${num(m.stats.first)} to`} ${num(m.stats.last)} ${m.unit} over ${m.window_minutes} min (min ${num(m.stats.min)}, max ${num(m.stats.max)})`;
    }
    case "search_logs": {
      const l = r as LogsResult;
      return l.total_matches ? `${l.total_matches} matching lines, first at ${l.first_match_at}` : "no matching lines";
    }
    case "list_recent_changes": {
      const c = r as ChangesResult;
      return c.changes.length ? `${c.changes.length} changes, latest: ${c.changes[c.changes.length - 1].service} ${c.changes[c.changes.length - 1].kind} at ${c.changes[c.changes.length - 1].time}` : "no changes in window";
    }
    case "get_k8s_state": {
      const k = r as K8sResult;
      const bad = (k.pods ?? []).filter((p) => p.status !== "Running").length;
      return `${k.kind} ${k.target}: ${(k.pods ?? []).length} pods${bad ? `, ${bad} not running` : ", all running"}${k.conditions?.some((c) => /DiskPressure=True/.test(c)) ? ", DiskPressure" : ""}`;
    }
    case "get_k8s_events": {
      const ev = r as EventsResult;
      const warnings = ev.events.filter((x) => x.type === "Warning").length;
      return `${ev.events.length} events, ${warnings} warnings`;
    }
    case "human_approval":
      return `operator decision: ${(r as { decision: string }).decision}`;
    case "execute_action":
      return String((r as { description?: string; error?: string }).description ?? (r as { error?: string }).error ?? "");
    case "verify_health": {
      const v = r as VerifyResult;
      return v.healthy ? "all health checks pass" : "health checks failing";
    }
  }
  return "";
}

export function evidenceTitle(e: Evidence): string {
  const a = e.args as Record<string, string | number | undefined>;
  switch (e.tool) {
    case "query_metrics":
      return `${a.service} / ${a.metric}`;
    case "search_logs":
      return `Logs: ${a.service}${a.level ? `, ${String(a.level).toUpperCase()}` : ""}${a.query ? `, "${a.query}"` : ""}`;
    case "list_recent_changes":
      return `Recent changes${a.service ? `: ${a.service}` : ""}`;
    case "get_k8s_state":
      return `Kubernetes state: ${a.target}`;
    case "get_k8s_events":
      return `Kubernetes events${a.target ? `: ${a.target}` : ""}`;
    case "human_approval":
      return "Human decision";
    case "execute_action":
      return "Executed action";
    case "verify_health":
      return "Verification";
  }
  return e.tool;
}

const LEVEL_TONE: Record<string, string> = { ERROR: "text-bad", WARN: "text-accent", INFO: "text-muted", DEBUG: "text-dim" };

function Body({ e, alertTime }: { e: Evidence; alertTime?: string }) {
  const r = e.result;
  if (isError(r)) return <p className="text-sm text-bad">{r.error}</p>;
  switch (e.tool) {
    case "query_metrics": {
      const m = r as MetricResult;
      return (
        <div>
          <MetricChart points={m.points} unit={m.unit} marker={alertTime} />
          <dl className="mt-1 grid grid-cols-4 gap-2 font-mono text-[11px] text-muted">
            {(["first", "last", "min", "max"] as const).map((k) => (
              <div key={k}>
                <dt className="text-dim">{k}</dt>
                <dd className="text-text">
                  {num(m.stats[k])} <span className="text-dim">{m.unit}</span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      );
    }
    case "search_logs": {
      const l = r as LogsResult;
      if (!l.lines.length) return <p className="text-sm text-muted">No matching lines.</p>;
      return (
        <div>
          <p className="mb-2 font-mono text-[11px] text-dim">
            {l.total_matches} matches, showing the latest {l.lines.length}
          </p>
          <ol className="scroll-thin max-h-56 space-y-1 overflow-auto rounded-md border border-line bg-bg p-2.5 font-mono text-[11.5px] leading-relaxed">
            {l.lines.map((line, i) => (
              <li key={i} className="grid grid-cols-[38px_44px_1fr] gap-2">
                <span className="text-dim">{line.time}</span>
                <span className={LEVEL_TONE[line.level] ?? "text-muted"}>{line.level}</span>
                <span className="break-words text-text/90">{line.message}</span>
              </li>
            ))}
          </ol>
        </div>
      );
    }
    case "list_recent_changes": {
      const c = r as ChangesResult;
      if (!c.changes.length) return <p className="text-sm text-muted">No changes in this window.</p>;
      return (
        <ol className="space-y-2">
          {c.changes.map((ch, i) => (
            <li key={i} className="grid grid-cols-[52px_1fr] gap-3 text-[13px]">
              <span className="pt-0.5 font-mono text-[11px] text-dim">{ch.time}</span>
              <div>
                <p>
                  <span className="font-medium">{ch.service}</span>{" "}
                  <span className="rounded border border-line px-1.5 py-px font-mono text-[10.5px] text-muted">{ch.kind}</span>{" "}
                  {ch.version ? (
                    <span className="font-mono text-[11.5px] text-muted">
                      {ch.previous_version ? `${ch.previous_version} to ` : ""}
                      {ch.version}
                    </span>
                  ) : null}
                </p>
                <p className="text-muted">{ch.description}</p>
              </div>
            </li>
          ))}
        </ol>
      );
    }
    case "get_k8s_state": {
      const k = r as K8sResult;
      const facts: [string, string][] = [
        ...Object.entries(k.spec ?? {}).map(([key, v]): [string, string] => [key, typeof v === "object" ? Object.entries(v as object).map(([a, b]) => `${a}=${b}`).join(", ") : String(v)]),
        ...Object.entries(k.hpa ?? {}).map(([key, v]): [string, string] => [`hpa.${key}`, String(v)]),
        ...(k.conditions ?? []).map((c): [string, string] => ["condition", c]),
      ];
      return (
        <div className="space-y-3">
          <dl className="grid gap-x-4 gap-y-1 font-mono text-[11.5px] sm:grid-cols-2">
            {facts.map(([key, v], i) => (
              <div key={i} className="flex gap-2">
                <dt className="shrink-0 text-dim">{key}</dt>
                <dd className={/ScalingLimited|DiskPressure=True|DEBUG/.test(v) ? "text-accent" : "text-text/90"}>{v}</dd>
              </div>
            ))}
          </dl>
          {k.pods?.length ? (
            <div className="scroll-thin overflow-x-auto rounded-md border border-line">
              <table className="w-full min-w-[420px] text-left font-mono text-[11.5px]">
                <thead className="text-dim">
                  <tr className="border-b border-line">
                    <th className="px-2.5 py-1.5 font-normal">pod</th>
                    <th className="px-2.5 py-1.5 font-normal">status</th>
                    <th className="px-2.5 py-1.5 font-normal">restarts</th>
                    <th className="px-2.5 py-1.5 font-normal">age</th>
                  </tr>
                </thead>
                <tbody>
                  {k.pods.map((p) => (
                    <tr key={p.name} className="border-b border-line/60 last:border-0 align-top">
                      <td className="px-2.5 py-1.5">
                        {p.name}
                        {p.last_state || p.notes ? <div className="text-dim">{[p.last_state, p.notes].filter(Boolean).join(". ")}</div> : null}
                      </td>
                      <td className={`px-2.5 py-1.5 ${p.status === "Running" ? "text-ok" : "text-bad"}`}>{p.status}</td>
                      <td className={`px-2.5 py-1.5 ${p.restarts > 0 ? "text-bad" : "text-muted"}`}>{p.restarts}</td>
                      <td className="px-2.5 py-1.5 text-muted">{p.age}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      );
    }
    case "get_k8s_events": {
      const ev = r as EventsResult;
      if (!ev.events.length) return <p className="text-sm text-muted">No events in this window.</p>;
      return (
        <ol className="space-y-1.5 font-mono text-[11.5px] leading-relaxed">
          {ev.events.map((x, i) => (
            <li key={i} className="grid grid-cols-[38px_1fr] gap-2">
              <span className="text-dim">{x.time}</span>
              <span>
                <span className={x.type === "Warning" ? "text-accent" : "text-muted"}>{x.reason}</span> <span className="text-text/90">{x.message}</span>
              </span>
            </li>
          ))}
        </ol>
      );
    }
    case "human_approval": {
      const h = r as { decision: string; note: string | null; decided_at: string };
      return (
        <p className="text-[13px]">
          <span className={h.decision === "approve" ? "text-ok" : "text-bad"}>{h.decision === "approve" ? "Approved" : "Rejected"}</span>
          <span className="text-dim"> at {h.decided_at}</span>
          {h.note ? `: ${h.note}` : ""}
        </p>
      );
    }
    case "execute_action": {
      const x = r as { status: string; description?: string; error?: string; executed_at?: string };
      return (
        <p className="text-[13px]">
          <span className={x.status === "executed" ? "text-ok" : "text-bad"}>{x.status}</span>
          {x.executed_at ? <span className="text-dim"> at {x.executed_at}</span> : null}: {x.description ?? x.error} <span className="text-dim">(simulated)</span>
        </p>
      );
    }
    case "verify_health": {
      const v = r as VerifyResult;
      return (
        <ul className="space-y-1.5 text-[13px]">
          {v.checks.map((c) => (
            <li key={c.check} className="flex items-baseline justify-between gap-3">
              <span>{c.check}</span>
              <span className={`font-mono text-[12px] ${c.pass ? "text-ok" : "text-bad"}`}>
                {num(c.value)} ({c.threshold}) {c.pass ? "pass" : "fail"}
              </span>
            </li>
          ))}
        </ul>
      );
    }
  }
  return <pre className="overflow-auto text-[11px] text-muted">{JSON.stringify(r, null, 2)}</pre>;
}

export function EvidenceCard({ e, alertTime, highlighted }: { e: Evidence; alertTime?: string; highlighted?: boolean }) {
  return (
    <article id={`ev-${e.id}`} className={`rise scroll-mt-24 rounded-lg border bg-panel p-3.5 transition-colors ${highlighted ? "border-accent" : "border-line"}`}>
      <header className="mb-2.5 flex items-center justify-between gap-3">
        <h4 className="min-w-0 truncate text-[13px] font-medium">{evidenceTitle(e)}</h4>
        <span className="shrink-0 rounded border border-line-strong px-1.5 py-px font-mono text-[11px] text-accent">{e.id}</span>
      </header>
      <Body e={e} alertTime={alertTime} />
    </article>
  );
}

export function EvidencePanel({ evidence, alertTime, selected }: { evidence: Evidence[]; alertTime?: string; selected?: string }) {
  if (!evidence.length) {
    return (
      <div className="rounded-lg border border-dashed border-line p-8 text-center text-sm text-muted">
        Evidence appears here as the investigators call tools: metric charts, log excerpts, change history and cluster state. Each item gets an id that the report must cite.
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {evidence.map((e) => (
        <EvidenceCard key={e.id} e={e} alertTime={alertTime} highlighted={selected === e.id} />
      ))}
    </div>
  );
}
