import type { AIMessage, BaseMessage } from "@langchain/core/messages";
import type { z } from "zod";
import type { ProviderName } from "../config";

export type AgentName =
  | "triage"
  | "supervisor"
  | "metrics_investigator"
  | "logs_investigator"
  | "runbook"
  | "planner"
  | "reporter"
  | "reviewer";

export interface ToolDef {
  name: string;
  description: string;
  schema: z.ZodType;
}

export interface LlmRequest {
  agent: AgentName;
  scenarioId: string;
  messages: BaseMessage[];
  tools?: ToolDef[];
  /** Force a call to this tool (structured output). */
  toolChoice?: string;
  onToken?: (text: string) => void;
  onRetry?: (info: { attempt: number; waitMs: number; reason: string; model: string }) => void;
  signal?: AbortSignal;
  /** Position hints. Only the scripted model reads them. */
  hint?: { turn?: number; round?: number; attempt?: number };
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  /** True when the provider did not report usage and the numbers are a character based estimate. */
  estimated: boolean;
}

export interface LlmResponse {
  message: AIMessage;
  usage: LlmUsage;
  model: string;
  latencyMs: number;
  retries: number;
}

export interface LlmClient {
  provider: ProviderName;
  /** Human readable label for the UI: "Simulated model" or "Live: Gemini". */
  label: string;
  models: string[];
  call(req: LlmRequest): Promise<LlmResponse>;
}
