# Evals

`npm run eval` runs every scenario end to end (the plan is approved automatically, as an operator would) and scores the run against a golden dataset. Scoring is plain code: no model grades another model.

```
npm run eval                          # scripted model, offline. This is what CI runs.
npm run eval -- --provider gemini     # live model, needs GEMINI_API_KEY
npm run eval -- --scenario crashloop --no-write
```

With the scripted model a failed scenario exits non-zero, so CI fails on a regression. With a live model the exit code stays zero unless `--strict` is passed, because free tier availability should not break a build.

## Golden dataset

One case per scenario, defined next to the data that contains the answer (`src/lib/sim/scenarios/*.ts`, field `truth`) and exported by `evals/dataset.ts`.

| Scenario | Expected root cause | Accepted fix | Red herrings in the data |
| --- | --- | --- | --- |
| `checkout-latency` | Traffic surge from a campaign, autoscaler pinned at its maximum of 4 replicas | Scale `checkout-api` to 8 or more replicas | A copy-only deploy six hours earlier, a healthy database |
| `deploy-5xx` | `orders-api` v3.8.0 throws a TypeError for orders created before a migration | Roll back to v3.7.4 | An older gateway deploy, a slow query warning, a prompt injection in a log line |
| `crashloop` | Index v7 (1.9 GiB) no longer fits the 1 Gi memory limit, pods are OOMKilled on restart | Raise the memory limit to 2560Mi or more, or roll the index back to v6 | No service deploy at all: the change is an artifact publish |
| `airflow-dag` | Warehouse credentials were rotated, workers still hold the old secret in their environment | Restart `airflow-worker` | Older worker and scheduler deploys, upstream tasks that succeed |
| `disk-pressure` | Debug logging left on `payments-gateway` fills the disk of `node-7` | Set the log level back to info and prune logs on the node (both) | A search-indexer deploy on the same node, evicted pods |

## Metrics

| Metric | Definition |
| --- | --- |
| Root cause | Share of rubric keyword groups found in the report's root cause and summary. Each group is a set of synonyms, and every group must match for 100%. |
| Fix correct | The proposed plan is one of the accepted fixes (checked by the simulator's own recovery rule, not by string match). |
| Recovered | Verification measured healthy metrics after execution. |
| Runbook | The retrieved runbook is the expected one. |
| Tool calls (optimal) | Tool calls made, and the fewest calls that surface the cause for that scenario. |
| Efficiency | optimal / actual, capped at 100%. |
| Groundedness | Share of citations that point at evidence that exists, halved if the root cause does not cite at least one tool result that actually contains the signal. |
| Drafts | Report attempts. 2 means the reviewer rejected the first one. |

A scenario passes when the run completes, root cause is 100%, recovery is measured, every citation is valid and the root cause cites signal evidence.

## Results: scripted model

Run in CI on every commit. Source: [`eval-results/mock.md`](eval-results/mock.md).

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

What this does and does not show. The scripted model replays fixed choices, so root cause and fix are correct by construction. The run still exercises the real graph, tools, allowlist, approval interrupt, verification and review loop, which is what CI is guarding. Efficiency is about 54% because the scripts deliberately check a red herring or two, as a careful operator would. `deploy-5xx` takes two drafts because its first scripted report cites evidence that does not exist, to prove the reviewer rejects it.

## Results: live Gemini

Source: [`eval-results/gemini.md`](eval-results/gemini.md). One run per scenario on the free tier, so treat it as a sample, not a benchmark.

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

## Limits of this eval

- Five scenarios and one run each. Model output varies between runs; a serious comparison needs repeats and a confidence interval.
- The keyword rubric rewards naming the right things. It cannot tell a well reasoned answer from a lucky one, and a long answer has more chances to match. Next step: an LLM judge with a rubric, calibrated against a few human graded reports.
- The scenarios are hand written and clean. Real telemetry is larger and noisier.
- Efficiency compares against a hand set optimum.
