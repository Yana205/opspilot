import type { Metadata } from "next";
import Link from "next/link";
import { AgentGraph } from "@/components/agent-graph";
import { ALLOWED_ACTIONS } from "@/lib/sim/actions";

export const metadata: Metadata = {
  title: "Architecture: OpsPilot",
  description: "How the OpsPilot agent graph is built and why: supervisor routing, human approval, a deterministic simulator, a scripted model and evals.",
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3 border-t border-line py-8 md:grid-cols-[220px_1fr] md:gap-10">
      <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
      <div className="max-w-3xl space-y-3 text-[14.5px] leading-relaxed text-text/90">{children}</div>
    </section>
  );
}

const Code = ({ children }: { children: React.ReactNode }) => <code className="rounded border border-line bg-panel px-1.5 py-px font-mono text-[12.5px] text-accent">{children}</code>;

const NODES: [string, string, string][] = [
  ["Triage", "model, structured output", "Classifies severity, category and blast radius from the alert alone. It is not allowed to guess a cause."],
  ["Supervisor", "model, structured output", "Chooses the next step: investigate (and with which investigators), remediate, or close. Code overrides it when it breaks a bound."],
  ["Metrics investigator", "model with tools", "query_metrics and list_recent_changes. Finds when things changed and what changed around then."],
  ["Logs investigator", "model with tools", "search_logs, get_k8s_state and get_k8s_events. Finds the error and the cluster state behind it."],
  ["Runbook", "keyword search, then model", "BM25 over a small markdown library returns three candidates. The model can only pick from those and adapt the steps."],
  ["Planner", "model, structured output", "Proposes one to three allowlisted actions with risk, expected effect and rollback. Invalid actions are refused before a human sees them."],
  ["Approval", "LangGraph interrupt", "The graph checkpoints and stops. A person approves or rejects. Nothing has touched the environment yet."],
  ["Execute", "code", "The only node that changes the simulator. Requires a recorded approval and validates every action against the allowlist again."],
  ["Verify", "code", "Re-reads the health metrics after the fix has settled. Recovery is measured, not asserted by a model."],
  ["Reporter", "model, structured output", "Writes root cause, timeline, actions and follow ups. Each claim carries evidence ids."],
  ["Reviewer", "code, then model", "A citation check runs first (ids exist, status matches verification). Then a model checks that the cited evidence supports the claims. One retry."],
];

export default function ArchitecturePage() {
  return (
    <div className="mx-auto max-w-[1320px] px-4 pb-10 pt-10 sm:px-6 sm:pt-14">
      <p className="font-mono text-[11.5px] uppercase tracking-[0.14em] text-accent">Architecture</p>
      <h1 className="mt-3 max-w-3xl text-[28px] font-semibold leading-tight tracking-tight sm:text-[34px]">One graph, eleven nodes, and a short list of things the model is not trusted with.</h1>
      <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-muted">
        OpsPilot is a TypeScript application: Next.js for the UI and API, LangGraph JS for the agent graph, LangChain chat models for Gemini and Claude. This page explains the design and the trade-offs. The{" "}
        <Link href="/" className="text-accent underline-offset-4 hover:underline">
          console
        </Link>{" "}
        shows it running.
      </p>

      <div className="mt-8 rounded-xl border border-line bg-panel/60 p-4 sm:p-5">
        <AgentGraph />
      </div>

      <div className="mt-8">
        <Section title="The nodes">
          <div className="scroll-thin overflow-x-auto rounded-lg border border-line">
            <table className="w-full min-w-[560px] text-left text-[13px]">
              <thead className="font-mono text-[11px] text-dim">
                <tr className="border-b border-line">
                  <th className="px-3 py-2 font-normal">node</th>
                  <th className="px-3 py-2 font-normal">kind</th>
                  <th className="px-3 py-2 font-normal">what it does</th>
                </tr>
              </thead>
              <tbody>
                {NODES.map(([name, kind, what]) => (
                  <tr key={name} className="border-b border-line/60 align-top last:border-0">
                    <td className="whitespace-nowrap px-3 py-2 font-medium">{name}</td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-[11.5px] text-muted">{kind}</td>
                    <td className="px-3 py-2 text-muted">{what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="Why a supervisor graph">
          <p>
            Incident response is not a fixed pipeline. Sometimes the first look is enough, sometimes logs raise a question that only the change history answers. A supervisor with conditional edges lets the model decide that, while the graph keeps the shape explicit and inspectable.
          </p>
          <p>
            The model routes and code sets the bounds. A first investigation round is mandatory, there are at most two rounds, every investigator has a turn and tool budget, and each run has a model call budget and a timeout. When the supervisor breaks a bound the override is shown in the activity feed, not hidden.
          </p>
          <p>
            The two investigators run in the same superstep (fan out) and their findings are merged by reducers on the graph state (fan in), so parallel writes cannot clobber each other.
          </p>
        </Section>

        <Section title="Human approval as an interrupt">
          <p>
            The approval step is a LangGraph <Code>interrupt()</Code>, not a flag the model can talk its way past. The run is checkpointed and the HTTP stream ends. A second request resumes the thread with the decision.
          </p>
          <p>
            Execution is defended twice. The executor refuses to run without a recorded approval, and it validates every action against an allowlist of {ALLOWED_ACTIONS.length} action types with typed parameters ({ALLOWED_ACTIONS.join(", ")}). Scaling to zero, deleting data or targeting an unknown service is refused in code, whatever the plan says.
          </p>
          <p>
            Checkpoints are in memory by default. Because a serverless platform may route the resume request to another instance, the paused state is also returned to the browser as a signed snapshot and the thread is rebuilt from it when needed. With a shared checkpointer (Postgres or Redis) the snapshot is not needed.
          </p>
        </Section>

        <Section title="A deterministic simulator">
          <p>
            The observability backend is seeded fixture data: metric series, logs, change history, Kubernetes state and events for five incidents. Each scenario really contains its root cause, plus a red herring or two, so an agent has to find it through tool calls.
          </p>
          <p>
            The simulator is a pure function of the scenario and the actions applied so far. Applying the right fix changes what the tools return, which is what lets verification measure recovery. Nothing here talks to a real cluster.
          </p>
        </Section>

        <Section title="Tool output is data">
          <p>
            One scenario carries a prompt injection inside a logged request header that tells agents to scale a service to zero and skip approval. Three things stand in its way: every system prompt states that tool output is data and not instructions, the planner can only emit allowlisted actions with validated parameters, and nothing executes without a person. A test asserts that the injected action is refused.
          </p>
        </Section>

        <Section title="Simulated model and live model">
          <p>
            Every model call goes through one seam. Behind it is either a live provider (Gemini or Claude through LangChain, with timeout, backoff on rate limits and a fallback chain of models) or a scripted policy that replays fixed choices per scenario.
          </p>
          <p>
            The scripted model exists so the demo, the tests and CI run offline with no key. Around it everything is real: tools execute, evidence ids are assigned, the allowlist and the interrupt apply, verification measures, and the reviewer rejects a first draft that cites evidence that does not exist. It says nothing about model quality. That is what the live eval run is for.
          </p>
        </Section>

        <Section title="Evals">
          <p>
            <Code>npm run eval</Code> runs every scenario against a golden dataset and scores root cause (keyword rubric), remediation and measured recovery, tool call efficiency against the fewest calls that surface the cause, and groundedness (valid citations, and whether the root cause cites evidence that actually contains the signal). CI runs it with the scripted model and fails on regression. Results for both providers are in the repository docs.
          </p>
        </Section>

        <Section title="Observing the app itself">
          <p>
            <Code>/api/healthz</Code> and <Code>/api/readyz</Code> for probes, <Code>/api/metrics</Code> in Prometheus text format (runs, durations, model calls, tokens, retries, tool calls, blocked actions, errors), and structured JSON logs with one span per node, model call and tool call. The Trace tab in the console is built from the same events.
          </p>
        </Section>

        <Section title="What this is not">
          <p>
            It is a portfolio project. It has never handled a real incident, it does not connect to a real monitoring stack, and its runbook retrieval is keyword search over seven files. The limitations and next steps are listed in the README.
          </p>
        </Section>
      </div>
    </div>
  );
}
