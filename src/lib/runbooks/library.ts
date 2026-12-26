import fs from "node:fs";
import path from "node:path";

export interface Runbook {
  id: string;
  title: string;
  tags: string[];
  body: string;
}

let cache: Runbook[] | undefined;

function parse(file: string, raw: string): Runbook {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
  const meta: Record<string, string> = {};
  if (match) {
    for (const line of match[1].split("\n")) {
      const i = line.indexOf(":");
      if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  return {
    id: meta.id ?? path.basename(file, ".md"),
    title: meta.title ?? path.basename(file, ".md"),
    tags: (meta.tags ?? "")
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean),
    body: (match ? match[2] : raw).trim(),
  };
}

/**
 * Loads the markdown runbooks from ./runbooks. The folder is added to the build output
 * explicitly (outputFileTracingIncludes in next.config.ts), so the bundler is told not
 * to trace this dynamic read itself.
 */
export function loadRunbooks(dir = path.join(/*turbopackIgnore: true*/ process.cwd(), "runbooks")): Runbook[] {
  if (cache) return cache;
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort();
  cache = files.map((f) => parse(f, fs.readFileSync(path.join(/*turbopackIgnore: true*/ dir, f), "utf8")));
  return cache;
}

const STOP = new Set("a an and are as at be by for from has have in is it its of on or that the this to was were will with not no than then so do does did after before when which".split(" "));

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((t) => t.length > 1 && !STOP.has(t));
}

export interface RunbookHit {
  runbook: Runbook;
  score: number;
  matched: string[];
}

/**
 * Keyword retrieval (BM25). No embeddings and no vector store: with a handful
 * of runbooks, lexical scoring with boosted title and tags is enough and it is
 * fully deterministic. The interface is where an embedding index would plug in.
 */
export function searchRunbooks(query: string, k = 3, runbooks = loadRunbooks()): RunbookHit[] {
  const docs = runbooks.map((r) => {
    // Title and tags are repeated to weight them above body text.
    const tokens = tokenize(`${r.title} ${r.title} ${r.tags.join(" ")} ${r.tags.join(" ")} ${r.tags.join(" ")} ${r.body}`);
    const tf = new Map<string, number>();
    for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    return { runbook: r, tf, length: tokens.length };
  });
  const avgLength = docs.reduce((sum, d) => sum + d.length, 0) / Math.max(docs.length, 1);
  const terms = [...new Set(tokenize(query))];
  const k1 = 1.4;
  const b = 0.75;
  const hits = docs.map((d) => {
    let score = 0;
    const matched: string[] = [];
    for (const term of terms) {
      const f = d.tf.get(term) ?? 0;
      if (!f) continue;
      const df = docs.filter((x) => x.tf.has(term)).length;
      const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
      score += (idf * (f * (k1 + 1))) / (f + k1 * (1 - b + (b * d.length) / avgLength));
      matched.push(term);
    }
    return { runbook: d.runbook, score: Math.round(score * 100) / 100, matched };
  });
  return hits
    .filter((h) => h.score > 0)
    .sort((a, b2) => b2.score - a.score)
    .slice(0, k);
}
