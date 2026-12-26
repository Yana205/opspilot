/** Structured JSON logs on stdout, one object per line, ready for a log shipper. */

type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function threshold(): number {
  const level = (process.env.LOG_LEVEL ?? "info").toLowerCase() as Level;
  if (process.env.VITEST && !process.env.LOG_LEVEL) return 100;
  return ORDER[level] ?? ORDER.info;
}

function write(level: Level, msg: string, fields?: Record<string, unknown>) {
  if (ORDER[level] < threshold()) return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, service: "opspilot", msg, ...fields });
  if (level === "error" || level === "warn") console.error(line);
  else console.log(line);
}

export const logger = {
  debug: (msg: string, fields?: Record<string, unknown>) => write("debug", msg, fields),
  info: (msg: string, fields?: Record<string, unknown>) => write("info", msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => write("warn", msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => write("error", msg, fields),
};

export interface SpanRecord {
  trace_id: string;
  span_id: string;
  parent_span_id?: string;
  name: string;
  kind: "run" | "node" | "llm" | "tool";
  start_ms: number;
  duration_ms: number;
  status: "ok" | "error";
  attributes: Record<string, string | number | boolean | undefined>;
}

/**
 * Logs a finished span in an OpenTelemetry-like shape (trace_id, span_id,
 * parent_span_id, attributes). An OTLP exporter can replace this function.
 */
export function logSpan(span: SpanRecord) {
  write("info", "span", { ...span });
}

let counter = 0;
export function newSpanId(): string {
  counter = (counter + 1) % 0xffffff;
  return (Date.now().toString(16).slice(-8) + counter.toString(16).padStart(6, "0") + Math.floor(Math.random() * 255).toString(16).padStart(2, "0")).slice(0, 16);
}
