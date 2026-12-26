import type { RunEvent } from "../graph/events";
import { scrub } from "../llm/live";

/** Turns an async stream of run events into a Server-Sent Events response. */
export function sseResponse(events: AsyncGenerator<RunEvent>, signal?: AbortSignal): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      // A comment line every 15 seconds keeps proxies from closing an idle stream (for example during the model's backoff).
      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": keep-alive\n\n"));
        } catch {
          clearInterval(heartbeat);
        }
      }, 15_000);
      try {
        for await (const event of events) {
          if (signal?.aborted) break;
          send(event);
        }
      } catch (err) {
        send({ type: "error", stage: "stream", message: scrub(String((err as Error)?.message ?? err)), seq: -1, ts: Date.now() });
      } finally {
        clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          // already closed by the client
        }
      }
    },
    async cancel() {
      await events.return(undefined);
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

export function jsonError(status: number, message: string): Response {
  return Response.json({ error: message }, { status });
}
