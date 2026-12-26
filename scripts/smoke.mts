import "./env.mts";
import { runToCompletion } from "../src/lib/graph/run";
const id = process.argv[2] ?? "checkout-latency";
const provider = process.argv[3] ?? "mock";
const t0 = Date.now();
const { events } = await runToCompletion({ scenarioId: id, provider }, {
  onEvent: (e) => {
    if (e.type === "token" || e.type === "llm_start") return;
    const brief: Record<string, unknown> = { ...e };
    delete brief.seq; delete brief.ts;
    if (e.type === "interrupt") brief.snapshot = `${e.snapshot.length} chars`;
    if (e.type === "tool_result") { brief.evidence = `${e.evidence.id} ${e.evidence.tool} ${JSON.stringify(e.evidence.args)} -> ${JSON.stringify(e.evidence.result).slice(0, 160)}`; }
    if (e.type === "report") { console.log(e.markdown); return; }
    if (e.type === "verification") brief.verification = e.verification.checks;
    console.log(JSON.stringify(brief).slice(0, 900));
  },
});
console.log("events", events.length, "elapsed", Date.now() - t0);
