/**
 * Approximate list prices in USD per million tokens, used only to show a cost
 * estimate in the UI. They are not billing data: override them with
 * LLM_PRICE_INPUT_PER_MTOK and LLM_PRICE_OUTPUT_PER_MTOK. The scripted model
 * costs nothing, and a free tier key is also not billed.
 */
const TABLE: { match: RegExp; input: number; output: number }[] = [
  { match: /flash-lite/, input: 0.1, output: 0.4 },
  { match: /gemini.*flash/, input: 0.3, output: 2.5 },
  { match: /gemini.*pro/, input: 1.25, output: 10 },
  { match: /haiku/, input: 1, output: 5 },
  { match: /sonnet/, input: 3, output: 15 },
  { match: /opus/, input: 5, output: 25 },
];

export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  if (model.startsWith("scripted")) return 0;
  const envIn = Number(process.env.LLM_PRICE_INPUT_PER_MTOK);
  const envOut = Number(process.env.LLM_PRICE_OUTPUT_PER_MTOK);
  const row = TABLE.find((r) => r.match.test(model));
  const input = Number.isFinite(envIn) && process.env.LLM_PRICE_INPUT_PER_MTOK ? envIn : (row?.input ?? 0);
  const output = Number.isFinite(envOut) && process.env.LLM_PRICE_OUTPUT_PER_MTOK ? envOut : (row?.output ?? 0);
  return (inputTokens * input + outputTokens * output) / 1_000_000;
}
