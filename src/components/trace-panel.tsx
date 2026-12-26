"use client";

import { NODE_LABELS, NODE_ORDER, type RunView } from "./run-state";

const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)}s` : `${Math.round(v)}ms`);
export const usd = (v: number) => (v === 0 ? "$0" : v < 0.01 ? `$${v.toFixed(4)}` : `$${v.toFixed(3)}`);

/** Per node latency, tokens and cost, plus a waterfall of node spans. Built from the same events the server logs as spans. */
export function TracePanel({ run }: { run: RunView }) {
  const used = NODE_ORDER.filter((n) => run.nodes[n].runs > 0);
  if (!used.length) {
    return <div className="rounded-lg border border-dashed border-line p-8 text-center text-sm text-muted">The trace shows latency, tokens and estimated cost per graph node once a run starts.</div>;
  }
  // Collapse the wait for a human so the waterfall shows agent time only.
  const spans = run.spans.filter((s) => s.end !== undefined && s.node !== "approval") as { node: (typeof NODE_ORDER)[number]; start: number; end: number }[];
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  const placed = sorted.reduce<{ items: ((typeof sorted)[number] & { from: number; to: number })[]; offset: number; cursor: number }>(
    (acc, s) => {
      const offset = s.start - acc.cursor > 1500 ? acc.offset + (s.start - acc.cursor) : acc.offset;
      return { items: [...acc.items, { ...s, from: s.start - offset, to: s.end - offset }], offset, cursor: Math.max(acc.cursor, s.end) };
    },
    { items: [], offset: 0, cursor: sorted[0]?.start ?? 0 },
  ).items;
  const t0 = placed[0]?.from ?? 0;
  const total = Math.max(1, (placed.length ? Math.max(...placed.map((p) => p.to)) : 1) - t0);

  return (
    <div className="space-y-3">
      <section className="rounded-lg border border-line bg-panel p-4">
        <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">Waterfall (agent time, human wait removed)</p>
        <div className="mt-3 space-y-1.5">
          {used.filter((n) => n !== "approval").map((n) => (
            <div key={n} className="grid grid-cols-[112px_1fr] items-center gap-3 sm:grid-cols-[150px_1fr]">
              <span className="truncate text-[12px] text-muted">{NODE_LABELS[n]}</span>
              <div className="relative h-3.5 rounded-sm bg-bg">
                {placed
                  .filter((p) => p.node === n)
                  .map((p, i) => (
                    <span
                      key={i}
                      title={`${NODE_LABELS[n]}: ${ms(p.to - p.from)}`}
                      className="absolute top-0 h-full rounded-sm bg-accent/80"
                      style={{ left: `${((p.from - t0) / total) * 100}%`, width: `${Math.max(0.6, ((p.to - p.from) / total) * 100)}%` }}
                    />
                  ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="scroll-thin overflow-x-auto rounded-lg border border-line bg-panel">
        <table className="w-full min-w-[520px] text-left text-[12.5px]">
          <thead className="font-mono text-[11px] text-dim">
            <tr className="border-b border-line">
              <th className="px-3 py-2 font-normal">node</th>
              <th className="px-3 py-2 text-right font-normal">runs</th>
              <th className="px-3 py-2 text-right font-normal">latency</th>
              <th className="px-3 py-2 text-right font-normal">model calls</th>
              <th className="px-3 py-2 text-right font-normal">tool calls</th>
              <th className="px-3 py-2 text-right font-normal">tokens in / out</th>
              <th className="px-3 py-2 text-right font-normal">est. cost</th>
            </tr>
          </thead>
          <tbody className="font-mono">
            {used.map((n) => {
              const v = run.nodes[n];
              return (
                <tr key={n} className="border-b border-line/60 last:border-0">
                  <td className="px-3 py-1.5 font-sans">{NODE_LABELS[n]}</td>
                  <td className="px-3 py-1.5 text-right text-muted">{v.runs}</td>
                  <td className="px-3 py-1.5 text-right">{ms(v.durationMs)}</td>
                  <td className="px-3 py-1.5 text-right text-muted">{v.llmCalls || "-"}</td>
                  <td className="px-3 py-1.5 text-right text-muted">{v.toolCalls || "-"}</td>
                  <td className="px-3 py-1.5 text-right text-muted">{v.llmCalls ? `${v.inputTokens.toLocaleString("en-US")} / ${v.outputTokens.toLocaleString("en-US")}` : "-"}</td>
                  <td className="px-3 py-1.5 text-right text-muted">{v.llmCalls ? usd(v.costUsd) : "-"}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="font-mono">
            <tr className="border-t border-line-strong">
              <td className="px-3 py-2 font-sans font-medium">Total</td>
              <td />
              <td className="px-3 py-2 text-right">{ms(run.activeMs)}</td>
              <td className="px-3 py-2 text-right">{run.usage.llmCalls}</td>
              <td className="px-3 py-2 text-right">{run.usage.toolCalls}</td>
              <td className="px-3 py-2 text-right">
                {run.usage.inputTokens.toLocaleString("en-US")} / {run.usage.outputTokens.toLocaleString("en-US")}
              </td>
              <td className="px-3 py-2 text-right">{usd(run.usage.costUsd)}</td>
            </tr>
          </tfoot>
        </table>
      </section>
      <p className="text-[12px] leading-relaxed text-dim">
        {run.provider === "mock"
          ? "Simulated model: token counts are estimated from text length and cost is zero."
          : "Token counts come from the provider. Cost is an estimate from list prices, not billing data."}{" "}
        The server also writes one structured log line per span (trace id, span id, parent, duration, tokens), which is what a tracing backend would ingest.
      </p>
    </div>
  );
}
