import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Everything runs offline against the scripted model, with its delays switched off.
    env: { MOCK_SPEED: "0", LLM_PROVIDER: "mock", GEMINI_API_KEY: "", GOOGLE_API_KEY: "", ANTHROPIC_API_KEY: "" },
    testTimeout: 20_000,
  },
});
