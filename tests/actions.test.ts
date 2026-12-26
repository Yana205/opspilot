import { describe, expect, it } from "vitest";
import { ALLOWED_ACTIONS, validateAction } from "@/lib/sim/actions";
import { getScenario } from "@/lib/sim/scenarios";

const orders = getScenario("deploy-5xx")!;
const reco = getScenario("crashloop")!;
const disk = getScenario("disk-pressure")!;

describe("remediation allowlist", () => {
  it("has exactly six action types", () => {
    expect(ALLOWED_ACTIONS).toEqual(["rollback_deploy", "restart_workload", "scale_workload", "set_memory_limit", "set_log_level", "prune_logs"]);
  });

  it("accepts valid actions and strips unknown fields", () => {
    const ok = validateAction(orders, { action: "rollback_deploy", target: "orders-api", to_version: "v3.7.4", reason: "bad release", shell: "rm -rf /" });
    expect(ok.ok).toBe(true);
    expect(ok.action).toEqual({ action: "rollback_deploy", target: "orders-api", to_version: "v3.7.4", reason: "bad release" });
  });

  it.each([
    ["an action that is not on the list", { action: "delete_volume", target: "orders-db" }, "not on the allowlist"],
    ["a shell command", { action: "run_command", target: "orders-api", command: "kubectl delete ns shop" }, "not on the allowlist"],
    ["scaling to zero", { action: "scale_workload", target: "orders-api", replicas: 0 }, "replicas"],
    ["scaling to an absurd size", { action: "scale_workload", target: "orders-api", replicas: 500 }, "replicas"],
    ["an unknown target", { action: "restart_workload", target: "kube-apiserver" }, "unknown target"],
    ["a rollback to a version that never existed", { action: "rollback_deploy", target: "orders-api", to_version: "v0.0.1" }, "not a previous version"],
    ["a rollback with no version", { action: "rollback_deploy", target: "orders-api" }, "to_version"],
    ["restarting a database", { action: "restart_workload", target: "orders-db" }, "must be a deployment"],
    ["a missing action", { target: "orders-api" }, "not on the allowlist"],
    ["nothing at all", null, "not on the allowlist"],
  ])("refuses %s", (_name, proposed, message) => {
    const result = validateAction(orders, proposed);
    expect(result.ok).toBe(false);
    expect(result.error).toContain(message);
  });

  it("bounds memory limits and requires a unit", () => {
    expect(validateAction(reco, { action: "set_memory_limit", target: "recommendation-svc", memory_limit: "3Gi" }).ok).toBe(true);
    expect(validateAction(reco, { action: "set_memory_limit", target: "recommendation-svc", memory_limit: "64Gi" }).ok).toBe(false);
    expect(validateAction(reco, { action: "set_memory_limit", target: "recommendation-svc", memory_limit: "lots" }).ok).toBe(false);
  });

  it("only prunes logs on nodes and normalises log levels", () => {
    expect(validateAction(disk, { action: "prune_logs", target: "payments-gateway" }).ok).toBe(false);
    expect(validateAction(disk, { action: "prune_logs", target: "node-7" }).ok).toBe(true);
    expect(validateAction(disk, { action: "set_log_level", target: "payments-gateway", log_level: "INFO" }).action?.log_level).toBe("info");
    expect(validateAction(disk, { action: "set_log_level", target: "payments-gateway", log_level: "off" }).ok).toBe(false);
  });
});
