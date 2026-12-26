"use client";

import { useEffect, useRef, useState } from "react";
import type { PublicScenario } from "@/lib/sim/scenarios";
import { AgentGraph } from "./agent-graph";
import { EvidencePanel } from "./evidence";
import { Feed, SeverityBadge } from "./feed";
import { AlertIcon, PlayIcon, RetryIcon } from "./icons";
import { PlanPanel } from "./plan-panel";
import { ReportView } from "./report-view";
import type { RunView } from "./run-state";
import { ScenarioPicker } from "./scenario-picker";
import { TracePanel, usd } from "./trace-panel";
import { useRun } from "./use-run";

export interface ProviderOption {
  id: string;
  label: string;
  live: boolean;
}

type Tab = "evidence" | "plan" | "report" | "trace";

const OUTCOME: Record<string, { label: string; tone: string }> = {
  resolved: { label: "Resolved and verified", tone: "text-ok border-ok/40" },
  unresolved: { label: "Not resolved", tone: "text-bad border-bad/40" },
  declined: { label: "Plan rejected, nothing executed", tone: "text-muted border-line-strong" },
  closed: { label: "Closed without action", tone: "text-muted border-line-strong" },
  failed: { label: "Run failed", tone: "text-bad border-bad/40" },
};

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

const compact = (n: number) => (n >= 10_000 ? `${(n / 1000).toFixed(1)}k` : n.toLocaleString("en-US"));

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-dim">{label}</dt>
      <dd className="truncate font-mono text-[13px] text-text" title={hint}>
        {value}
      </dd>
    </div>
  );
}

function ProviderBadge({ run }: { run: RunView }) {
  const live = run.provider !== "mock";
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] ${live ? "border-accent/50 text-accent" : "border-line-strong text-muted"}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${live ? "bg-accent" : "bg-dim"}`} />
      {run.providerLabel}
    </span>
  );
}

export function Console({ scenarios, providers }: { scenarios: PublicScenario[]; providers: ProviderOption[] }) {
  const { run, start, decide, reset } = useRun();
  const [scenarioId, setScenarioId] = useState(scenarios[0]?.id ?? "");
  const [provider, setProvider] = useState("mock");
  const [tab, setTab] = useState<Tab>("evidence");
  const [selected, setSelected] = useState<string>();
  const panel = useRef<HTMLDivElement>(null);
  const now = useNow(run.status === "running");

  // Follow the run: show the plan when approval is needed, the report when it lands.
  // State is adjusted during render (not in an effect) so there is no extra paint.
  const phase: Tab | "other" = run.report ? "report" : run.status === "awaiting_approval" ? "plan" : "other";
  const [seenPhase, setSeenPhase] = useState(phase);
  if (phase !== seenPhase) {
    setSeenPhase(phase);
    if (phase !== "other") setTab(phase);
  }

  const cite = (id: string) => {
    setTab("evidence");
    setSelected(id);
    requestAnimationFrame(() => document.getElementById(`ev-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
  };

  const launch = () => {
    setTab("evidence");
    setSelected(undefined);
    window.scrollTo({ top: 0 });
    void start(scenarioId, provider);
  };

  if (run.status === "idle") {
    const chosen = providers.find((p) => p.id === provider);
    return (
      <div className="relative">
        <div className="backdrop pointer-events-none absolute inset-x-0 top-0 h-[420px]" aria-hidden="true" />
        <div className="relative mx-auto max-w-[1320px] px-4 pb-6 pt-10 sm:px-6 sm:pt-12">
          <p className="font-mono text-[11.5px] uppercase tracking-[0.14em] text-accent">Multi-agent incident response</p>
          <h1 className="mt-3 max-w-4xl text-[28px] font-semibold leading-[1.15] tracking-tight sm:text-[36px]">
            A team of agents investigates an alert, proposes a fix, and waits for your approval before touching anything.
          </h1>
          <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-muted">
            A LangGraph supervisor routes each alert through triage, two investigators that query metrics, logs and cluster state in parallel, a runbook lookup and a remediation planner. You approve or reject the plan, the result is verified, and a reviewer checks the report against the evidence. The environment is a deterministic simulator: all data is synthetic.
          </p>

          <section className="mt-10" aria-labelledby="pick">
            <div className="flex items-end justify-between gap-4">
              <h2 id="pick" className="text-[13px] font-medium text-muted">
                1. Pick an incident
              </h2>
            </div>
            <div className="mt-3">
              <ScenarioPicker scenarios={scenarios} value={scenarioId} onChange={setScenarioId} />
            </div>
          </section>

          <section className="mt-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between" aria-labelledby="model">
            <div>
              <h2 id="model" className="text-[13px] font-medium text-muted">
                2. Choose the model
              </h2>
              <div role="radiogroup" aria-labelledby="model" className="mt-3 inline-flex rounded-lg border border-line bg-panel p-1">
                {providers.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={provider === p.id}
                    onClick={() => setProvider(p.id)}
                    className={`rounded-md px-3.5 py-1.5 text-[13px] transition-colors ${provider === p.id ? "bg-raised text-text shadow-[inset_0_0_0_1px_var(--color-line-strong)]" : "text-muted hover:text-text"}`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <p className="mt-2 max-w-xl text-[12.5px] leading-relaxed text-dim">
                {chosen?.live
                  ? "Live model on a free tier key. The agents decide for themselves which tools to call; expect pauses when the provider rate limits or is overloaded."
                  : providers.length > 1
                    ? "Scripted policy: instant, offline and identical every time. The graph, tools, approval gate and review loop all run for real; only the model's choices are replayed."
                    : "No model key is configured on this server, so runs use a scripted policy. The graph, tools, approval gate and review loop all run for real; only the model's choices are replayed."}
              </p>
            </div>
            <button
              type="button"
              onClick={launch}
              disabled={!scenarioId}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-accent px-6 text-[14px] font-semibold text-[#1a1304] transition hover:brightness-110 disabled:opacity-60"
            >
              <PlayIcon /> Run incident
            </button>
          </section>

          <section className="mt-12 rounded-xl border border-line bg-panel/60 p-4 sm:p-5" aria-labelledby="flow">
            <h2 id="flow" className="text-[13px] font-medium text-muted">
              How a run flows
            </h2>
            <div className="mt-3">
              <AgentGraph />
            </div>
            <dl className="mt-4 grid gap-4 border-t border-line pt-4 text-[13px] sm:grid-cols-3">
              <div>
                <dt className="font-medium">The model routes, code sets the bounds</dt>
                <dd className="mt-1 leading-relaxed text-muted">The supervisor picks the next step. Round limits, a call budget and timeouts are enforced outside the model.</dd>
              </div>
              <div>
                <dt className="font-medium">Nothing runs without a person</dt>
                <dd className="mt-1 leading-relaxed text-muted">The graph pauses at an interrupt. Only allowlisted actions with validated parameters can be executed after approval.</dd>
              </div>
              <div>
                <dt className="font-medium">Claims must cite evidence</dt>
                <dd className="mt-1 leading-relaxed text-muted">Each tool result gets an id. A report that cites a missing id, or claims a fix that verification did not measure, is sent back.</dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    );
  }

  const elapsed = run.activeMs + (run.segmentStart && run.status === "running" ? Math.max(0, now - run.segmentStart) : 0);
  const outcome = run.outcome ? OUTCOME[run.outcome] : undefined;
  const alert = run.scenario?.alert;
  const tabs: { id: Tab; label: string; count?: number; dot?: boolean }[] = [
    { id: "evidence", label: "Evidence", count: run.evidence.length },
    { id: "plan", label: "Plan", dot: run.status === "awaiting_approval" },
    { id: "report", label: "Report" },
    { id: "trace", label: "Trace" },
  ];

  return (
    <div className="mx-auto max-w-[1320px] px-4 pb-6 pt-5 sm:px-6">
      <section className="rounded-xl border border-line bg-panel p-4 sm:p-5" aria-label="Incident">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-dim">
              <span>{alert?.id}</span>
              <span>{alert?.service}</span>
              <span>fired {run.scenario?.firedAt.slice(11, 16)} UTC</span>
              <span>synthetic data</span>
            </p>
            <h1 className="mt-1.5 flex flex-wrap items-center gap-2.5 text-[19px] font-semibold leading-snug tracking-tight sm:text-[22px]">
              {alert?.title}
              {run.triage ? <SeverityBadge severity={run.triage.severity} /> : null}
            </h1>
            <p className="mt-1 break-words font-mono text-[12px] text-muted">{alert?.condition}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ProviderBadge run={run} />
            {outcome ? <span className={`rounded-full border px-2.5 py-1 font-mono text-[11px] ${outcome.tone}`}>{outcome.label}</span> : null}
            <button type="button" onClick={reset} className="inline-flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-[12.5px] text-muted hover:border-line-strong hover:text-text">
              <RetryIcon width={13} height={13} /> New incident
            </button>
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line pt-3.5 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Agent time" value={`${(elapsed / 1000).toFixed(1)}s`} hint="Excludes the wait for a human decision" />
          <Stat label="Model calls" value={`${run.usage.llmCalls} / ${run.limits.maxLlmCalls ?? "-"}`} hint="Used of the per run budget" />
          <Stat label="Tool calls" value={String(run.usage.toolCalls)} />
          <Stat
            label="Tokens in / out"
            value={`${run.usage.estimated ? "~" : ""}${compact(run.usage.inputTokens)} / ${compact(run.usage.outputTokens)}`}
            hint={`${run.usage.inputTokens.toLocaleString("en-US")} input, ${run.usage.outputTokens.toLocaleString("en-US")} output${run.usage.estimated ? " (estimated from text length)" : ""}`}
          />
          <Stat label="Est. cost" value={usd(run.usage.costUsd)} hint="Estimate from list prices, not billing data" />
          <Stat label="Model" value={run.lastModel ?? run.models[0] ?? "-"} hint={run.models.join(", ")} />
        </dl>

        <div className="mt-4 border-t border-line pt-4">
          <AgentGraph nodes={run.nodes} />
        </div>
      </section>

      {run.status === "error" ? (
        <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-bad/50 bg-[#1a0f0e] px-4 py-3 text-[13.5px]">
          <p className="flex items-start gap-2 text-bad">
            <AlertIcon className="mt-0.5 shrink-0" />
            <span>
              The run stopped: {run.error}
              {run.provider !== "mock" ? " Live models on a free tier are rate limited; the simulated model always works." : ""}
            </span>
          </p>
          <button type="button" onClick={() => start(run.scenario?.id ?? scenarioId, run.provider ?? provider)} className="rounded-md border border-line-strong px-3 py-1.5 text-[12.5px] hover:border-accent">
            Run again
          </button>
        </div>
      ) : null}

      {run.status === "awaiting_approval" ? (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-accent/60 bg-accent-soft px-4 py-3 text-[13.5px] lg:hidden">
          <p className="text-accent">The plan is waiting for your decision.</p>
          <button
            type="button"
            onClick={() => {
              setTab("plan");
              panel.current?.scrollIntoView({ behavior: "smooth" });
            }}
            className="shrink-0 rounded-md bg-accent px-3 py-1.5 text-[12.5px] font-semibold text-[#1a1304]"
          >
            Review plan
          </button>
        </div>
      ) : null}

      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <section className="min-w-0 rounded-xl border border-line bg-panel/60 p-4" aria-labelledby="activity">
          <h2 id="activity" className="mb-3 text-[13px] font-medium text-muted">
            Agent activity
          </h2>
          <Feed run={run} onCite={cite} />
        </section>

        <section ref={panel} className="min-w-0 scroll-mt-20" aria-label="Run details">
          <div role="tablist" aria-label="Run details" className="mb-3 flex gap-1 rounded-lg border border-line bg-panel p-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls={`panel-${t.id}`}
                onClick={() => setTab(t.id)}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] transition-colors ${tab === t.id ? "bg-raised text-text shadow-[inset_0_0_0_1px_var(--color-line-strong)]" : "text-muted hover:text-text"}`}
              >
                {t.label}
                {t.count ? <span className="font-mono text-[11px] text-dim">{t.count}</span> : null}
                {t.dot ? <span className="node-pulse h-1.5 w-1.5 rounded-full bg-accent" aria-label="needs attention" /> : null}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="scroll-thin lg:max-h-[calc(100dvh-11rem)] lg:overflow-y-auto lg:pr-1">
            {tab === "evidence" ? <EvidencePanel evidence={run.evidence} alertTime={run.scenario?.firedAt.slice(11, 16)} selected={selected} /> : null}
            {tab === "plan" ? <PlanPanel run={run} onDecide={decide} onCite={cite} /> : null}
            {tab === "report" ? <ReportView run={run} onCite={cite} /> : null}
            {tab === "trace" ? <TracePanel run={run} /> : null}
          </div>
        </section>
      </div>
    </div>
  );
}
