"use client";

import { useState } from "react";
import { describeAction } from "@/lib/sim/actions";
import { CiteChip } from "./cited";
import { MetricChart } from "./metric-chart";
import { CheckIcon, XIcon } from "./icons";
import type { RunView } from "./run-state";

const RISK_TONE: Record<string, string> = { low: "text-ok border-ok/40", medium: "text-accent border-accent/40", high: "text-bad border-bad/40" };

export function PlanPanel({ run, onDecide, onCite }: { run: RunView; onDecide: (decision: "approve" | "reject", note?: string) => void; onCite: (id: string) => void }) {
  const [note, setNote] = useState("");
  const plan = run.plan;
  if (!plan) {
    return (
      <div className="rounded-lg border border-dashed border-line p-8 text-center text-sm text-muted">
        The remediation plan appears here once the root cause is supported by evidence. Nothing is executed without your approval.
      </div>
    );
  }
  const waiting = run.status === "awaiting_approval";
  const known = new Set(run.evidence.map((e) => e.id));
  const alertTime = run.scenario?.firedAt.slice(11, 16);
  return (
    <div className="space-y-3">
      <section className={`rounded-lg border bg-panel p-4 ${waiting ? "border-accent shadow-[0_0_0_4px_var(--color-accent-soft)]" : "border-line"}`} aria-labelledby="plan-title">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">{waiting ? "Approval required" : "Remediation plan"}</p>
          <span className={`rounded border px-1.5 py-px font-mono text-[11px] ${RISK_TONE[plan.risk] ?? "border-line text-muted"}`}>risk: {plan.risk}</span>
        </div>
        <h4 id="plan-title" className="mt-1.5 text-[15px] font-medium leading-snug">
          {plan.summary}
        </h4>

        <ol className="mt-3 space-y-2">
          {plan.actions.map((a, i) => (
            <li key={i} className="rounded-md border border-line bg-bg p-3">
              <p className="font-mono text-[12.5px] text-accent">
                {i + 1}. {describeAction(a)}
              </p>
              <p className="mt-1 break-all font-mono text-[11px] text-dim">
                {a.action}({Object.entries(a).filter(([k, v]) => !["action", "reason"].includes(k) && v !== undefined).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ")})
              </p>
              {a.reason ? <p className="mt-1.5 text-[13px] text-muted">{a.reason}</p> : null}
            </li>
          ))}
        </ol>
        {plan.blocked.map((b, i) => (
          <p key={i} className="mt-2 rounded border border-bad/40 px-2.5 py-1.5 text-[12.5px] text-bad">
            Removed by the allowlist: {b.error}
          </p>
        ))}

        <dl className="mt-3 space-y-2 text-[13px]">
          <div>
            <dt className="text-dim">Expected effect</dt>
            <dd className="text-text/90">{plan.expected_effect}</dd>
          </div>
          <div>
            <dt className="text-dim">Rollback</dt>
            <dd className="text-text/90">{plan.rollback_plan}</dd>
          </div>
          {plan.evidence_ids.length ? (
            <div>
              <dt className="text-dim">Based on</dt>
              <dd>
                {plan.evidence_ids.map((id) => (
                  <CiteChip key={id} id={id} onCite={onCite} missing={!known.has(id)} />
                ))}
              </dd>
            </div>
          ) : null}
        </dl>

        {waiting ? (
          <form
            className="mt-4 border-t border-line pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              onDecide("approve", note);
            }}
          >
            <label htmlFor="note" className="text-[12px] text-muted">
              Note for the incident record (optional)
            </label>
            <input
              id="note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={300}
              placeholder="For example: approved, checked DB headroom"
              className="mt-1 w-full rounded-md border border-line bg-bg px-3 py-2 text-[13px] placeholder:text-dim focus:border-accent focus:outline-none"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="submit" className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-[13px] font-semibold text-[#1a1304] hover:brightness-110">
                <CheckIcon /> Approve and execute
              </button>
              <button type="button" onClick={() => onDecide("reject", note)} className="inline-flex items-center gap-2 rounded-md border border-line-strong px-4 py-2 text-[13px] font-medium text-text hover:border-bad hover:text-bad">
                <XIcon /> Reject
              </button>
            </div>
            <p className="mt-2 text-[12px] text-dim">The graph is paused at a LangGraph interrupt. The simulator has not been touched yet.</p>
          </form>
        ) : run.approval ? (
          <p className={`mt-4 border-t border-line pt-3 text-[13px] ${run.approval.decision === "approve" ? "text-ok" : "text-bad"}`}>
            {run.approval.decision === "approve" ? "Approved and executed against the simulator." : "Rejected. Nothing was executed."}
            {run.approval.note ? <span className="text-muted"> Note: {run.approval.note}</span> : null}
          </p>
        ) : null}
      </section>

      {run.verification ? (
        <section className="rounded-lg border border-line bg-panel p-4">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">Verification at {run.verification.checkedAt}</p>
            <span className={`font-mono text-[11px] ${run.verification.healthy ? "text-ok" : "text-bad"}`}>{run.verification.healthy ? "recovered" : "not recovered"}</span>
          </div>
          <ul className="mt-2 space-y-1 text-[13px]">
            {run.verification.checks.map((c) => (
              <li key={c.label} className="flex items-baseline justify-between gap-3">
                <span>{c.label}</span>
                <span className={`font-mono text-[12px] ${c.pass ? "text-ok" : "text-bad"}`}>
                  {c.value} {c.pass ? "pass" : "fail"}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {run.verification.series.map((m) => (
              <figure key={`${m.service}-${m.metric}`} className="rounded-md border border-line bg-bg p-2">
                <figcaption className="mb-1 font-mono text-[11px] text-muted">
                  {m.service} / {m.metric}
                </figcaption>
                <MetricChart points={m.points} unit={m.unit} marker={alertTime} tone="ok" />
              </figure>
            ))}
          </div>
        </section>
      ) : null}
      {run.runbook ? (
        <section className="rounded-lg border border-line bg-panel p-4">
          <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">Runbook</p>
          <h4 className="mt-1 text-[14px] font-medium">{run.runbook.title}</h4>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-[13px] text-text/90 marker:text-dim">
            {run.runbook.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
          {run.runbook.cautions.length ? (
            <ul className="mt-2 space-y-1 text-[12.5px] text-muted">
              {run.runbook.cautions.map((c, i) => (
                <li key={i}>Caution: {c}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
