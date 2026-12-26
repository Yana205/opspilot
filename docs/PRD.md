# OpsPilot: product requirements (one page)

Status: portfolio project, v0.1. Owner: Yana Ifraimov. All data is synthetic.

## Problem

When an alert fires, the first twenty minutes of an on-call shift are mostly the same sequence: read the alert, open four dashboards, grep logs, check what was deployed, find the runbook, decide on a fix, write it all down afterwards. The steps are well known and repetitive, but they need judgment, and the one step that changes a system must stay with a person.

LLM agents can do the reading and correlating. What usually stops teams from trusting them is not capability, it is control: an agent that can act on a cluster without a gate, cannot show where a claim came from, or cannot be tested offline is not something an operations team can adopt.

## Who it is for

- Primary: the on-call engineer or NOC operator who receives the alert and has to decide what to do.
- Secondary: the engineer who reviews the incident afterwards and needs a report that points at evidence.
- For this portfolio: an interviewer who wants to see how the author designs, bounds and tests an agent system.

## Goals

1. Take one alert from "fired" to "proposed fix with evidence" without a human gathering the data.
2. Never change the environment without an explicit human approval, enforced in code and proven by a test.
3. Every claim in the final report cites the tool result it came from, and unsupported claims are rejected.
4. The whole flow is observable (what each agent did, what it cost) and reproducible offline.
5. Quality is measured: a golden dataset with expected root causes runs in CI.

## Non-goals

- Connecting to a real monitoring stack, cluster or paging system. The environment is a simulator.
- Fully autonomous remediation.
- Multi-tenant auth, run history storage, or team features.
- Being a general purpose chat assistant.

## User stories

- As an operator, I pick or receive an alert and watch the agents work, so I can see what is being checked.
- As an operator, I get a plan with the exact action, its risk, expected effect and rollback, and I approve or reject it.
- As an operator, if I reject, nothing runs and the report says so.
- As a reviewer, I click any citation in the report and see the metric series or log lines behind it.
- As the system owner, I can cap model calls, tool calls and time per run, and see tokens and estimated cost per agent.
- As a developer, I can run the full flow and the evals with no API key.
- As a platform engineer, I can start a run from an Alertmanager webhook and scrape the app with Prometheus.

## Requirements

| # | Requirement | How it is met |
| --- | --- | --- |
| R1 | Agents find the cause through tools, not from the prompt | Deterministic simulator with five incidents; the alert text never contains the cause |
| R2 | Bounded autonomy | Route guards, max rounds, per agent turn and tool budgets, model call budget, timeouts |
| R3 | Human approval before any state change | LangGraph interrupt, executor refuses without a recorded approval |
| R4 | Only safe, known actions | Allowlist of six typed actions, validated in the planner and again in the executor |
| R5 | Grounded reporting | Evidence ids, code level citation check, reviewer agent, one retry |
| R6 | Resistant to instructions inside data | Prompt rule, allowlist, approval gate, injection scenario and test |
| R7 | Works without a key | Scripted model behind the same interface as the live providers |
| R8 | Observable | SSE event stream, trace tab, JSON span logs, Prometheus metrics, health and readiness probes |
| R9 | Measurable | `npm run eval` against the golden dataset, in CI |
| R10 | Deployable | Vercel as is, or the container image built by GitHub Actions |

## Success measures (for the project, not business claims)

- Offline eval: 5 of 5 scenarios pass with the scripted model on every commit.
- Live eval: results for Gemini are published as measured, including failures.
- The approval gate and injection tests pass.
- A new scenario can be added in one file without touching agent code.

## Risks and open questions

- Free tier model availability varies by hour. Mitigated with a timeout, a fallback chain and the scripted model, but live runs can still fail and the UI says so.
- Keyword rubric for root cause correctness is simple and can be gamed by a verbose answer. An LLM judge with human spot checks would be the next step.
- Five scenarios is a small dataset. It shows the method, not statistical confidence.
- In memory checkpoints do not survive a restart. See ADR 5.

## Milestones

1. Simulator, tools and scenarios with ground truth.
2. Graph with supervisor routing, approval interrupt and review loop.
3. Streaming UI with graph, evidence, plan, report and trace.
4. Evals, tests, CI, container image.
5. Next: real connectors (Prometheus, Loki, Kubernetes read APIs) behind the same tool interface, persistent checkpoints, run history.
