import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl px-4 py-24 text-center">
      <p className="font-mono text-[11.5px] uppercase tracking-[0.14em] text-accent">404</p>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight">Nothing is deployed at this path.</h1>
      <p className="mt-3 text-sm text-muted">The console and the architecture page are the only two pages.</p>
      <Link href="/" className="mt-6 inline-block rounded-lg border border-line-strong px-4 py-2 text-sm hover:border-accent">
        Back to the console
      </Link>
    </div>
  );
}
