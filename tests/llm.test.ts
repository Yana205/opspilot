import { afterEach, describe, expect, it } from "vitest";
import { availableProviders, defaultProvider } from "@/lib/config";
import { breakerForTests, classifyError, orderModels, scrub } from "@/lib/llm/live";
import { estimateCostUsd } from "@/lib/llm/pricing";
import { createLlm } from "@/lib/llm/provider";

const KEYS = ["LLM_PROVIDER", "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("provider selection", () => {
  it("falls back to the scripted model when no key is set", () => {
    for (const k of KEYS) delete process.env[k];
    expect(availableProviders()).toEqual(["mock"]);
    expect(defaultProvider()).toBe("mock");
    expect(createLlm().label).toBe("Simulated model");
    expect(createLlm("gemini").provider).toBe("mock");
  });

  it("uses a live provider only when its key exists", () => {
    process.env.GEMINI_API_KEY = "test-key-not-real";
    delete process.env.LLM_PROVIDER;
    expect(defaultProvider()).toBe("gemini");
    expect(createLlm("mock").provider).toBe("mock");
    process.env.LLM_PROVIDER = "mock";
    expect(defaultProvider()).toBe("mock");
    process.env.LLM_PROVIDER = "anthropic";
    expect(defaultProvider()).toBe("mock");
  });
});

describe("live provider error handling", () => {
  it("classifies rate limits and reads the suggested delay", () => {
    expect(classifyError({ status: 429, message: "Too Many Requests" })).toMatchObject({ retryable: true, reason: "rate_limited" });
    expect(classifyError(new Error("[429 Too Many Requests] RESOURCE_EXHAUSTED. Please retry in 17.5s."))).toMatchObject({ retryable: true, reason: "rate_limited", retryAfterMs: 17500 });
  });

  it("classifies overload and timeouts as retryable, and bad requests as fatal", () => {
    expect(classifyError(new Error("[503 Service Unavailable] This model is currently experiencing high demand"))).toMatchObject({ retryable: true, reason: "upstream_error" });
    expect(classifyError(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }))).toMatchObject({ retryable: true, reason: "timeout" });
    expect(classifyError(new Error("[400 Bad Request] invalid schema"))).toMatchObject({ retryable: false });
    expect(classifyError(new Error("[401 Unauthorized] API key not valid"))).toMatchObject({ retryable: false });
  });

  it("never lets a credential through in an error message", () => {
    const leaked = scrub("fetch failed https://example.test/v1/models/x:generate?key=AIzaSyA-not-a-real-key-1234567890 with Bearer abcdefghijklmnop");
    expect(leaked).not.toContain("AIzaSyA");
    expect(leaked).not.toContain("abcdefghijklmnop");
    expect(leaked).toContain("[redacted]");
  });
});

describe("model fallback order (circuit breaker)", () => {
  const chain = ["primary", "second", "third"];

  it("keeps the configured order while every model is healthy", () => {
    expect(orderModels(chain)).toEqual(chain);
  });

  it("moves a failing model to the back and restores it after a success", () => {
    breakerForTests.demote("primary", 60_000);
    expect(orderModels(chain)).toEqual(["second", "third", "primary"]);
    breakerForTests.restore("primary");
    expect(orderModels(chain)).toEqual(chain);
  });

  it("when every model has failed, tries the one that recovers soonest first", () => {
    breakerForTests.demote("primary", 300_000);
    breakerForTests.demote("second", 20_000);
    breakerForTests.demote("third", 120_000);
    expect(orderModels(chain)).toEqual(["second", "third", "primary"]);
    // The one that then answers becomes the first choice for the next call.
    breakerForTests.restore("third");
    expect(orderModels(chain)).toEqual(["third", "second", "primary"]);
    for (const m of chain) breakerForTests.restore(m);
  });
});

describe("cost estimate", () => {
  it("is zero for the scripted model and proportional for live models", () => {
    expect(estimateCostUsd("scripted-policy", 1_000_000, 1_000_000)).toBe(0);
    const lite = estimateCostUsd("gemini-flash-lite-latest", 1_000_000, 0);
    const flash = estimateCostUsd("gemini-flash-latest", 1_000_000, 0);
    expect(lite).toBeGreaterThan(0);
    expect(flash).toBeGreaterThan(lite);
    expect(estimateCostUsd("some-unknown-model", 1000, 1000)).toBe(0);
  });
});
