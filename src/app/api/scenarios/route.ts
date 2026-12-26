import { PROVIDER_LABELS, availableProviders, defaultProvider } from "@/lib/config";
import { SCENARIOS, publicScenario } from "@/lib/sim/scenarios";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    scenarios: SCENARIOS.map(publicScenario),
    providers: availableProviders().map((id) => ({ id, label: PROVIDER_LABELS[id], live: id !== "mock" })),
    defaultProvider: defaultProvider(),
  });
}
