"use client";

import { useEffect, useRef, useState } from "react";
import { describeAction } from "@/lib/sim/actions";
import { Cited } from "./cited";
import { summarize } from "./evidence";
import { AlertIcon, CheckIcon, ChevronIcon, ClockIcon, DocIcon, RetryIcon, RouteIcon, ShieldIcon, ToolIcon, XIcon } from "./icons";
import { NODE_LABELS, type FeedItem, type RunView } from "./run-state";

const SEV_TONE: Record<string, string> = { SEV1: "border-bad/50 text-bad", SEV2: "border-accent/50 text-accent", SEV3: "border-line-strong text-text", SEV4: "border-line text-muted" };

export function SeverityBadge({ severity }: { severity: string }) {
  return <span className={`rounded border px-1.5 py-px font-mono text-[11px] ${SEV_TONE[severity] ?? "border-line text-muted"}`}>{severity}</span>;
}

function ToolRow({ item, onCite }: { item: Extract<FeedItem, { kind: "tool" }>; onCite: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const args = Object.entries(item.args)
    .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join(" ");
  return (
    <div className="rounded-md border border-line bg-panel">
      <div className="flex items-start gap-2 px-2.5 py-2">
        <ToolIcon className="mt-0.5 shrink-0 text-dim" />
        <div className="min-w-0 flex-1">
          <p className="break-words font-mono text-[12px]">
            <span className="text-text">{item.tool}</span> <span className="text-dim">{args}</span>
          </p>
          {item.evidence ? (
            <p className="mt-0.5 text-[12.5px] text-muted">
              {item.duplicate ? "Repeat of an earlier call. " : ""}
              {summarize(item.evidence)}
            </p>
          ) : (
            <p className="mt-0.5 text-[12.5px] text-dim">running</p>
          )}
        </div>
        {item.evidence ? (
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" onClick={() => onCite(item.evidence!.id)} className="rounded border border-line-strong px-1.5 py-px font-mono text-[11px] text-accent hover:border-accent hover:bg-accent-soft" title={`Show evidence ${item.evidence.id}`}>
              {item.evidence.id}
            </button>
            <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Toggle raw tool result" className="rounded p-1 text-dim hover:bg-raised hover:text-text">
              <ChevronIcon className={`transition-transform ${open ? "rotate-90" : ""}`} />
            </button>
          </div>
        ) : null}
      </div>
      {open && item.evidence ? (
        <pre className="scroll-thin max-h-64 overflow-auto border-t border-line bg-bg p-2.5 font-mono text-[11px] leading-relaxed text-muted">{JSON.stringify(item.evidence.result, null, 2)}</pre>
      ) : null}
    </div>
  );
}

function Row({ icon, children, tone = "text-dim" }: { icon: React.ReactNode; children: React.ReactNode; tone?: string }) {
  return (
    <div className="flex items-start gap-2 text-[13px] leading-relaxed">
      <span className={`mt-[3px] shrink-0 ${tone}`}>{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function Item({ item, onCite, known }: { item: FeedItem; onCite: (id: string) => void; known: Set<string> }) {
  switch (item.kind) {
    case "stage":
      return null;
    case "triage":
      return (
        <Row icon={<AlertIcon />}>
          <p className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={item.triage.severity} />
            <span className="text-muted">{item.triage.category.replace("_", " ")}</span>
            <span className="font-medium">{item.triage.affected_service}</span>
          </p>
          <p className="mt-1 text-muted">{item.triage.blast_radius}</p>
          <p className="text-muted">{item.triage.customer_impact}</p>
        </Row>
      );
    case "route": {
      const d = item.decision;
      const where = d.next === "investigate" ? `Investigate (round ${d.round}): ${d.investigators.length > 1 ? `${d.investigators.join(" + ")} in parallel` : d.investigators[0]}` : d.next === "remediate" ? "Root cause supported: move to runbook and plan" : "Close without action";
      return (
        <Row icon={<RouteIcon />} tone="text-accent">
          <p className="font-medium">{where}</p>
          <p className="text-muted">{d.reasoning}</p>
          {d.next === "investigate" ? <p className="text-muted">Focus: {d.focus}</p> : <p className="text-muted">Hypothesis: {d.hypothesis}</p>}
          <p className="font-mono text-[11px] text-dim">confidence {Math.round(Math.max(0, Math.min(1, d.confidence)) * 100)}%</p>
          {d.overridden ? <p className="mt-1 rounded border border-accent/40 bg-accent-soft px-2 py-1 text-[12px] text-accent">Guardrail override: {d.overridden}</p> : null}
        </Row>
      );
    }
    case "tool":
      return <ToolRow item={item} onCite={onCite} />;
    case "text":
      return (
        <p className={`rounded-md border-l-2 border-line-strong bg-panel/60 px-3 py-2 text-[13px] leading-relaxed text-text/90 ${item.done ? "" : "caret"}`}>
          <Cited text={item.text} onCite={onCite} known={item.done ? known : undefined} />
        </p>
      );
    case "runbook":
      return (
        <Row icon={<DocIcon />}>
          <p>
            {item.runbook.matches ? "Matched runbook" : "No runbook fits. Closest"}: <span className="font-medium">{item.runbook.title}</span>
          </p>
          <p className="text-muted">{item.runbook.why}</p>
          <p className="font-mono text-[11px] text-dim">
            keyword search: {item.runbook.candidates.map((c) => `${c.id} ${c.score}`).join(", ")}
          </p>
        </Row>
      );
    case "plan":
      return (
        <Row icon={<ShieldIcon />}>
          <p className="font-medium">{item.plan.summary}</p>
          <ul className="mt-1 space-y-0.5 font-mono text-[12px] text-muted">
            {item.plan.actions.map((a, i) => (
              <li key={i}>{describeAction(a)}</li>
            ))}
          </ul>
          {item.plan.blocked.map((b, i) => (
            <p key={i} className="mt-1 rounded border border-bad/40 px-2 py-1 text-[12px] text-bad">
              Blocked by the allowlist: {b.error}
            </p>
          ))}
        </Row>
      );
    case "waiting":
      return (
        <Row icon={<ClockIcon />} tone="text-accent">
          <p className="font-medium text-accent">Paused. The plan needs your decision before anything is executed.</p>
        </Row>
      );
    case "approval":
      return (
        <Row icon={item.approval.decision === "approve" ? <CheckIcon /> : <XIcon />} tone={item.approval.decision === "approve" ? "text-ok" : "text-bad"}>
          <p>
            <span className="font-medium">{item.approval.decision === "approve" ? "Approved" : "Rejected"}</span> by the operator
            {item.approval.note ? <span className="text-muted">: {item.approval.note}</span> : null}
          </p>
        </Row>
      );
    case "action":
      return (
        <Row icon={item.ok ? <CheckIcon /> : <XIcon />} tone={item.ok ? "text-ok" : "text-bad"}>
          <p>
            {item.description} <span className="text-dim">(simulated)</span>{" "}
            <button type="button" onClick={() => onCite(item.evidence.id)} className="rounded border border-line-strong px-1.5 py-px font-mono text-[11px] text-accent hover:border-accent">
              {item.evidence.id}
            </button>
          </p>
        </Row>
      );
    case "verification":
      return (
        <Row icon={item.verification.healthy ? <CheckIcon /> : <XIcon />} tone={item.verification.healthy ? "text-ok" : "text-bad"}>
          <p className="font-medium">{item.verification.healthy ? "Recovery confirmed" : "Not recovered"} at {item.verification.checkedAt}</p>
          <ul className="text-muted">
            {item.verification.checks.map((c) => (
              <li key={c.label}>
                {c.label}: <span className={`font-mono text-[12px] ${c.pass ? "text-ok" : "text-bad"}`}>{c.value}</span>
              </li>
            ))}
          </ul>
        </Row>
      );
    case "report":
      return (
        <Row icon={<DocIcon />}>
          <p>
            Draft {item.attempt}: <span className="font-medium">{item.title}</span>
          </p>
        </Row>
      );
    case "review":
      return (
        <Row icon={item.review.approved ? <CheckIcon /> : <XIcon />} tone={item.review.approved ? "text-ok" : "text-bad"}>
          <p className="font-medium">{item.review.approved ? "Report approved" : `Report rejected (draft ${item.review.attempt})`}</p>
          {[...item.review.citationIssues, ...item.review.unsupported_claims].map((issue, i) => (
            <p key={i} className="text-muted">
              {issue}
            </p>
          ))}
          {item.review.approved ? <p className="text-muted">{item.review.notes}</p> : null}
        </Row>
      );
    case "retry":
      return (
        <Row icon={<RetryIcon />}>
          <p className="text-[12.5px] text-muted">{item.message}</p>
        </Row>
      );
    case "error":
      return (
        <Row icon={<AlertIcon />} tone="text-bad">
          <p className="text-bad">{item.message}</p>
        </Row>
      );
  }
}

interface Block {
  key: string;
  node: FeedItem["node"] | null;
  items: FeedItem[];
}

/**
 * Groups the chronological feed into one block per node run, so the two
 * investigators that run in parallel each keep their own tool calls together.
 */
function toBlocks(feed: FeedItem[]): Block[] {
  const blocks: Block[] = [];
  const open = new Map<string, Block>();
  for (const item of feed) {
    if (item.kind === "error") {
      blocks.push({ key: item.key, node: null, items: [item] });
      continue;
    }
    let block = open.get(item.node);
    if (item.kind === "stage" || !block) {
      block = { key: item.key, node: item.node, items: [] };
      open.set(item.node, block);
      blocks.push(block);
      if (item.kind === "stage") continue;
    }
    block.items.push(item);
  }
  return blocks;
}

export function Feed({ run, onCite }: { run: RunView; onCite: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const known = new Set(run.evidence.map((e) => e.id));
  const blocks = toBlocks(run.feed);

  useEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [run.feed]);

  // Follow new output unless the reader scrolled up. Only real input changes that,
  // so a scroll event caused by our own scrollTop write cannot turn it off.
  const onUserScroll = () => {
    window.setTimeout(() => {
      const el = box.current;
      if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    }, 120);
  };

  return (
    <div
      ref={box}
      onWheel={onUserScroll}
      onTouchMove={onUserScroll}
      onKeyDown={onUserScroll}
      onMouseUp={onUserScroll}
      tabIndex={0}
      className="scroll-thin max-h-[70vh] space-y-2.5 overflow-y-auto pr-1 lg:max-h-[calc(100dvh-13rem)]"
      aria-live="polite"
      aria-label="Agent activity"
    >
      {blocks.map((block, index) => {
        const isLatest = block.node ? blocks.findLastIndex((b) => b.node === block.node) === index : false;
        const status = block.node && isLatest ? run.nodes[block.node].status : "done";
        if (!block.node) return <Item key={block.key} item={block.items[0]} onCite={onCite} known={known} />;
        return (
          <section key={block.key} className="rise rounded-lg border border-line bg-bg/40 p-3">
            <h3 className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
              <span
                className={`h-1.5 w-1.5 rounded-full ${status === "active" || status === "waiting" ? "node-pulse bg-accent" : status === "error" ? "bg-bad" : "bg-line-strong"}`}
                aria-hidden="true"
              />
              {NODE_LABELS[block.node]}
              {status === "active" ? <span className="font-mono normal-case tracking-normal text-accent">running</span> : null}
            </h3>
            <div className="space-y-2.5">
              {block.items.length ? block.items.map((item) => <Item key={item.key} item={item} onCite={onCite} known={known} />) : <p className="font-mono text-[11px] text-dim">thinking</p>}
            </div>
          </section>
        );
      })}
    </div>
  );
}
