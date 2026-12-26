"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
import type { RunEvent } from "@/lib/graph/events";
import { initialRun, runReducer } from "./run-state";

/** Reads a Server-Sent Events body from fetch (EventSource cannot POST). */
async function readEvents(response: Response, onEvent: (e: RunEvent) => void) {
  if (!response.ok || !response.body) {
    const detail = await response.json().catch(() => null);
    throw new Error(detail?.error ?? `Request failed with status ${response.status}.`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut: number;
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const frame = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      for (const line of frame.split("\n")) {
        if (line.startsWith("data: ")) onEvent(JSON.parse(line.slice(6)) as RunEvent);
      }
    }
  }
}

export function useRun() {
  const [run, dispatch] = useReducer(runReducer, undefined, initialRun);
  const abort = useRef<AbortController | null>(null);
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  }, [run]);

  const consume = useCallback(async (url: string, body: unknown) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    let finished = false;
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: controller.signal });
      await readEvents(response, (event) => {
        if (event.type === "run_completed" || event.type === "interrupt" || event.type === "error") finished = true;
        dispatch({ type: "event", event });
      });
      if (!finished && !controller.signal.aborted) dispatch({ type: "client_error", message: "The connection closed before the run finished." });
    } catch (err) {
      if (controller.signal.aborted) return;
      dispatch({ type: "client_error", message: err instanceof Error ? err.message : "The request failed." });
    }
  }, []);

  const start = useCallback(
    (scenarioId: string, provider: string) => {
      dispatch({ type: "reset" });
      return consume("/api/runs", { scenarioId, provider });
    },
    [consume],
  );

  const decide = useCallback(
    (decision: "approve" | "reject", note?: string) => {
      const current = latest.current;
      if (!current.runId) return;
      dispatch({ type: "resuming" });
      return consume(`/api/runs/${current.runId}/resume`, { decision, note: note || undefined, snapshot: current.snapshot, provider: current.provider });
    },
    [consume],
  );

  const reset = useCallback(() => {
    abort.current?.abort();
    dispatch({ type: "reset" });
  }, []);

  useEffect(() => () => abort.current?.abort(), []);

  return { run, start, decide, reset };
}
