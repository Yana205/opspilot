# OpsPilot

**A multi-agent incident response copilot: a LangGraph supervisor investigates an alert with real tool calls, proposes a fix, and stops for human approval before anything is executed.**

[![ci](https://github.com/Yana205/opspilot/actions/workflows/ci.yml/badge.svg)](https://github.com/Yana205/opspilot/actions/workflows/ci.yml)
[![docker](https://github.com/Yana205/opspilot/actions/workflows/docker.yml/badge.svg)](https://github.com/Yana205/opspilot/actions/workflows/docker.yml)

Live demo: https://opspilot-yana205.vercel.app (runs on the simulated model with no key, and on Gemini when a key is configured)

![The OpsPilot console during a run: the agent graph, the activity feed and the evidence panel](docs/img/run-live-graph.jpg)

> This is a portfolio project. It is written in TypeScript (not Python). Every alert, metric, log line and action is synthetic: the "environment" is a deterministic simulator, and nothing here has handled a real incident.

## What it does

1. An alert arrives (pick one of five scenarios, or `POST` an Alertmanager webhook).
2. **Triage** classifies severity and blast radius.
3. A **supervisor** routes the work. Two **investigators** run in parallel with their own tools: one for metrics and change history, one for logs and Kubernetes state. The supervisor can ask for a second, narrower round.
4. A **runbook** agent retrieves the closest runbook, and a **planner** proposes one to three actions from a typed allowlist.
5. The graph **pauses**. You see the plan, its risk, expected effect and rollback, and approve or reject.
6. On approval the action runs against the simulator and **verification** re-reads the metrics. On rejection nothing runs.
7. A **reporter** writes the incident report with citations, and a **reviewer** rejects it once if a claim is not supported by the evidence.

Everything is streamed to the browser while it happens: node starts and ends, tool calls, model tokens, the interrupt, and per node latency, tokens and estimated cost.

| | |
| --- | --- |
| ![Approval card](docs/img/approval.jpg) | ![Final report with citations and review history](docs/img/report.jpg) |
| The graph is paused on the approval node. Nothing has been executed. | The report. Draft 1 was rejected for citing evidence that does not exist. |
| ![Trace tab](docs/img/trace.jpg) | ![A rejected plan](docs/img/rejected.jpg) |
| Per node latency, model calls, tokens and cost. | Rejecting the plan: Execute and Verify never run. |

## Quick start

Requires Node 22 or newer.

```bash
git clone https://github.com/Yana205/opspilot.git
cd opspilot
npm install
npm run dev          # http://localhost:3000
```

That is all: with no API key the app uses the simulated model, and the full flow works offline.

To use a live model, copy `.env.example` to `.env.local` and set a key:

```bash
cp .env.example .env.local
# GEMINI_API_KEY=...      free tier key from https://aistudio.google.com/apikey
# or ANTHROPIC_API_KEY=...
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` then `npm start` | Optimized build |
| `npm test` | Vitest suites, offline |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm run eval` | Evals against the golden dataset (add `-- --provider gemini` for a live run) |
| `npm run mcp` | MCP server over stdio |

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `LLM_PROVIDER` | first provider with a key, else `mock` | `gemini`, `anthropic` or `mock` |
| `GEMINI_API_KEY` | none | Enables "Live: Gemini" |
| `GEMINI_MODEL` | `gemini-flash-latest` | First model in the fallback chain (`GEMINI_MODELS` overrides the whole chain) |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | none, `claude-haiku-5-5` | Enables "Live: Claude" |
| `OPSPILOT_SNAPSHOT_SECRET` | a development value | Signs the paused run snapshot. Set it on any public deployment. |
| `ALERT_WEBHOOK_TOKEN` | none | If set, `POST /api/alerts` requires it as a bearer token |
| `MAX_LLM_CALLS`, `MAX_INVESTIGATION_ROUNDS`, `LLM_TIMEOUT_MS`, `RUN_TIMEOUT_MS`, ... | see `.env.example` | Guardrail limits |

Keys are read only on the server and never sent to the browser.

## Architecture

```mermaid
flowchart LR
  UI[Console UI] -- POST + SSE --> API[Next.js API routes]
  AM[Alertmanager webhook] --> API
  API --> G[LangGraph incident graph]
  G --> LLM{LlmClient}
  LLM --> MOCK[Scripted model]
  LLM --> GEM[Gemini]
  LLM --> CLA[Claude]
  G -- read-only tools --> SIM[(Simulator: metrics, logs, changes, k8s)]
  G -- BM25 --> RB[(Runbooks, markdown)]
  G -- approved + allowlisted actions --> SIM
  API --> OBS[healthz, readyz, Prometheus metrics, JSON span logs]
  MCP[MCP server, stdio] --> SIM
```

### The agent graph

```mermaid
flowchart LR
  START((start)) --> triage --> supervisor
  supervisor -- investigate --> metrics_investigator --> supervisor
  supervisor -- investigate --> logs_investigator --> supervisor
  supervisor -- remediate --> runbook --> planner
  supervisor -- close --> reporter
  planner -- valid actions --> approval{{approval: interrupt}}
  planner -- nothing valid --> reporter
  approval -- approved --> execute --> verify --> reporter
  approval -- rejected --> reporter
  reporter --> reviewer
  reviewer -- rejected, one retry --> reporter
  reviewer -- approved --> END((end))
```

More detail in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and the app has an Architecture page at `/architecture`.

## Design decisions and trade-offs

The short version. Each has a record in [docs/DECISIONS.md](docs/DECISIONS.md).

| Decision | Why | What it costs |
| --- | --- | --- |
| Explicit supervisor graph, not one free agent loop | The path can be drawn, bounded and tested node by node | More code, less flexible for unusual incidents |
| The model routes, code sets the bounds | A model cannot skip investigation or loop forever | Overrides have to be surfaced so they are not silent |
| Approval is a graph interrupt, and the executor checks again | No prompt, including one injected through a log line, can reach execution | Every fix waits for a person |
| Remediation is a typed allowlist of six actions | "Scale to zero" and "delete" cannot be expressed | New action types need code |
| Deterministic simulator | Reproducible runs with a known answer, so evals are possible | Not evidence about real, noisy telemetry |
| Scripted model as a provider | Demo, tests and CI run with no key | Says nothing about model quality |
| Structured output as a forced tool call plus zod | One mechanism for Gemini and Claude | A retry when the model returns bad arguments |
| Citations checked in code, then by a reviewer model | Certain checks are cheap and cannot be argued with | One extra model call per report |
| In memory checkpoints plus a signed snapshot | Resumable on serverless with no database | Not durable. A shared checkpointer is the real answer |
| BM25 runbook search, no embeddings | Seven files. Deterministic and offline | Misses paraphrases |
| Own span logs and Prometheus metrics | No hosted tracing account needed | No trace search or history |

## Guardrails

- Model call budget per run (40), investigation rounds (2), investigator turns (4) and tool calls (8) per round, report drafts (2).
- Timeout per model call (30 s) and per run (280 s). Rate limits fall through a model chain first and back off only when the whole chain has failed.
- Remediation allowlist validated in the planner and again in the executor. The executor refuses to run without a recorded approval.
- Tokens and estimated cost are accounted per node and shown in the UI.
- Tool output is treated as data. One scenario carries a prompt injection in a log line, and `tests/injection.test.ts` proves a fully compromised planner still cannot get the injected actions executed.

## Evals

`npm run eval` runs each scenario end to end against a golden dataset (expected root cause, accepted fixes, expected runbook) and scores it in code. CI runs it with the scripted model on every commit.

**Scripted model (what CI runs):**

<!-- eval:mock:start -->
| Scenario | Pass | Root cause | Fix correct | Recovered | Runbook | Tool calls (optimal) | Efficiency | Groundedness | Drafts | Model calls | Tokens in / out | Time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| checkout-latency | pass | 100% | yes | yes | yes | 9 (5) | 56% | 100% | 1 | 13 | 19715 / 1413 | 0.1s |
| deploy-5xx | pass | 100% | yes | yes | yes | 7 (4) | 57% | 100% | 2 | 14 | 20518 / 1599 | 0.0s |
| crashloop | pass | 100% | yes | yes | yes | 8 (4) | 50% | 100% | 1 | 15 | 20619 / 1555 | 0.0s |
| airflow-dag | pass | 100% | yes | yes | yes | 8 (4) | 50% | 100% | 1 | 13 | 19543 / 1395 | 0.0s |
| disk-pressure | pass | 100% | yes | yes | yes | 9 (5) | 56% | 100% | 1 | 13 | 20352 / 1451 | 0.0s |
| **Total** | **5/5** | 100% | 5/5 | 5/5 | 5/5 | 41 | 54% | 100% | | 68 | 100747 / 7413 | 0.1s |

_Simulated model, models `scripted-policy`, 2026-12-26, one run per scenario._
<!-- eval:mock:end -->

**Live Gemini:**

<!-- eval:gemini:start -->
| Scenario | Pass | Root cause | Fix correct | Recovered | Runbook | Tool calls (optimal) | Efficiency | Groundedness | Drafts | Model calls | Tokens in / out | Time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| checkout-latency | FAIL | 0% | yes | yes | yes | 22 (5) | 23% | 0% | 0 | 18 | 0 / 0 | 147.9s |
| deploy-5xx | pass | 100% | yes | yes | yes | 9 (4) | 44% | 100% | 1 | 13 | 27154 / 2195 | 46.0s |
| crashloop | pass | 100% | yes | yes | yes | 8 (4) | 50% | 100% | 1 | 12 | 26450 / 2202 | 78.0s |
| airflow-dag | pass | 100% | yes | yes | yes | 11 (4) | 36% | 100% | 1 | 12 | 30366 / 2172 | 142.1s |
| disk-pressure | pass | 100% | yes | yes | yes | 17 (5) | 29% | 100% | 1 | 17 | 47739 / 3176 | 52.7s |
| **Total** | **4/5** | 80% | 5/5 | 5/5 | 5/5 | 67 | 37% | 80% | | 72 | 131709 / 9745 | 466.7s |

_Live: Gemini, models `gemini-flash-lite-latest`, 2026-12-26, one run per scenario. The failed scenario found the cause, proposed the accepted fix and measured recovery, then the free tier quota ran out (HTTP 429 on every model in the chain) before the report was written, so it is scored as a failure._
<!-- eval:gemini:end -->

Definitions, the dataset and the limits of this eval are in [docs/EVALS.md](docs/EVALS.md).

## Tracing and metrics

- **In the UI:** the Trace tab shows a waterfall and a per node table of latency, model calls, tool calls, tokens and estimated cost.
- **Logs:** one JSON line per span (`run`, `node`, `llm`, `tool`) with `trace_id`, `span_id`, `parent_span_id`, duration, model, tokens and cost. The shape maps onto OpenTelemetry spans.
- **Prometheus:** `GET /api/metrics` exposes `opspilot_runs_total`, `opspilot_run_duration_seconds`, `opspilot_node_duration_seconds`, `opspilot_llm_calls_total`, `opspilot_llm_tokens_total`, `opspilot_llm_retries_total`, `opspilot_tool_calls_total`, `opspilot_approvals_total`, `opspilot_blocked_actions_total` and `opspilot_errors_total`.
- **Probes:** `GET /api/healthz` and `GET /api/readyz`.

No paid service is needed. For a real deployment, Langfuse (self hosted) or LangSmith would add trace search and prompt history.

## Alertmanager webhook

`POST /api/alerts` accepts the Alertmanager webhook format and starts a run from the first firing alert. The alert is matched to a scenario by its `scenario` label or its `service` label. The run stops at the approval gate and the response contains the plan and how to resume. The endpoint never approves anything.

The request is synchronous: it answers when the investigation reaches the gate (a few seconds with the simulated model, up to a few minutes with a live one, which is longer than Alertmanager's default webhook timeout). Add `?provider=mock` to force the simulated model. A queue with a status endpoint is the right design for real use and is listed under next steps.

```bash
curl -s -X POST 'http://localhost:3000/api/alerts?provider=mock' \
  -H 'content-type: application/json' \
  -d '{"version":"4","status":"firing","alerts":[{"status":"firing","labels":{"alertname":"HighErrorRate","service":"orders-api","severity":"critical"},"annotations":{"summary":"5xx above 5%"}}]}'
```

## MCP server

The same observability tools are available to any MCP client over stdio, so you can investigate a synthetic incident by hand from Claude Code:

```bash
claude mcp add opspilot -- npx tsx /absolute/path/to/opspilot/mcp/server.ts
```

Tools: `list_incidents`, `query_metrics`, `list_recent_changes`, `search_logs`, `get_k8s_state`, `get_k8s_events`. All read-only. There is no remediation tool: changing the simulated environment only happens inside the graph, behind the approval gate.

## What is simulated and what is real

| Real | Simulated |
| --- | --- |
| The LangGraph graph, routing, fan out and fan in, interrupt and resume | The monitored environment: metrics, logs, changes, cluster state |
| Tool calls and their results (the model has to query to find the cause) | The remediation: actions change the simulator, not a cluster |
| Live model calls to Gemini or Claude, when a key is set | The model, when no key is set (scripted policy, labeled "Simulated model") |
| Allowlist validation, approval gate, verification, citation check, review loop | Token counts for the scripted model (estimated from text length) |
| SSE streaming, metrics, logs, health probes, tests, evals | Cost figures (estimates from a small price table) |

## Deploy

- **Vercel:** import the repository, set `GEMINI_API_KEY` and `OPSPILOT_SNAPSHOT_SECRET` (both optional for a simulated-only demo). Routes use the Node runtime with `maxDuration = 300`.
- **Container:** `docker build -t opspilot . && docker run -p 3000:3000 --env-file .env.local opspilot`. Multi-stage build, Next.js standalone output, non-root user, health check. GitHub Actions builds, smoke tests, scans with Trivy and pushes to `ghcr.io/yana205/opspilot` (tags: `sha-<short>`, semver on release tags, `latest` on main).
- **Kubernetes on AWS:** the sibling repository [Yana205/opspilot-platform](https://github.com/Yana205/opspilot-platform) has the Terraform for EKS, the Helm chart and the GitHub Actions delivery workflows that deploy this image.

## Limitations and next steps

- The environment is a simulator. Next: real read-only connectors (Prometheus, Loki, the Kubernetes API) behind the same tool interface.
- Five hand written scenarios and a keyword rubric. Next: more cases, repeated runs, and an LLM judge calibrated against human grades.
- Checkpoints are in memory. Next: a Postgres checkpointer, run history and an audit trail of approvals.
- The alert webhook runs the investigation inside the request. Next: enqueue the run and expose its status.
- No authentication. The public demo is rate limited per instance and can only touch the simulator.
- Runbook retrieval is keyword search over seven files. Next: hybrid retrieval with a retrieval eval, once the library is large enough to need it.
- The Claude provider path is implemented but has not been exercised with a real key. The container image is built in CI, and was not built locally.
- Free tier Gemini availability varies, so a live run can be slow or fail. The UI shows retries and falls back along a model chain.

## Repository layout

```
src/app/            pages and API routes (runs, resume, alerts, scenarios, healthz, readyz, metrics)
src/components/     console UI: graph, feed, evidence, plan, report, trace
src/lib/graph/      state, graph, run driver, events, snapshot
src/lib/agents/     one file per node, prompts, zod schemas
src/lib/llm/        LlmClient, live providers, scripted model, pricing
src/lib/sim/        simulator, action allowlist, scenarios with ground truth
src/lib/tools/      observability tools (shared by the agents and the MCP server)
runbooks/           markdown runbook library
evals/              golden dataset, scorer, runner
mcp/                MCP server
tests/              vitest suites
docs/               architecture, decisions, evals, PRD, screenshots, eval results
```

## Docs

- [Architecture](docs/ARCHITECTURE.md)
- [Decision records](docs/DECISIONS.md)
- [Evals](docs/EVALS.md)
- [Product requirements](docs/PRD.md)

MIT licensed. Built by Yana Ifraimov.

## Related projects

- [opspilot-agent-py](https://github.com/Yana205/opspilot-agent-py): the same agent graph as a Python service (LangGraph, FastAPI, Pydantic, MCP).
- [opspilot-platform](https://github.com/Yana205/opspilot-platform): Terraform for AWS EKS, a Helm chart, Argo CD GitOps and GitHub Actions for running this app on Kubernetes.
