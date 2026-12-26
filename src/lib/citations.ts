/** Evidence ids cited in a text. Accepts [M1] and grouped forms such as [M1, L2]. Safe to import in the browser. */
export const CITATION_PATTERN = /\[((?:[MLXVH]\d+)(?:\s*[,;]\s*[MLXVH]\d+)*)\]/g;

export function citedIds(text: string): string[] {
  const ids = [...text.matchAll(CITATION_PATTERN)].flatMap((m) => m[1].split(/\s*[,;]\s*/));
  return [...new Set(ids)];
}
