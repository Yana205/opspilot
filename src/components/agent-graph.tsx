import type { NodeName } from "@/lib/graph/events";
import type { NodeStatus, NodeView } from "./run-state";

interface Box {
  id: NodeName;
  label: string;
  role: string;
  x: number;
  y: number;
}

const W = 100;
const H = 44;
const ROW = 126;
// Column centres. The investigator column gets extra room for the fan out curves.
const XS = [62, 180, 332, 474, 588, 702, 816, 930, 1044, 1158];
const col = (i: number) => XS[i];

const BOXES: Box[] = [
  { id: "triage", label: "Triage", role: "classify", x: col(0), y: ROW },
  { id: "supervisor", label: "Supervisor", role: "route", x: col(1), y: ROW },
  { id: "metrics_investigator", label: "Metrics", role: "tools", x: col(2), y: 58 },
  { id: "logs_investigator", label: "Logs", role: "tools", x: col(2), y: 194 },
  { id: "runbook", label: "Runbook", role: "retrieve", x: col(3), y: ROW },
  { id: "planner", label: "Planner", role: "propose", x: col(4), y: ROW },
  { id: "approval", label: "Approval", role: "human", x: col(5), y: ROW },
  { id: "execute", label: "Execute", role: "allowlist", x: col(6), y: ROW },
  { id: "verify", label: "Verify", role: "health checks", x: col(7), y: ROW },
  { id: "reporter", label: "Reporter", role: "write", x: col(8), y: ROW },
  { id: "reviewer", label: "Reviewer", role: "check", x: col(9), y: ROW },
];

interface Edge {
  from: NodeName;
  to: NodeName;
  d: string;
  label?: { text: string; x: number; y: number };
  both?: boolean;
  dashed?: boolean;
}

const straight = (a: number, b: number) => `M${col(a) + W / 2} ${ROW} L${col(b) - W / 2 - 5} ${ROW}`;

const EDGES: Edge[] = [
  { from: "triage", to: "supervisor", d: straight(0, 1) },
  { from: "supervisor", to: "metrics_investigator", d: `M${col(1) + W / 2 + 5} ${ROW - 10} C ${col(1) + W / 2 + 30} ${ROW - 10}, ${col(2) - W / 2 - 34} 58, ${col(2) - W / 2 - 6} 58`, both: true },
  { from: "supervisor", to: "logs_investigator", d: `M${col(1) + W / 2 + 5} ${ROW + 10} C ${col(1) + W / 2 + 30} ${ROW + 10}, ${col(2) - W / 2 - 34} 194, ${col(2) - W / 2 - 6} 194`, both: true },
  { from: "supervisor", to: "runbook", d: straight(1, 3) },
  { from: "runbook", to: "planner", d: straight(3, 4) },
  { from: "planner", to: "approval", d: straight(4, 5) },
  { from: "approval", to: "execute", d: straight(5, 6) },
  { from: "execute", to: "verify", d: straight(6, 7) },
  { from: "verify", to: "reporter", d: straight(7, 8) },
  { from: "reporter", to: "reviewer", d: straight(8, 9) },
  {
    from: "reviewer",
    to: "reporter",
    d: `M${col(9)} ${ROW - H / 2 - 4} C ${col(9)} 62, ${col(8)} 62, ${col(8)} ${ROW - H / 2 - 6}`,
    label: { text: "rejected: one retry", x: (col(8) + col(9)) / 2, y: 60 },
    dashed: true,
  },
  {
    from: "approval",
    to: "reporter",
    // Leaves and lands off centre so it does not run through the captions under the two nodes.
    d: `M${col(5) + 42} ${ROW + H / 2 + 4} C ${col(5) + 42} 214, ${col(8) - 42} 214, ${col(8) - 42} ${ROW + H / 2 + 6}`,
    label: { text: "rejected: nothing runs", x: (col(5) + col(8)) / 2, y: 206 },
    dashed: true,
  },
];

const STROKE: Record<NodeStatus, string> = {
  idle: "var(--color-line-strong)",
  active: "var(--color-accent)",
  waiting: "var(--color-accent)",
  done: "#4a5a66",
  error: "var(--color-bad)",
};

function caption(view: NodeView | undefined, box: Box): string {
  if (!view || view.status === "idle") return box.role;
  if (view.status === "waiting") return "waiting for you";
  if (view.status === "active") return "running";
  const seconds = view.durationMs >= 100 ? `${(view.durationMs / 1000).toFixed(1)}s` : `${view.durationMs}ms`;
  return view.runs > 1 ? `${view.runs} runs, ${seconds}` : seconds;
}

/**
 * The agent graph. With `nodes` it is live (nodes light up as they run);
 * without, it is a static diagram for the architecture page.
 */
export function AgentGraph({ nodes }: { nodes?: Record<NodeName, NodeView> }) {
  const status = (id: NodeName): NodeStatus => nodes?.[id]?.status ?? "idle";
  return (
    <div className="scroll-thin overflow-x-auto">
      <svg viewBox="0 0 1220 248" className="h-auto w-full min-w-[860px]" role="img" aria-label="Agent graph: triage, supervisor, two parallel investigators, runbook, planner, human approval, execute, verify, reporter and reviewer">
        <defs>
          <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M1 1l6 3-6 3" fill="none" stroke="context-stroke" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
          </marker>
        </defs>
        {EDGES.map((edge) => {
          const to = status(edge.to);
          const from = status(edge.from);
          const flowing = to === "active" || (edge.both && from === "active" && to === "done");
          const walked = (from === "done" || from === "active") && (to === "done" || to === "waiting");
          const color = flowing ? "var(--color-accent)" : walked ? "#5b6b78" : "var(--color-line-strong)";
          return (
            <g key={`${edge.from}-${edge.to}`}>
              <path
                d={edge.d}
                fill="none"
                stroke={color}
                strokeWidth={flowing ? 1.6 : 1.2}
                strokeDasharray={edge.dashed && !flowing ? "3 4" : undefined}
                className={flowing ? "edge-flow" : undefined}
                markerEnd="url(#arrow)"
                markerStart={edge.both ? "url(#arrow)" : undefined}
              />
              {edge.label ? (
                <text x={edge.label.x} y={edge.label.y} textAnchor="middle" className="fill-dim font-mono text-[9.5px]">
                  {edge.label.text}
                </text>
              ) : null}
            </g>
          );
        })}
        {BOXES.map((box) => {
          const s = status(box.id);
          const view = nodes?.[box.id];
          const lit = s === "active" || s === "waiting";
          return (
            <g key={box.id} transform={`translate(${box.x - W / 2} ${box.y - H / 2})`}>
              {lit ? <rect x={-4} y={-4} width={W + 8} height={H + 8} rx={12} fill="var(--color-accent)" opacity={0.12} className="node-pulse" /> : null}
              <rect
                width={W}
                height={H}
                rx={9}
                fill={lit ? "#1c1a12" : "var(--color-panel)"}
                stroke={STROKE[s]}
                strokeWidth={lit ? 1.6 : 1.1}
                strokeDasharray={s === "waiting" || (box.id === "approval" && s === "idle") ? "4 3" : undefined}
              />
              <text x={W / 2} y={H / 2 + 4.5} textAnchor="middle" className={`text-[12.5px] font-medium ${s === "idle" ? "fill-muted" : s === "error" ? "fill-bad" : "fill-text"}`}>
                {box.label}
              </text>
              {s === "done" ? (
                <g transform={`translate(${W - 15} 7)`}>
                  <circle cx="4" cy="4" r="6" fill="var(--color-panel)" />
                  <path d="M1 4.300l2.200 2.200 4-4.600" fill="none" stroke="var(--color-ok)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </g>
              ) : null}
              <text x={W / 2} y={H + 14} textAnchor="middle" className={`font-mono text-[9.5px] ${lit ? "fill-accent" : "fill-dim"}`}>
                {caption(view, box)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
