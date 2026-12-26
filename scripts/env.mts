// Loads .env.local the way Next.js does, for scripts run with tsx. Never prints values.
import nextEnv from "@next/env";
nextEnv.loadEnvConfig(process.cwd(), true, { info: () => {}, error: () => {} });
