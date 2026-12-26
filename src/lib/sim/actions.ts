import { z } from "zod";
import type { ActionType, RemediationAction, Scenario } from "./types";

/**
 * The remediation allowlist. The executor refuses anything that is not listed
 * here or that fails its parameter schema, no matter what a model (or text a
 * model read in a log line) asks for.
 */
const memory = z.string().regex(/^\d+(\.\d+)?(Mi|Gi)$/, "memory_limit must look like 512Mi or 3Gi");

export const ACTION_SCHEMAS: Record<ActionType, z.ZodType> = {
  rollback_deploy: z.object({ target: z.string().min(1), to_version: z.string().min(1) }),
  restart_workload: z.object({ target: z.string().min(1) }),
  scale_workload: z.object({ target: z.string().min(1), replicas: z.number().int().min(1).max(20) }),
  set_memory_limit: z.object({ target: z.string().min(1), memory_limit: memory }),
  set_log_level: z.object({ target: z.string().min(1), log_level: z.enum(["debug", "info", "warn", "error"]) }),
  prune_logs: z.object({ target: z.string().min(1) }),
};

export const ALLOWED_ACTIONS = Object.keys(ACTION_SCHEMAS) as ActionType[];

export const ACTION_DESCRIPTIONS: Record<ActionType, string> = {
  rollback_deploy: "Roll a workload or artifact pointer back to a previous version (needs to_version).",
  restart_workload: "Rolling restart of a deployment.",
  scale_workload: "Set the replica count of a deployment, raising the HPA ceiling if needed (needs replicas, 1 to 20).",
  set_memory_limit: "Change the container memory limit of a deployment (needs memory_limit such as 3Gi, at most 8Gi).",
  set_log_level: "Change the log level of a deployment (needs log_level: debug, info, warn or error).",
  prune_logs: "Delete rotated container logs on a node to reclaim disk.",
};

export interface ValidationResult {
  ok: boolean;
  error?: string;
  action?: RemediationAction;
}

/** Validates one proposed action against the allowlist and the scenario's inventory. */
export function validateAction(scenario: Scenario, raw: unknown): ValidationResult {
  const input = (raw ?? {}) as Record<string, unknown>;
  const type = String(input.action ?? "");
  if (!ALLOWED_ACTIONS.includes(type as ActionType)) {
    return { ok: false, error: `action "${type}" is not on the allowlist (${ALLOWED_ACTIONS.join(", ")})` };
  }
  const normalised = { ...input, log_level: typeof input.log_level === "string" ? input.log_level.toLowerCase() : input.log_level };
  const parsed = ACTION_SCHEMAS[type as ActionType].safeParse(normalised);
  if (!parsed.success) {
    return { ok: false, error: `${type}: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}` };
  }
  const params = parsed.data as Omit<RemediationAction, "action">;
  const service = scenario.services.find((s) => s.name === params.target);
  if (!service) {
    return { ok: false, error: `${type}: unknown target "${params.target}". Known targets: ${scenario.services.map((s) => s.name).join(", ")}` };
  }
  if (type === "prune_logs" && service.kind !== "node") return { ok: false, error: `prune_logs: target must be a node, "${service.name}" is a ${service.kind}` };
  if (["restart_workload", "scale_workload", "set_memory_limit", "set_log_level"].includes(type) && service.kind !== "deployment") {
    return { ok: false, error: `${type}: target must be a deployment, "${service.name}" is a ${service.kind}` };
  }
  if (type === "rollback_deploy") {
    const known = scenario.changes.filter((c) => c.service === service.name && c.previous_version).map((c) => c.previous_version);
    if (!known.includes(params.to_version)) {
      return { ok: false, error: `rollback_deploy: "${params.to_version}" is not a previous version of ${service.name} (known: ${known.join(", ") || "none"})` };
    }
  }
  if (type === "set_memory_limit") {
    const m = /^(\d+(?:\.\d+)?)(Mi|Gi)$/.exec(params.memory_limit ?? "");
    const mib = m ? Number(m[1]) * (m[2] === "Gi" ? 1024 : 1) : NaN;
    if (!(mib >= 64 && mib <= 8192)) return { ok: false, error: "set_memory_limit: memory_limit must be between 64Mi and 8Gi" };
  }
  return { ok: true, action: { action: type as ActionType, ...params, reason: typeof input.reason === "string" ? input.reason : undefined } };
}

export function describeAction(a: RemediationAction): string {
  switch (a.action) {
    case "rollback_deploy":
      return `Roll back ${a.target} to ${a.to_version}`;
    case "restart_workload":
      return `Rolling restart of ${a.target}`;
    case "scale_workload":
      return `Scale ${a.target} to ${a.replicas} replicas`;
    case "set_memory_limit":
      return `Set memory limit of ${a.target} to ${a.memory_limit}`;
    case "set_log_level":
      return `Set log level of ${a.target} to ${a.log_level?.toUpperCase()}`;
    case "prune_logs":
      return `Prune container logs on ${a.target}`;
  }
}
