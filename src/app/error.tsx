"use client";

import { useEffect } from "react";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto max-w-xl px-4 py-24 text-center">
      <p className="font-mono text-[11.5px] uppercase tracking-[0.14em] text-bad">Something broke in the console</p>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight">The page hit an error it could not recover from.</h1>
      <p className="mt-3 text-sm leading-relaxed text-muted">
        No action was executed by this failure: remediation only runs on the server after an explicit approval. You can reload the console and start the incident again.
      </p>
      <button type="button" onClick={reset} className="mt-6 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-bg hover:brightness-110">
        Reload the console
      </button>
    </div>
  );
}
