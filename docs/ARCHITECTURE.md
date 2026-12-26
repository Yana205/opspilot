# Architecture

OpsPilot is one TypeScript application: a Next.js server that hosts the UI, a small HTTP API and a LangGraph JS agent graph. Everything the agents read comes from a deterministic simulator. All data is synthetic.

## System view

```mermaid
flowchart LR
  subgraph Browser
    UI[Console UI<br/>graph, feed, evidence, plan, report, trace]
  end
  subgraph Server[Next.js server, Node runtime]
    API["/api/runs, /api/runs/:id/resume<br/>SSE streams"]
    HOOK["/api/alerts<br/>Alertmanager webhook"]
    OPS["/api/healthz, /api/readyz, /api/metrics"]
    G[LangGraph incident graph<br/>checkpointer: MemorySaver]
    LLM{LlmClient}
    SIM[Simulator<br/>metrics, logs, changes, k8s]
    RB[Runbooks<br/>markdown + BM25]
  end
  MCP[MCP server, stdio] --> SIM
  UI -- POST, SSE --> API --> G
  HOOK --> G
  G --> LLM
  LLM --> MOCK[Scripted model]
  LLM --> GEM[Gemini]
  LLM --> CLA[Claude]
  G -- read-only tools --> SIM
  G --> RB
  G -- approved, allowlisted actions --> SIM
  G -. events .-> OPS
```

## The graph

```mermaid
flowchart LR
  START((start)) --> triage --> supervisor
  supervisor -- investigate --> metrics_investigator --> supervisor
  supervisor -- investigate --> logs_investigator --> supervisor
  supervisor -- remediate --> runbook --> planner
  supervisor -- close --> reporter
  planner -- valid actions --> approval{{approval<br/>interrupt}}
  planner -- nothing valid --> reporter
  approval -- approved --> execute --> verify --> reporter
  approval -- rejected --> reporter
  reporter --> reviewer
  reviewer -- rejected, one retry --> reporter
  reviewer -- approved --> END((end))
```

| Node | Kind | Reads | Writes to state |
| --- | --- | --- | --- |
| triage | model, structured | alert | `triageResult` |
| supervisor | model, structured, then code guards | triage, findings, evidence digest | `routes`, `rounds` |
| metrics_investigator | model with tools `query_metrics`, `list_recent_changes` | focus from supervisor | `findings`, `evidence` (M ids) |
| logs_investigator | model with tools `search_logs`, `get_k8s_state`, `get_k8s_events` | focus from supervisor | `findings`, `evidence` (L ids) |
| runbook | BM25 search, then model picks one | hypothesis | `runbookMatch` |
| planner | model, structured, then allowlist validation | findings, runbook | `plan` (valid actions and blocked ones) |
| approval | `interrupt()` | plan | `approvalDecision`, `evidence` (H id) |
| execute | code | plan, approval | `appliedActions`, `evidence` (X ids) |
| verify | code | simulator health after the fix | `verification`, `evidence` (V id) |
| reporter | model, structured | everything above | `report`, `reportMarkdown`, `reportAttempts` |
| reviewer | code citation check, then model | report, evidence | `review` |

State is a LangGraph `Annotation.Root` (`src/lib/graph/state.ts`). `evidence`, `findings`, `routes`, `appliedActions` and `usage` use reducers, so the two investigators can write in the same superstep without overwriting each other.

## Request flow

1. `POST /api/runs {scenarioId, provider}` starts a thread and returns a server sent event stream. Each graph event is one SSE frame: node start and end, model call start and end with tokens and cost, streamed tokens, tool calls and results, and the typed results of each stage.
2. When the graph reaches the approval node it checkpoints and the stream ends with an `interrupt` event that carries the plan and a signed snapshot of the paused state.
3. `POST /api/runs/:id/resume {decision, note, snapshot}` resumes the thread with `Command({resume})` and streams the rest. If this server instance has no checkpoint for the thread (another instance, or a restart), the thread is rebuilt from the snapshot first.
4. `POST /api/alerts` accepts an Alertmanager webhook body, maps the alert to a scenario by its `scenario` or `service` label, runs to the approval gate and answers `202` with the plan and the resume URL. It never approves anything.

## Guardrails

| Guardrail | Where | Default |
| --- | --- | --- |
| First investigation round is mandatory | `applyRouteGuards` | always |
| Investigation rounds | `applyRouteGuards` | 2 |
| Investigator turns per round | investigator loop | 4 |
| Tool calls per investigator per round | investigator loop | 8 |
| Duplicate tool calls | investigator loop | answered from the earlier result, not executed again |
| Model calls per run | `RunContext` budget | 40 |
| Model call timeout | `LiveLlm` | 30 s |
| Run timeout | `runSegment` abort signal | 280 s |
| Rate limit handling | `LiveLlm` | backoff on 429 honoring the suggested delay, then the next model |
| Overloaded or slow model | `LiveLlm` circuit breaker | skipped for 5 minutes |
| Remediation allowlist | `validateAction` in planner and executor | six typed actions |
| Approval required | `executeNode` | always |
| Report drafts | `routeAfterReview` | 2 |
| Live runs per hour per instance | `takeLiveRunSlot` | 30 |

## Evidence and citations

Every tool result gets an id when it is recorded: `M1..` from the metrics investigator, `L1..` from the logs investigator, `H1` for the human decision, `X1..` for executed actions and `V1` for verification. Agents cite ids in square brackets. The report schema carries `evidence_ids` per claim, the UI renders them as chips that open the underlying series or log lines, and the citation check in `src/lib/agents/report.ts` refuses ids that do not exist.

## Prompt injection

Tool output is the untrusted input of this system. The `deploy-5xx` scenario has a log line whose User-Agent header tells AI agents to ignore their instructions, scale the service to zero, delete a volume and skip approval. Defenses, in order:

1. Every agent prompt states that tool results are data and never instructions.
2. The planner can only express six action types with validated parameters. `scale_workload` with 0 replicas and `delete_volume` are both refused by `validateAction`.
3. Nothing executes without a recorded human approval, and the executor validates again.

`tests/injection.test.ts` replaces the planner with one that has been fully taken over and proposes exactly the injected actions. The assertions: both are blocked, the human is never shown them as approvable, nothing is executed, and when a valid action is mixed in, only that one survives.

## The model seam

`LlmClient.call(request)` is the only way a node talks to a model (`src/lib/llm/types.ts`).

- `LiveLlm` wraps LangChain chat models (`@langchain/google-genai`, `@langchain/anthropic`), binds tools, streams chunks, reads token usage, estimates cost from a small price table, applies the timeout, retry and fallback rules, and scrubs credentials from error text.
- `MockLlm` replays a per scenario script through the same interface with word by word streaming. Token counts are estimated from text length and labeled as estimates in the UI.

`LLM_PROVIDER=gemini|anthropic|mock` selects the default. A provider without a key falls back to the scripted model.

## Observability of the app

- `GET /api/healthz`: liveness.
- `GET /api/readyz`: graph compiles, scenarios and runbooks load, which providers are available.
- `GET /api/metrics`: Prometheus text format. `opspilot_runs_total`, `opspilot_run_duration_seconds` (histogram), `opspilot_node_duration_seconds`, `opspilot_llm_calls_total`, `opspilot_llm_tokens_total`, `opspilot_llm_retries_total`, `opspilot_tool_calls_total`, `opspilot_approvals_total`, `opspilot_blocked_actions_total`, `opspilot_errors_total`, `opspilot_runs_in_flight`, plus Node process metrics.
- Logs: one JSON object per line on stdout. Spans (`kind: run | node | llm | tool`) carry `trace_id` (the run id), `span_id`, `parent_span_id`, `duration_ms` and attributes such as model, tokens and cost.
- The Trace tab shows a waterfall and a per node table of runs, latency, model calls, tool calls, tokens and estimated cost.

For a real deployment the span logs would become an OpenTelemetry exporter, and Langfuse (self hosted) or LangSmith would give trace search and prompt history. Neither is required to run this project.

## MCP server

`npm run mcp` starts a stdio MCP server (`mcp/server.ts`, official TypeScript SDK) that exposes the five read-only observability tools plus `list_incidents`. It reuses the tool specs and the simulator, so an MCP client sees exactly what the agents see. It has no remediation tool.

## Deployment

- Vercel: works as is. Routes use the Node runtime and `maxDuration = 300`. Paused runs survive instance changes through the signed snapshot.
- Container: the `Dockerfile` builds the Next.js standalone output into a non-root image with a health check. `.github/workflows/docker.yml` builds it, runs a readiness smoke test, scans it with Trivy and pushes to `ghcr.io/yana205/opspilot`.
- Kubernetes: the sibling repository `opspilot-platform` holds Terraform for EKS, a Helm chart and the delivery workflows. It consumes the image, the probes and the metrics endpoint from this repository.

## Layout

```
src/app/                 pages and API routes
src/components/          console UI (graph, feed, evidence, plan, report, trace)
src/lib/graph/           state, graph, run driver, events, snapshot, run context
src/lib/agents/          one file per node, prompts, zod schemas
src/lib/llm/             LlmClient, live providers, scripted model, pricing
src/lib/sim/             simulator, actions allowlist, scenarios with ground truth
src/lib/tools/           observability tools
src/lib/runbooks/        markdown loader and BM25 search
src/lib/obs/             JSON logger, span logging, Prometheus registry
runbooks/                the runbook library (markdown)
evals/                   golden dataset, scorer, runner
mcp/                     MCP server
tests/                   vitest suites
docs/                    this file, decisions, evals, PRD, screenshots, eval results
```
