"use client";

import { Fragment } from "react";
import { CITATION_PATTERN } from "@/lib/citations";

/** Renders text with evidence citations such as [M1] or [M1, L2] as buttons that jump to the evidence. */
export function Cited({ text, onCite, known }: { text: string; onCite?: (id: string) => void; known?: Set<string> }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(CITATION_PATTERN)) {
    const index = match.index ?? 0;
    if (index > last) parts.push(text.slice(last, index));
    parts.push(
      <span key={index} className="whitespace-nowrap">
        {match[1].split(/\s*[,;]\s*/).map((id) => (
          <CiteChip key={id} id={id} onCite={onCite} missing={known ? !known.has(id) : false} />
        ))}
      </span>,
    );
    last = index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>{p}</Fragment>
      ))}
    </>
  );
}

export function CiteChip({ id, onCite, missing }: { id: string; onCite?: (id: string) => void; missing?: boolean }) {
  return (
    <button
      type="button"
      onClick={() => onCite?.(id)}
      title={missing ? `${id} does not exist in the evidence` : `Show evidence ${id}`}
      className={`mx-0.5 inline-flex items-center rounded border px-1 py-px align-baseline font-mono text-[10.5px] leading-4 transition-colors ${
        missing ? "border-bad/60 text-bad line-through" : "border-line-strong text-accent hover:border-accent hover:bg-accent-soft"
      }`}
    >
      {id}
    </button>
  );
}
