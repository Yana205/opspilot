import { describe, expect, it } from "vitest";
import { POST as alerts } from "@/app/api/alerts/route";
import { GET as healthz } from "@/app/api/healthz/route";
import { GET as metricsRoute } from "@/app/api/metrics/route";
import { GET as readyz } from "@/app/api/readyz/route";
import { POST as resume } from "@/app/api/runs/[id]/resume/route";
import { POST as runs } from "@/app/api/runs/route";
import { GET as scenarios } from "@/app/api/scenarios/route";
import type { RunEvent } from "@/lib/graph/events";

const post = (url: string, body: unknown) => new Request(`http://test.local${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function readSse(response: Response): Promise<RunEvent[]> {
  const text = await response.text();
  return text
    .split("\n\n")
    .filter((frame) => frame.startsWith("data: "))
    .map((frame) => JSON.parse(frame.slice(6)) as RunEvent);
}

describe("HTTP API", () => {
  it("answers the health, readiness and scenario endpoints", async () => {
    expect(await (await healthz()).json()).toMatchObject({ status: "ok" });
    const ready = await readyz();
    expect(ready.status).toBe(200);
    expect(await ready.json()).toMatchObject({ status: "ready", checks: { graph: { ok: true }, runbooks: { ok: true } } });
    const list = await (await scenarios()).json();
    expect(list.scenarios).toHaveLength(5);
    expect(list.providers).toEqual([{ id: "mock", label: "Simulated model", live: false }]);
    // Ground truth and scripts never reach the browser.
    expect(JSON.stringify(list)).not.toMatch(/keywordGroups|rootCause|"mock":/);
  });

  it("streams a run over SSE, pauses, and resumes over a second request", async () => {
    const first = await runs(post("/api/runs", { scenarioId: "airflow-dag", provider: "mock" }));
    expect(first.headers.get("content-type")).toContain("text/event-stream");
    const events = await readSse(first);
    expect(events[0].type).toBe("run_started");
    const pause = events.at(-1)!;
    expect(pause.type).toBe("interrupt");
    if (pause.type !== "interrupt") return;

    const second = await resume(post(`/api/runs/${pause.runId}/resume`, { decision: "approve", snapshot: pause.snapshot }), { params: Promise.resolve({ id: pause.runId }) });
    const rest = await readSse(second);
    expect(rest[0]).toMatchObject({ type: "run_resumed", rehydrated: false });
    expect(rest.at(-1)).toMatchObject({ type: "run_completed", outcome: "resolved" });
  });

  it("rejects bad input", async () => {
    expect((await runs(post("/api/runs", { scenarioId: "nope" }))).status).toBe(404);
    expect((await runs(post("/api/runs", {}))).status).toBe(400);
    expect((await runs(post("/api/runs", { scenarioId: "airflow-dag", provider: "gemini" }))).status).toBe(400);
    expect((await resume(post("/api/runs/x/resume", { decision: "maybe" }), { params: Promise.resolve({ id: "x" }) })).status).toBe(400);
  });

  it("reports a resume for an unknown run as an error event, not a crash", async () => {
    const response = await resume(post("/api/runs/unknown/resume", { decision: "approve" }), { params: Promise.resolve({ id: "unknown" }) });
    const events = await readSse(response);
    expect(events.at(-1)).toMatchObject({ type: "error" });
  });

  it("starts a run from an Alertmanager webhook and stops at the approval gate", async () => {
    const payload = {
      version: "4",
      status: "firing",
      alerts: [{ status: "firing", labels: { alertname: "HighErrorRate", service: "orders-api", severity: "critical" }, annotations: { summary: "5xx above 5%" }, startsAt: "2026-03-22T16:31:00Z" }],
    };
    const response = await alerts(post("/api/alerts", payload));
    expect(response.status).toBe(202);
    const body = await response.json();
    expect(body).toMatchObject({ status: "awaiting_approval", scenario: "deploy-5xx", runbook: "bad-deploy-rollback" });
    expect(body.plan.actions[0]).toMatchObject({ action: "rollback_deploy", to_version: "v3.7.4" });
    expect(body.approve.url).toBe(`/api/runs/${body.run_id}/resume`);

    expect((await alerts(post("/api/alerts", { alerts: [{ labels: { service: "unknown-svc" } }] }))).status).toBe(422);
    expect((await alerts(post("/api/alerts", { alerts: [] }))).status).toBe(400);
    expect(await (await alerts(post("/api/alerts", { status: "resolved", alerts: [{ status: "resolved", labels: { service: "orders-api" } }] }))).json()).toMatchObject({ status: "ignored" });
  });

  it("requires the bearer token on the webhook when one is configured", async () => {
    process.env.ALERT_WEBHOOK_TOKEN = "s3cret-for-test";
    try {
      const body = { alerts: [{ labels: { scenario: "crashloop" } }] };
      expect((await alerts(post("/api/alerts", body))).status).toBe(401);
      const ok = new Request("http://test.local/api/alerts", { method: "POST", headers: { authorization: "Bearer s3cret-for-test", "content-type": "application/json" }, body: JSON.stringify(body) });
      expect((await alerts(ok)).status).toBe(202);
    } finally {
      delete process.env.ALERT_WEBHOOK_TOKEN;
    }
  });

  it("exposes Prometheus metrics for the runs above", async () => {
    const text = await (await metricsRoute()).text();
    expect(text).toMatch(/# TYPE opspilot_runs_total counter/);
    expect(text).toMatch(/opspilot_runs_total\{provider="mock",outcome="resolved"[^}]*\} [1-9]/);
    expect(text).toMatch(/opspilot_run_duration_seconds_bucket/);
    expect(text).toMatch(/opspilot_llm_calls_total\{provider="mock"/);
    expect(text).toMatch(/opspilot_tool_calls_total\{tool="search_logs"/);
    expect(text).toMatch(/opspilot_approvals_total\{decision="approve"/);
  });
});
