import { availableProviders, defaultProvider } from "@/lib/config";
import { getGraph } from "@/lib/graph/graph";
import { loadRunbooks } from "@/lib/runbooks/library";
import { SCENARIOS } from "@/lib/sim/scenarios";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Readiness: the graph compiles and the fixtures and runbooks are loadable. No model call is made. */
export async function GET() {
  const checks: Record<string, { ok: boolean; detail: string }> = {};
  const check = (name: string, fn: () => string) => {
    try {
      checks[name] = { ok: true, detail: fn() };
    } catch (err) {
      checks[name] = { ok: false, detail: String((err as Error)?.message ?? err).slice(0, 200) };
    }
  };
  check("graph", () => (getGraph() ? "compiled" : "missing"));
  check("scenarios", () => `${SCENARIOS.length} loaded`);
  check("runbooks", () => {
    const n = loadRunbooks().length;
    if (!n) throw new Error("no runbooks found");
    return `${n} loaded`;
  });
  check("provider", () => `default ${defaultProvider()}, available ${availableProviders().join(", ")}`);
  const ready = Object.values(checks).every((c) => c.ok);
  return Response.json({ status: ready ? "ready" : "not_ready", checks }, { status: ready ? 200 : 503 });
}
