import { availableProviders, config, defaultProvider, type ProviderName } from "../config";
import { LiveLlm } from "./live";
import { MockLlm } from "./mock";
import type { LlmClient } from "./types";

/**
 * Picks the model client for a run. A request may ask for a provider, but only
 * one this server has a key for; anything else falls back to the default.
 */
export function createLlm(requested?: string): LlmClient {
  const available = availableProviders();
  const provider = (requested && available.includes(requested as ProviderName) ? requested : defaultProvider()) as ProviderName;
  const cfg = config();
  if (provider === "gemini") return new LiveLlm("gemini", cfg.geminiModels);
  if (provider === "anthropic") return new LiveLlm("anthropic", cfg.anthropicModels);
  return new MockLlm();
}
