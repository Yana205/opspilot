import { z } from "zod";

/**
 * Structured outputs. Each schema is sent to the model as a forced tool call
 * and the arguments are validated here, so downstream code never parses prose.
 * Shapes are kept flat (no unions) so every provider's function calling accepts them.
 */

export const TriageSchema = z.object({
  severity: z.enum(["SEV1", "SEV2", "SEV3", "SEV4"]).describe("SEV1 is a customer facing outage, SEV4 is cosmetic"),
  category: z.enum(["latency", "errors", "crash", "capacity", "data_pipeline", "other"]),
  affected_service: z.string(),
  blast_radius: z.string().describe("Who and what is affected, in one or two sentences"),
  customer_impact: z.string(),
  signals: z.array(z.string()).describe("Facts taken from the alert itself"),
  initial_questions: z.array(z.string()).describe("What the investigation should answer first"),
});
export type Triage = z.infer<typeof TriageSchema>;

export const RouteSchema = z.object({
  next: z.enum(["investigate", "remediate", "close"]).describe("investigate: gather more evidence. remediate: root cause is supported, move to runbook and plan. close: no action is needed"),
  investigators: z.array(z.enum(["metrics", "logs"])).describe("Which investigators to run when next is investigate"),
  focus: z.string().describe("Concrete instructions for the next step"),
  hypothesis: z.string().describe("Current best root cause hypothesis"),
  confidence: z.number().describe("0 to 1"),
  reasoning: z.string().describe("One or two sentences"),
});
export type Route = z.infer<typeof RouteSchema>;

export const RunbookChoiceSchema = z.object({
  runbook_id: z.string().describe("Id of the best matching runbook from the candidates"),
  matches: z.boolean().describe("False if no candidate really fits this incident"),
  why: z.string(),
  steps: z.array(z.string()).describe("The runbook steps that apply here, adapted to this incident"),
  cautions: z.array(z.string()),
});
export type RunbookChoice = z.infer<typeof RunbookChoiceSchema>;

export const PlanActionSchema = z.object({
  // Deliberately a plain string: the allowlist in sim/actions.ts is the single place that
  // decides what is permitted, so a bad action is reported as "blocked" instead of a parse error.
  action: z.string().describe("One of: rollback_deploy, restart_workload, scale_workload, set_memory_limit, set_log_level, prune_logs"),
  target: z.string().describe("Service or node name from the catalog"),
  to_version: z.string().optional().describe("rollback_deploy only"),
  replicas: z.number().optional().describe("scale_workload only"),
  memory_limit: z.string().optional().describe("set_memory_limit only, for example 3Gi"),
  log_level: z.string().optional().describe("set_log_level only"),
  reason: z.string(),
});

export const PlanSchema = z.object({
  summary: z.string(),
  actions: z.array(PlanActionSchema).describe("One to three actions, in execution order. Empty if no allowlisted action fits"),
  risk: z.enum(["low", "medium", "high"]),
  expected_effect: z.string().describe("What should change, and which metric will show it"),
  rollback_plan: z.string(),
  evidence_ids: z.array(z.string()).describe("Evidence ids that justify this plan"),
});
export type Plan = z.infer<typeof PlanSchema>;

export const ReportSchema = z.object({
  title: z.string(),
  summary: z.string().describe("Two or three sentences for someone who was not on the incident"),
  severity: z.string(),
  root_cause: z.object({
    statement: z.string(),
    evidence_ids: z.array(z.string()),
  }),
  timeline: z.array(
    z.object({
      time: z.string().describe("HH:MM"),
      event: z.string(),
      evidence_ids: z.array(z.string()),
    }),
  ),
  actions_taken: z.array(z.string()),
  resolution_status: z.enum(["resolved", "mitigated", "unresolved"]),
  follow_ups: z.array(z.string()),
});
export type Report = z.infer<typeof ReportSchema>;

export const ReviewSchema = z.object({
  approved: z.boolean(),
  unsupported_claims: z.array(z.string()).describe("Claims in the report that the cited evidence does not support"),
  notes: z.string(),
});
export type Review = z.infer<typeof ReviewSchema>;
