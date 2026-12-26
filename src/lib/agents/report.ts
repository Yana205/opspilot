import { END } from "@langchain/langgraph";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { config as appConfig } from "../config";
import type { Evidence, ReviewState } from "../graph/events";
import type { State } from "../graph/state";
import { describeAction } from "../sim/actions";
import { callStructured, digestEvidence, emit, node } from "./common";
import { REPORTER_SYSTEM, REVIEWER_SYSTEM, alertBlock, findingsBlock } from "./prompts";
import { ReportSchema, ReviewSchema, type Report } from "./schemas";

export function renderReport(report: Report, opts: { alertId: string; reviewed?: boolean } = { alertId: "" }): string {
  const cite = (ids: string[]) => (ids.length ? ` ${ids.map((id) => `[${id}]`).join("")}` : "");
  const lines = [
    `# ${report.title}`,
    "",
    `**Severity:** ${report.severity} | **Status:** ${report.resolution_status}${opts.alertId ? ` | **Alert:** ${opts.alertId}` : ""}`,
    "",
    "## Summary",
    report.summary,
    "",
    "## Root cause",
    `${report.root_cause.statement}${cite(report.root_cause.evidence_ids)}`,
    "",
    "## Timeline (UTC)",
    ...report.timeline.map((t) => `- **${t.time}** ${t.event}${cite(t.evidence_ids)}`),
    "",
    "## Actions taken",
    ...(report.actions_taken.length ? report.actions_taken.map((a) => `- ${a}`) : ["- None."]),
    "",
    "## Follow ups",
    ...report.follow_ups.map((f) => `- [ ] ${f}`),
  ];
  return lines.join("\n");
}

/**
 * Deterministic groundedness check. Citations are machine checkable: every id
 * must exist, the root cause and each timeline entry must cite something, and
 * the claimed status must agree with what verification measured.
 */
export function checkCitations(report: Report, evidence: Evidence[], state: Pick<State, "verification" | "appliedActions">): string[] {
  const known = new Set(evidence.map((e) => e.id));
  const issues: string[] = [];
  const check = (where: string, ids: string[]) => {
    if (!ids.length) issues.push(`${where} cites no evidence.`);
    for (const id of ids) if (!known.has(id)) issues.push(`${where} cites [${id}], which does not exist in the evidence.`);
  };
  check("Root cause", report.root_cause.evidence_ids);
  report.timeline.forEach((t) => check(`Timeline entry "${t.time} ${t.event.slice(0, 60)}"`, t.evidence_ids));
  const healthy = state.verification?.healthy === true;
  if (report.resolution_status === "resolved" && !healthy) issues.push('Status is "resolved" but verification did not pass (or did not run).');
  if (!state.appliedActions.length && report.actions_taken.some((a) => !/no action|none|declin|reject|not executed|nothing was executed/i.test(a))) {
    issues.push("actions_taken lists actions, but nothing was executed.");
  }
  return issues;
}

export const reporterNode = node("reporter", async (state, config, tally, ctx, spanId) => {
  const feedback = state.review && !state.review.approved ? [...state.review.citationIssues, ...state.review.unsupported_claims] : [];
  const approval = state.approvalDecision;
  const report = await callStructured(ctx, config, tally, {
    node: "reporter",
    agent: "reporter",
    name: "submit_report",
    description: "Submit the incident report.",
    schema: ReportSchema,
    parentSpanId: spanId,
    hint: { attempt: state.reportAttempts },
    messages: [
      new SystemMessage(REPORTER_SYSTEM),
      new HumanMessage(
        [
          alertBlock(ctx.scenario),
          `\nTriage: ${JSON.stringify(state.triageResult)}`,
          `\nFindings:\n${findingsBlock(state)}`,
          `\nEvidence (the only ids you may cite):\n${digestEvidence(state.evidence)}`,
          `\nPlan: ${state.plan ? `${state.plan.summary} Actions: ${state.plan.actions.map(describeAction).join("; ") || "none"}` : "no plan was made"}`,
          `\nHuman decision: ${approval ? `${approval.decision}${approval.note ? ` (note: ${approval.note})` : ""}` : "not asked"}`,
          `\nExecuted actions: ${state.appliedActions.length ? state.appliedActions.map(describeAction).join("; ") : "none"}`,
          `\nVerification: ${state.verification ? JSON.stringify({ healthy: state.verification.healthy, checked_at: state.verification.checkedAt, checks: state.verification.checks.map((c) => ({ check: c.label, value: c.value, pass: c.pass })) }) : "not run"}`,
          feedback.length ? `\nA reviewer rejected your previous draft. Fix these problems:\n${feedback.map((f) => `- ${f}`).join("\n")}` : "",
          "\nWrite the report.",
        ].join("\n"),
      ),
    ],
  });
  const attempt = state.reportAttempts + 1;
  const markdown = renderReport(report, { alertId: ctx.scenario.alert.id });
  emit(config, { type: "report", report, markdown, attempt });
  return { report, reportMarkdown: markdown, reportAttempts: attempt };
});

export const reviewerNode = node("reviewer", async (state, config, tally, ctx, spanId) => {
  const report = state.report as Report;
  const citationIssues = checkCitations(report, state.evidence, state);
  let review: ReviewState;
  if (citationIssues.length) {
    // Cheap check failed: no need to spend a model call.
    review = { approved: false, unsupported_claims: [], notes: "Rejected by the citation check before model review.", attempt: state.reportAttempts, citationIssues };
  } else {
    const verdict = await callStructured(ctx, config, tally, {
      node: "reviewer",
      agent: "reviewer",
      name: "submit_review",
      description: "Approve or reject the report against the evidence.",
      schema: ReviewSchema,
      parentSpanId: spanId,
      messages: [
        new SystemMessage(REVIEWER_SYSTEM),
        new HumanMessage(
          [
            `Draft report:\n${state.reportMarkdown}`,
            `\nEvidence:\n${digestEvidence(state.evidence)}`,
            `\nExecuted actions: ${state.appliedActions.length ? state.appliedActions.map(describeAction).join("; ") : "none"}`,
            `\nVerification healthy: ${state.verification ? state.verification.healthy : "not run"}`,
            "\nReview the report.",
          ].join("\n"),
        ),
      ],
    });
    review = { ...verdict, attempt: state.reportAttempts, citationIssues: [] };
  }
  emit(config, { type: "review", review });
  return { review };
});

/** Reject sends the report back once; after that it ships flagged as unverified. */
export function routeAfterReview(state: State): string {
  if (state.review?.approved) return END;
  return state.reportAttempts >= appConfig().maxReportAttempts ? END : "reporter";
}
