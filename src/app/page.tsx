import { Console } from "@/components/console";
import { PROVIDER_LABELS, availableProviders } from "@/lib/config";
import { SCENARIOS, publicScenario } from "@/lib/sim/scenarios";

// Which providers exist depends on runtime env vars, so this page is rendered per request.
export const dynamic = "force-dynamic";

export default function Home() {
  const providers = availableProviders().map((id) => ({ id, label: PROVIDER_LABELS[id], live: id !== "mock" }));
  return <Console scenarios={SCENARIOS.map(publicScenario)} providers={providers} />;
}
