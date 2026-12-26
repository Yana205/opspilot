/**
 * Eval harness: runs every scenario end to end (auto approving the plan) and
 * scores it against the golden dataset.
 *
 *   npm run eval                      scripted model, offline (what CI runs)
 *   npm run eval -- --provider gemini live model, needs GEMINI_API_KEY
 *   npm run eval -- --scenario crashloop --no-write
 *
 * With the scripted model any failed scenario exits non-zero. With a live
 * model the exit code is zero unless --strict is passed, because free tier
 * outages should not break a build.
 */
import fs from "node:fs";
import path from "node:path";
import * as nextEnvModule from "@next/env";
import { GOLDEN } from "./dataset";
import { scoreRun, toMarkdown, type Score } from "./score";

// Works whether the package is loaded as CommonJS or as an ES module.
const nextEnv = ((nextEnvModule as { default?: typeof nextEnvModule }).default ?? nextEnvModule) as typeof nextEnvModule;
nextEnv.loadEnvConfig(process.cwd(), true, { info: () => {}, error: () => {} });
process.env.MOCK_SPEED ??= "0";
process.env.LOG_LEVEL ??= "error";

function flag(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const { buildGraph } = await import("../src/lib/graph/graph");
  const { runToCompletion } = await import("../src/lib/graph/run");
  const { createLlm } = await import("../src/lib/llm/provider");
  const { SCENARIOS } = await import("../src/lib/sim/scenarios");

  const provider = flag("provider") ?? "mock";
  const only = flag("scenario");
  const write = !process.argv.includes("--no-write");
  const strict = process.argv.includes("--strict") || provider === "mock";
  const pauseMs = Number(flag("pause-ms") ?? (provider === "mock" ? 0 : 4000));

  const llm = createLlm(provider);
  if (llm.provider !== provider) {
    console.error(`Provider "${provider}" is not available (missing API key). Nothing was run.`);
    process.exit(2);
  }
  console.log(`OpsPilot evals: ${llm.label} (${llm.models.join(", ")})\n`);

  const scores: Score[] = [];
  const models = new Set<string>();
  const scenarios = SCENARIOS.filter((s) => !only || s.id === only);
  for (const scenario of scenarios) {
    const started = Date.now();
    const { events } = await runToCompletion({ scenarioId: scenario.id, provider }, { graph: buildGraph(), llm });
    for (const e of events) if (e.type === "llm_end") models.add(e.model);
    const score = scoreRun(scenario, events, (Date.now() - started) / 1000);
    scores.push(score);
    console.log(
      `${score.pass ? "PASS" : "FAIL"}  ${scenario.id.padEnd(18)} root cause ${Math.round(score.rootCause * 100)}%  fix ${score.remediation ? "ok" : "no"}  recovered ${score.recovered ? "yes" : "no"}  tools ${score.toolCalls}/${scenario.truth.optimalToolCalls}  grounded ${Math.round(score.groundedness * 100)}%  drafts ${score.reportAttempts}  ${score.seconds.toFixed(1)}s${score.error ? `  error: ${score.error}` : ""}`,
    );
    if (pauseMs && scenario !== scenarios.at(-1)) await new Promise((r) => setTimeout(r, pauseMs));
  }

  const passed = scores.filter((s) => s.pass).length;
  console.log(`\n${passed}/${scores.length} scenarios passed.`);

  if (write && !only) {
    const dir = path.join(process.cwd(), "docs", "eval-results");
    fs.mkdirSync(dir, { recursive: true });
    const meta = { provider, label: llm.label, models: [...models].join(", ") || llm.models.join(", "), date: new Date().toISOString().slice(0, 10), optimal: GOLDEN.map((g) => g.optimal_tool_calls) };
    fs.writeFileSync(path.join(dir, `${provider}.md`), toMarkdown(scores, meta));
    fs.writeFileSync(path.join(dir, `${provider}.json`), `${JSON.stringify({ ...meta, scores }, null, 2)}\n`);
    // Keep the tables in the README and docs/EVALS.md in step with the results file.
    const table = [
      ...toMarkdown(scores, meta).split("\n").filter((line) => line.startsWith("|")),
      "",
      `_${llm.label}, models \`${meta.models}\`, ${meta.date}, one run per scenario._`,
    ].join("\n");
    for (const file of ["README.md", path.join("docs", "EVALS.md")]) {
      const full = path.join(process.cwd(), file);
      if (!fs.existsSync(full)) continue;
      const text = fs.readFileSync(full, "utf8");
      const block = new RegExp(`(<!-- eval:${provider}:start -->)[\\s\\S]*?(<!-- eval:${provider}:end -->)`);
      if (block.test(text)) fs.writeFileSync(full, text.replace(block, (_m, a: string, b: string) => `${a}\n${table}\n${b}`));
    }
    console.log(`Results written to docs/eval-results/${provider}.md and .json, tables updated in README.md and docs/EVALS.md`);
  }
  if (strict && passed < scores.length) process.exit(1);
}

main().catch((err) => {
  console.error(String(err?.message ?? err));
  process.exit(1);
});
