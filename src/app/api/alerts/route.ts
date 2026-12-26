import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { availableProviders, defaultProvider } from "@/lib/config";
import type { RunEvent } from "@/lib/graph/events";
import { startRun } from "@/lib/graph/run";
import { takeLiveRunSlot } from "@/lib/server/limits";
import { jsonError } from "@/lib/server/sse";
import { SCENARIOS } from "@/lib/sim/scenarios";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** The subset of the Alertmanager webhook payload (version 4) that is used here. */
const Payload = z.object({
  status: z.string().optional(),
  alerts: z
    .array(
      z.object({
        status: z.string().optional(),
        labels: z.record(z.string(), z.string()).default({}),
        annotations: z.record(z.string(), z.string()).default({}),
        startsAt: z.string().optional(),
      }),
    )
    .min(1),
});

function authorised(request: Request): boolean {
  const token = process.env.ALERT_WEBHOOK_TOKEN;
  if (!token) return true;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Maps an incoming alert to one of the synthetic scenarios by label. */
function matchScenario(labels: Record<string, string>) {
  return (
    SCENARIOS.find((s) => s.id === labels.scenario) ??
    SCENARIOS.find((s) => [labels.service, labels.deployment, labels.job, labels.node, labels.instance].includes(s.alert.service))
  );
}

/**
 * Alertmanager-shaped entry point. It starts a run for the first firing alert,
 * lets the agents work until the approval gate and returns the proposed plan.
 * It never approves anything: a person still has to call the resume endpoint.
 */
export async function POST(request: Request) {
  if (!authorised(request)) return jsonError(401, "Missing or wrong bearer token.");
  const parsed = Payload.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "Expected an Alertmanager webhook payload with at least one alert.");
  const alert = parsed.data.alerts.find((a) => (a.status ?? parsed.data.status ?? "firing") === "firing");
  if (!alert) return Response.json({ status: "ignored", reason: "no firing alerts in payload" });
  const scenario = matchScenario(alert.labels);
  if (!scenario) {
    return jsonError(422, `No synthetic scenario matches these labels. Set labels.scenario to one of: ${SCENARIOS.map((s) => s.id).join(", ")}; or labels.service to one of: ${SCENARIOS.map((s) => s.alert.service).join(", ")}.`);
  }
  const provider = new URL(request.url).searchParams.get("provider") ?? defaultProvider();
  if (!availableProviders().includes(provider as never)) return jsonError(400, `Provider "${provider}" is not configured on this server.`);
  if (provider !== "mock" && !takeLiveRunSlot()) return jsonError(429, "The live model budget for this hour is used up.");

  const events: RunEvent[] = [];
  for await (const event of startRun({ scenarioId: scenario.id, provider }, { signal: request.signal })) events.push(event);
  const find = <T extends RunEvent["type"]>(type: T) => events.findLast((e) => e.type === type) as Extract<RunEvent, { type: T }> | undefined;
  const started = find("run_started");
  const pause = find("interrupt");
  const failure = find("error");
  const runId = started?.runId ?? "";
  const base = {
    run_id: runId,
    scenario: scenario.id,
    provider: started?.provider,
    triage: find("triage")?.triage,
    hypothesis: find("route")?.decision.hypothesis,
    runbook: find("runbook")?.runbook.id,
  };
  if (failure) return Response.json({ ...base, status: "failed", error: failure.message }, { status: 502 });
  if (!pause) return Response.json({ ...base, status: "completed", outcome: find("run_completed")?.outcome, report: find("report")?.markdown });
  return Response.json(
    {
      ...base,
      status: "awaiting_approval",
      plan: pause.plan,
      approve: {
        method: "POST",
        url: `/api/runs/${runId}/resume`,
        body: { decision: "approve | reject", snapshot: pause.snapshot },
        note: "The response is a Server-Sent Events stream. Nothing is executed until this call is made with decision approve.",
      },
    },
    { status: 202 },
  );
}
