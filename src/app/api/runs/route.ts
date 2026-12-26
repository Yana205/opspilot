import { z } from "zod";
import { availableProviders } from "@/lib/config";
import { startRun } from "@/lib/graph/run";
import { takeLiveRunSlot } from "@/lib/server/limits";
import { jsonError, sseResponse } from "@/lib/server/sse";
import { getScenario } from "@/lib/sim/scenarios";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A live run on a free tier key can spend most of its time in rate limit backoff.
export const maxDuration = 300;

const Body = z.object({ scenarioId: z.string().min(1).max(64), provider: z.string().max(32).optional() });

export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "Expected a JSON body with scenarioId and an optional provider.");
  const { scenarioId, provider } = parsed.data;
  if (!getScenario(scenarioId)) return jsonError(404, `Unknown scenario "${scenarioId}".`);
  if (provider && !availableProviders().includes(provider as never)) return jsonError(400, `Provider "${provider}" is not configured on this server.`);
  if (provider && provider !== "mock" && !takeLiveRunSlot()) {
    return jsonError(429, "The live model budget for this hour is used up on this demo. Run with the simulated model instead.");
  }
  return sseResponse(startRun({ scenarioId, provider }, { signal: request.signal }), request.signal);
}
