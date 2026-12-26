import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server bundle for the container image. The Dockerfile sets
  // BUILD_STANDALONE=1; local builds and Vercel use the default output.
  output: process.env.BUILD_STANDALONE === "1" ? "standalone" : undefined,
  poweredByHeader: false,
  // The runbook library is read from disk at runtime, so it must be traced into the bundle.
  outputFileTracingIncludes: {
    "/**": ["./runbooks/**/*.md"],
  },
  // LangChain pulls in optional peers (langsmith's websocket client) that should be
  // resolved by Node at runtime, not by the bundler.
  serverExternalPackages: ["prom-client", "langsmith", "@langchain/core", "@langchain/langgraph", "@langchain/google-genai", "@langchain/anthropic"],
};

export default nextConfig;
