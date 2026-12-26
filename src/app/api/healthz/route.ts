export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Liveness: the process is up and can answer. No dependencies are checked. */
export async function GET() {
  return Response.json({ status: "ok", uptime_s: Math.round(process.uptime()) });
}
