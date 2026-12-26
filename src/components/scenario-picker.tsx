"use client";

import { useRef } from "react";
import type { PublicScenario } from "@/lib/sim/scenarios";

/** Scenario cards as a radio group: arrow keys move, space or enter selects. */
export function ScenarioPicker({ scenarios, value, onChange, disabled }: { scenarios: PublicScenario[]; value: string; onChange: (id: string) => void; disabled?: boolean }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (index: number, delta: number) => {
    const next = (index + delta + scenarios.length) % scenarios.length;
    onChange(scenarios[next].id);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label="Incident scenario" className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
      {scenarios.map((s, i) => {
        const selected = s.id === value;
        return (
          <button
            key={s.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(s.id)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                e.preventDefault();
                move(i, 1);
              } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                e.preventDefault();
                move(i, -1);
              }
            }}
            className={`group flex h-full flex-col rounded-lg border p-3.5 text-left transition-colors disabled:opacity-60 ${
              selected ? "border-accent bg-[#17150f]" : "border-line bg-panel hover:border-line-strong"
            }`}
          >
            <span className="flex items-center justify-between">
              <span className={`font-mono text-[10.5px] uppercase tracking-[0.08em] ${selected ? "text-accent" : "text-dim"}`}>{s.category}</span>
              <span className={`h-3 w-3 rounded-full border ${selected ? "border-accent bg-accent shadow-[inset_0_0_0_2.5px_#17150f]" : "border-line-strong"}`} aria-hidden="true" />
            </span>
            <span className="mt-2 text-[13.5px] font-medium leading-snug">{s.title}</span>
            <span className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{s.blurb}</span>
          </button>
        );
      })}
    </div>
  );
}
