import { config } from "../config";

const store = globalThis as unknown as { __opspilotLive?: number[] };

/**
 * Sliding one hour window on live model runs, per server instance.
 * It protects a free tier key on a public demo; it is not a real rate limiter
 * (no shared state between instances).
 */
export function takeLiveRunSlot(): boolean {
  const now = Date.now();
  const recent = (store.__opspilotLive ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= config().liveRunsPerHour) {
    store.__opspilotLive = recent;
    return false;
  }
  recent.push(now);
  store.__opspilotLive = recent;
  return true;
}
