import { airflowDag } from "./scenarios/airflow-dag";
import { checkoutLatency } from "./scenarios/checkout-latency";
import { crashloop } from "./scenarios/crashloop";
import { deploy5xx } from "./scenarios/deploy-5xx";
import { diskPressure } from "./scenarios/disk-pressure";
import type { Scenario } from "./types";

export const SCENARIOS: Scenario[] = [checkoutLatency, deploy5xx, crashloop, airflowDag, diskPressure];

export function getScenario(id: string): Scenario | undefined {
  return SCENARIOS.find((s) => s.id === id);
}

/** What the browser is allowed to know about a scenario (no ground truth, no script). */
export function publicScenario(s: Scenario) {
  return { id: s.id, title: s.title, blurb: s.blurb, category: s.category, firedAt: s.firedAt, alert: s.alert };
}
export type PublicScenario = ReturnType<typeof publicScenario>;
