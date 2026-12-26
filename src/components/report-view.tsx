"use client";

import { useState } from "react";
import { Cited, CiteChip } from "./cited";
import { SeverityBadge } from "./feed";
import { CheckIcon, CopyIcon } from "./icons";
import type { RunView } from "./run-state";

const STATUS_TONE: Record<string, string> = { resolved: "text-ok border-ok/40", mitigated: "text-accent border-accent/40", unresolved: "text-bad border-bad/40" };

export function ReportView({ run, onCite }: { run: RunView; onCite: (id: string) => void }) {
  const [copied, setCopied] = useState(false);
  if (!run.report) {
    return (
      <div className="rounded-lg border border-dashed border-line p-8 text-center text-sm text-muted">
        The incident report is written at the end of the run, then checked against the evidence by a reviewer. Every timeline entry has to cite evidence that exists.
      </div>
    );
  }
  const { report, markdown, attempt } = run.report;
  const review = run.reviews[run.reviews.length - 1];
  const reviewing = !review || review.attempt < attempt;
  const known = new Set(run.evidence.map((e) => e.id));
  const cites = (ids: string[]) => ids.map((id) => <CiteChip key={id} id={id} onCite={onCite} missing={!known.has(id)} />);

  return (
    <article className="rounded-lg border border-line bg-panel">
      <header className="border-b border-line p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <SeverityBadge severity={report.severity} />
          <span className={`rounded border px-1.5 py-px font-mono text-[11px] ${STATUS_TONE[report.resolution_status]}`}>{report.resolution_status}</span>
          {reviewing ? (
            <span className="font-mono text-[11px] text-dim">draft {attempt}, in review</span>
          ) : review.approved ? (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-ok">
              <CheckIcon width={12} height={12} /> reviewed against evidence{attempt > 1 ? ` (draft ${attempt})` : ""}
            </span>
          ) : (
            <span className="font-mono text-[11px] text-bad">review failed: shipped as unverified</span>
          )}
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(markdown).catch(() => undefined);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1 text-[12px] text-muted hover:border-line-strong hover:text-text"
          >
            <CopyIcon width={13} height={13} /> {copied ? "Copied" : "Copy markdown"}
          </button>
        </div>
        <h3 className="mt-3 text-[18px] font-semibold leading-snug tracking-tight">{report.title}</h3>
        <p className="mt-2 text-[14px] leading-relaxed text-text/90">{report.summary}</p>
      </header>

      <div className="space-y-5 p-4 sm:p-5">
        <section>
          <h4 className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">Root cause</h4>
          <p className="mt-1.5 text-[14px] leading-relaxed">
            <Cited text={report.root_cause.statement} onCite={onCite} known={known} /> {cites(report.root_cause.evidence_ids)}
          </p>
        </section>

        <section>
          <h4 className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">Timeline (UTC)</h4>
          <ol className="mt-2 space-y-0">
            {report.timeline.map((t, i) => (
              <li key={i} className="relative grid grid-cols-[48px_1fr] gap-3 pb-3 last:pb-0">
                <span className="font-mono text-[12px] text-accent">{t.time}</span>
                <div className="relative border-l border-line pl-4">
                  <span className="absolute -left-[3.5px] top-[7px] h-1.5 w-1.5 rounded-full bg-line-strong" />
                  <p className="text-[13.5px] leading-relaxed">
                    <Cited text={t.event} onCite={onCite} known={known} /> {cites(t.evidence_ids)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section>
          <h4 className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">Actions taken</h4>
          <ul className="mt-1.5 space-y-1 text-[13.5px]">
            {(report.actions_taken.length ? report.actions_taken : ["None."]).map((a, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-dim">-</span>
                {a}
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h4 className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">Follow ups</h4>
          <ul className="mt-1.5 space-y-1.5 text-[13.5px]">
            {report.follow_ups.map((f, i) => (
              <li key={i} className="flex gap-2.5">
                <span className="mt-[3px] h-3.5 w-3.5 shrink-0 rounded-[4px] border border-line-strong" aria-hidden="true" />
                {f}
              </li>
            ))}
          </ul>
        </section>

        {run.reviews.some((r) => !r.approved) ? (
          <section className="rounded-md border border-line bg-bg p-3">
            <h4 className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">Review history</h4>
            <ul className="mt-1.5 space-y-1 text-[12.5px] text-muted">
              {run.reviews.map((r, i) => (
                <li key={i}>
                  <span className={r.approved ? "text-ok" : "text-bad"}>Draft {r.attempt} {r.approved ? "approved" : "rejected"}.</span> {[...r.citationIssues, ...r.unsupported_claims].join(" ") || r.notes}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </article>
  );
}
