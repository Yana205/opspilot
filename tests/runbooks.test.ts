import { describe, expect, it } from "vitest";
import { loadRunbooks, searchRunbooks, tokenize } from "@/lib/runbooks/library";
import { SCENARIOS } from "@/lib/sim/scenarios";

describe("runbook retrieval (keyword search)", () => {
  it("loads the markdown library with front matter", () => {
    const books = loadRunbooks();
    expect(books.length).toBeGreaterThanOrEqual(7);
    for (const b of books) {
      expect(b.id).toMatch(/^[a-z0-9-]+$/);
      expect(b.tags.length).toBeGreaterThan(2);
      expect(b.body).toContain("## Steps");
    }
  });

  it("tokenizes without stop words", () => {
    expect(tokenize("The HPA is at its maxReplicas!")).toEqual(["hpa", "maxreplicas"]);
  });

  it.each(SCENARIOS.map((s) => [s.id, s] as const))("%s: ranks the expected runbook first for the ground truth root cause", (_id, scenario) => {
    const hits = searchRunbooks(`${scenario.alert.title} ${scenario.alert.condition} ${scenario.truth.rootCause}`);
    expect(hits[0].runbook.id).toBe(scenario.truth.expectedRunbook);
  });

  it("returns nothing for an unrelated query", () => {
    expect(searchRunbooks("zebra xylophone")).toEqual([]);
  });
});
