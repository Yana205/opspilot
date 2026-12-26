import type { Metadata, Viewport } from "next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "OpsPilot: multi-agent incident response copilot",
  description:
    "A LangGraph supervisor routes an alert through triage, parallel investigators with tools, a runbook agent and a remediation planner, pauses for human approval, then verifies and reports. All data is synthetic.",
};

export const viewport: Viewport = { themeColor: "#090c0f", width: "device-width", initialScale: 1 };

function Logo() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9.25" stroke="var(--color-accent)" strokeWidth="1.5" />
      <path d="M12 2.75v4M12 17.25v4M2.75 12h4M17.25 12h4" stroke="var(--color-accent)" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="12" cy="12" r="2.25" fill="var(--color-accent)" />
    </svg>
  );
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="min-h-dvh">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-raised focus:px-3 focus:py-2">
          Skip to content
        </a>
        <header className="sticky top-0 z-40 border-b border-line bg-bg/85 backdrop-blur">
          <div className="mx-auto flex h-14 max-w-[1320px] items-center justify-between px-4 sm:px-6">
            <Link href="/" className="flex items-center gap-2.5 text-[15px] font-semibold tracking-tight">
              <Logo />
              OpsPilot
            </Link>
            <nav aria-label="Main" className="flex items-center gap-1 text-sm text-muted">
              <Link href="/" className="rounded-md px-3 py-1.5 hover:bg-raised hover:text-text">
                Console
              </Link>
              <Link href="/architecture" className="rounded-md px-3 py-1.5 hover:bg-raised hover:text-text">
                Architecture
              </Link>
              <a href="https://github.com/Yana205/opspilot" className="rounded-md px-3 py-1.5 hover:bg-raised hover:text-text" target="_blank" rel="noreferrer">
                GitHub
              </a>
            </nav>
          </div>
        </header>
        <main id="main">{children}</main>
        <footer className="mt-20 border-t border-line">
          <div className="mx-auto flex max-w-[1320px] flex-col gap-2 px-4 py-6 text-xs text-dim sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p>Portfolio project by Yana Ifraimov. Every alert, metric, log line and action here is synthetic.</p>
            <p className="font-mono">TypeScript, Next.js, LangGraph</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
