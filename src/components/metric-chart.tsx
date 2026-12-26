/** A small dependency-free line chart for one metric series. */
export function MetricChart({ points, unit, marker, tone = "accent" }: { points: [string, number][]; unit: string; marker?: string; tone?: "accent" | "ok" }) {
  const width = 520;
  const height = 132;
  const pad = { top: 10, right: 12, bottom: 22, left: 46 };
  const values = points.map((p) => p[1]);
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || Math.max(Math.abs(max), 1) * 0.1;
  const lo = Math.max(0, min - span * 0.12);
  const hi = max + span * 0.12;
  const x = (i: number) => pad.left + (i / Math.max(points.length - 1, 1)) * (width - pad.left - pad.right);
  const y = (v: number) => pad.top + (1 - (v - lo) / (hi - lo || 1)) * (height - pad.top - pad.bottom);
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)} ${y(p[1]).toFixed(1)}`).join(" ");
  const area = `${line} L${x(points.length - 1).toFixed(1)} ${height - pad.bottom} L${x(0).toFixed(1)} ${height - pad.bottom} Z`;
  const color = tone === "ok" ? "var(--color-ok)" : "var(--color-accent)";
  const fmt = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2).replace(/\.?0+$/, ""));
  const ticks = [lo + (hi - lo) * 0.1, (lo + hi) / 2, hi - (hi - lo) * 0.1];
  const markerIndex = marker ? points.findIndex((p) => p[0] >= marker) : -1;
  const labelEvery = Math.ceil(points.length / 5);
  const id = `g-${tone}`;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={`Line chart, ${points.length} points from ${fmt(values[0])} to ${fmt(values[values.length - 1])} ${unit}`}>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke="var(--color-line)" strokeWidth="1" />
          <text x={pad.left - 8} y={y(t) + 3} textAnchor="end" className="fill-dim font-mono text-[9.5px]">
            {fmt(t)}
          </text>
        </g>
      ))}
      {markerIndex > 0 ? (
        <g>
          <line x1={x(markerIndex)} x2={x(markerIndex)} y1={pad.top} y2={height - pad.bottom} stroke="var(--color-muted)" strokeDasharray="2 3" strokeWidth="1" />
          <text x={x(markerIndex) - 4} y={pad.top + 8} textAnchor="end" className="fill-muted font-mono text-[9px]">
            alert
          </text>
        </g>
      ) : null}
      <path d={area} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
      {points.map((p, i) =>
        i % labelEvery === 0 || i === points.length - 1 ? (
          <text key={p[0] + i} x={x(i)} y={height - 6} textAnchor={i === points.length - 1 ? "end" : i === 0 ? "start" : "middle"} className="fill-dim font-mono text-[9.5px]">
            {p[0]}
          </text>
        ) : null,
      )}
    </svg>
  );
}
