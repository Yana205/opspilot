# Architecture decision records

Short records of the choices that shaped OpsPilot, with what was given up each time.

## ADR 1: TypeScript and LangGraph JS, one deployable

**Context.** Most agent examples are Python. This project needs a streaming UI, an API and an agent graph, and should deploy to Vercel or a single container.

**Decision.** Write everything in TypeScript: Next.js (App Router) for UI and API, LangGraph JS for the graph, LangChain chat models for providers.

**Consequences.** One language, one build, one image, shared types from the graph state to the React components. The cost: the Python ecosystem has more agent tooling and examples, and this is not a Python sample. The graph concepts (state, reducers, conditional edges, interrupts, checkpointers) are the same in both.

## ADR 2: Supervisor graph with code level guards, not a free agent loop

**Context.** A single ReAct agent with all tools is the least code, but its path is hard to predict, bound or draw.

**Decision.** An explicit graph. A supervisor model chooses the next step with structured output; conditional edges implement it; code overrides it when a bound is broken (first round is mandatory, at most two rounds, budgets).

**Consequences.** The flow is inspectable and testable node by node, and the UI can draw it. More code than one agent, and the fixed stages make it less flexible for incident types that do not fit triage, investigate, remediate, report.

## ADR 3: Two investigators in parallel, split by data source

**Context.** Metrics and change history answer "when and what changed". Logs and cluster state answer "what is failing". They are independent.

**Decision.** Two investigator nodes with separate tool sets, run in the same superstep and merged by reducers. Each keeps a short private tool loop and returns a summary plus evidence.

**Consequences.** Lower wall time and smaller contexts per agent. The agents cannot see each other's findings within a round; the supervisor reconciles them and can ask for a second, narrower round.

## ADR 4: Human approval as a graph interrupt, defended twice

**Context.** The one thing this system must not do is change an environment on a model's say so.

**Decision.** The approval step is a LangGraph `interrupt()`. The executor is plain code, requires a recorded approval, and validates each action against a typed allowlist again, even though the planner already did.

**Consequences.** No prompt can skip the gate, including a prompt injected through tool output. The price is that every remediation waits for a person. Auto approval for low risk actions would be a policy layer on top, and is deliberately absent.

## ADR 5: In memory checkpoints plus a signed client snapshot

**Context.** An interrupted run must be resumable by a second HTTP request. On a serverless platform that request can reach another instance. A database would solve it but adds a dependency and a signup to a demo.

**Decision.** `MemorySaver` in the process, and the paused state is also returned to the browser as an HMAC signed snapshot. If the resume request lands on an instance without the checkpoint, the thread is rebuilt from the snapshot and then resumed.

**Consequences.** No external service, works on Vercel and in one container. The snapshot is integrity protected, not encrypted, and it only contains synthetic data. With several replicas and real data, the right answer is a shared checkpointer (LangGraph's Postgres saver, or Redis) and no snapshot. The code path for that is the `checkpointer` argument of `buildGraph`.

## ADR 6: A deterministic simulator instead of a real monitoring stack

**Context.** Agents need something real to investigate, and evals need a known answer.

**Decision.** A seeded simulator serves metrics, logs, changes and cluster state for five incidents. It is a pure function of the scenario and the applied actions, so the right fix measurably recovers the system.

**Consequences.** Runs are reproducible and gradable, and the demo needs no infrastructure. It is not evidence that the agents cope with the noise and volume of a real system. The tool interface is the seam where real connectors would go.

## ADR 7: A scripted model as a first class provider

**Context.** The demo must work with no key, CI must not call a paid or rate limited API, and tests must be deterministic.

**Decision.** `LLM_PROVIDER=mock` selects a scripted policy that implements the same `LlmClient` interface as the live providers, and replays recorded choices per scenario with streamed tokens.

**Consequences.** Graph, tools, guards, interrupt, verification and review are exercised for real offline. The scripted model says nothing about model quality, and the UI labels it "Simulated model". Scripts must be kept in step with scenarios (a test checks every scripted tool call is valid).

## ADR 8: Structured output as a forced tool call with a zod schema

**Context.** Triage, routing, plans, reports and reviews must be machine readable for both Gemini and Claude.

**Decision.** Each structured step binds one tool whose schema is the zod schema, forces the call, validates the arguments, and retries once with the validation error.

**Consequences.** One mechanism for both providers, and validation errors are visible. It costs a retry on bad output, and schemas have to stay within what both providers accept.

## ADR 9: Keyword retrieval (BM25) for runbooks

**Context.** The library is seven markdown files.

**Decision.** BM25 over title, tags and body returns the top three; the model picks from those and adapts the steps. No embeddings, no vector store.

**Consequences.** Deterministic, offline, no extra service, and easy to explain. It will miss paraphrases a semantic search would catch. With hundreds of runbooks, hybrid retrieval and a retrieval eval would be the next step.

## ADR 10: Citations checked in code before a model reviews them

**Context.** "Is this report grounded" is partly mechanical (does the cited id exist) and partly judgment (does the evidence support the claim).

**Decision.** A code check runs first: every cited id exists, claims have citations, "resolved" requires a measured recovery, listed actions were really executed. Only then does a reviewer model judge support. A rejected report goes back once with the issues.

**Consequences.** The cheap, certain checks cannot be argued with, and the model is used only where judgment is needed. One retry bounds cost; a report that fails twice is shown with its issues instead of looping.

## ADR 11: Server sent events over a POST response

**Context.** The UI needs node starts and ends, tool calls, tokens and interrupts as they happen.

**Decision.** `POST /api/runs` returns an SSE stream that ends at the interrupt or the end of the run. `POST /api/runs/:id/resume` returns a second stream.

**Consequences.** Works through proxies and on Vercel, no WebSocket server, and a paused run holds no connection. The browser uses `fetch` and a reader instead of `EventSource`, because `EventSource` cannot POST.

## ADR 12: Own tracing and metrics, no hosted tracing service

**Context.** Per run tokens, cost and latency per node should be visible without an account anywhere.

**Decision.** The graph emits events; the UI trace tab, JSON span logs (trace id, span id, parent id, duration) and Prometheus counters are all derived from them.

**Consequences.** Nothing to sign up for, and the data model maps onto OpenTelemetry spans. It is not a trace store: there is no search or history. For a real deployment, Langfuse (self hosted) or LangSmith would replace the log lines, and an OpenTelemetry exporter would replace `logSpan`.
