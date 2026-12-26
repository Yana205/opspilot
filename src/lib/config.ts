/** Runtime configuration, read from the environment on each call so tests can override it. */

export type ProviderName = "gemini" | "anthropic" | "mock";

export const PROVIDER_LABELS: Record<ProviderName, string> = {
  mock: "Simulated model",
  gemini: "Live: Gemini",
  anthropic: "Live: Claude",
};

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  const n = raw === undefined || raw === "" ? NaN : Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function list(name: string, fallback: string[]): string[] {
  const raw = process.env[name];
  if (!raw) return fallback;
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function geminiKey(): string | undefined {
  return process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || undefined;
}

export function anthropicKey(): string | undefined {
  return process.env.ANTHROPIC_API_KEY || undefined;
}

/** Providers that can actually run on this server. The mock is always available. */
export function availableProviders(): ProviderName[] {
  const out: ProviderName[] = ["mock"];
  if (geminiKey()) out.push("gemini");
  if (anthropicKey()) out.push("anthropic");
  return out;
}

/**
 * The provider used when a request does not name one.
 * LLM_PROVIDER wins when its key is present; with no keys at all it is the mock.
 */
export function defaultProvider(): ProviderName {
  const wanted = (process.env.LLM_PROVIDER ?? "").toLowerCase() as ProviderName;
  const available = availableProviders();
  if (available.includes(wanted)) return wanted;
  if (wanted) return "mock";
  return available.includes("gemini") ? "gemini" : available.includes("anthropic") ? "anthropic" : "mock";
}

export function config() {
  return {
    geminiModels: list("GEMINI_MODELS", [process.env.GEMINI_MODEL || "gemini-flash-latest", "gemini-flash-lite-latest", "gemini-3.8-flash"]).filter(
      (m, i, all) => all.indexOf(m) === i,
    ),
    anthropicModels: list("ANTHROPIC_MODELS", [process.env.ANTHROPIC_MODEL || "claude-haiku-5-5"]),
    /** Hard cap on model calls in one run. */
    maxLlmCalls: int("MAX_LLM_CALLS", 40),
    /** Investigation rounds the supervisor may ask for. */
    maxInvestigationRounds: int("MAX_INVESTIGATION_ROUNDS", 2),
    /** Model turns one investigator gets per round. */
    maxInvestigatorTurns: int("MAX_INVESTIGATOR_TURNS", 4),
    /** Tool calls one investigator gets per round. */
    maxToolCallsPerRound: int("MAX_TOOL_CALLS_PER_ROUND", 8),
    maxReportAttempts: 2,
    llmTimeoutMs: int("LLM_TIMEOUT_MS", 30_000),
    runTimeoutMs: int("RUN_TIMEOUT_MS", 280_000),
    llmMaxRetries: int("LLM_MAX_RETRIES", 3),
    /** Delay scale for the scripted model. 1 feels live in the UI, 0 is instant (tests, evals). */
    mockSpeed: process.env.MOCK_SPEED === undefined ? 1 : Number(process.env.MOCK_SPEED),
    /** Live runs allowed per hour per server instance. Protects a free tier key on a public demo. */
    liveRunsPerHour: int("LIVE_RUNS_PER_HOUR", 30),
    snapshotSecret: process.env.OPSPILOT_SNAPSHOT_SECRET || "opspilot-dev-secret-change-me",
    logLevel: (process.env.LOG_LEVEL ?? "info").toLowerCase(),
  };
}
