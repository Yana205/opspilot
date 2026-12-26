import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../config";
import type { State } from "./state";

/**
 * A paused run, serialised and signed so the browser can hold it.
 *
 * Why: the default checkpointer is in memory, and on a serverless platform the
 * request that resumes a run may land on a different instance than the one that
 * paused it. The client sends the snapshot back with its decision; if the
 * thread is missing here, the run is rebuilt from the snapshot. The HMAC stops
 * a client from editing the plan it is approving. A shared checkpointer
 * (Postgres, Redis) makes this unnecessary; see docs/DECISIONS.md.
 */
function sign(payload: string): string {
  return createHmac("sha256", config().snapshotSecret).update(payload).digest("base64url");
}

export function encodeSnapshot(state: State): string {
  const payload = Buffer.from(JSON.stringify(state), "utf8").toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function decodeSnapshot(token: string): State {
  const [payload, signature] = token.split(".");
  if (!payload || !signature) throw new Error("malformed snapshot");
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new Error("snapshot signature mismatch");
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as State;
}
