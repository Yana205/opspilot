import { z } from "zod";
import { resumeRun } from "@/lib/graph/run";
import { jsonError, sseResponse } from "@/lib/server/sse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const Body = z.object({
  decision: z.enum(["approve", "reject"]),
  note: z.string().max(500).optional(),
  snapshot: z.string().max(400_000).optional(),
  provider: z.string().max(32).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "Expected a JSON body with decision (approve or reject).");
  return sseResponse(resumeRun({ runId: id, ...parsed.data }, { signal: request.signal }), request.signal);
}
