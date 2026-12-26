import { SCENARIOS } from "../src/lib/sim/scenarios";
import { describeAction } from "../src/lib/sim/actions";
import type { RemediationAction } from "../src/lib/sim/types";

/**
 * The golden dataset: what a correct run must conclude for each scenario.
 * It is derived from the same fixtures the simulator serves, so the expected
 * answer and the data that contains it cannot drift apart.
 */
export interface GoldenCase {
  id: string;
  alert: string;
  expected_root_cause: string;
  /** Every group needs at least one keyword in the reported root cause. */
  root_cause_rubric: string[][];
  accepted_fixes: string[];
  expected_runbook: string;
  accepted_severity: string[];
  optimal_tool_calls: number;
}

export const GOLDEN: GoldenCase[] = SCENARIOS.map((s) => ({
  id: s.id,
  alert: s.alert.title,
  expected_root_cause: s.truth.rootCause,
  root_cause_rubric: s.truth.keywordGroups,
  accepted_fixes: s.truth.fixes.map((fix) => fix.map((a) => describeAction(a as RemediationAction)).join(" + ")),
  expected_runbook: s.truth.expectedRunbook,
  accepted_severity: s.truth.expectedSeverity,
  optimal_tool_calls: s.truth.optimalToolCalls,
}));
