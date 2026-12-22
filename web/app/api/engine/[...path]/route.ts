// The browser's way to the engine: /api/* only, passed through (the event stream included). POST reaches only the
// writes the engine has (practice checks, agent reasons, approval push subscriptions, and an owner's signed change to
// their account's Autopilot). The engine itself never needs a public address.
import { ENGINE_URL } from "@/lib/data";

export const dynamic = "force-dynamic";

const SAFE = /^[a-zA-Z0-9/_:.-]+$/;
const POSTS = new Set(["practice/check", "reasons", "push/subscribe", "push/unsubscribe"]);
const AUTOPILOT = /^accounts\/0x[0-9a-fA-F]{40}\/autopilot$/;

/** Who the visitor is, passed on so the engine's per-address limit counts the visitor, not this server. */
function fwd(req: Request): Record<string, string> {
  const ip = req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip");
  return ip ? { "x-forwarded-for": ip.split(",")[0]!.trim() } : {};
}

function target(path: string[], req: Request): string | null {
  // the SDK adds /api to the address it is given, so /api/engine/api/x and /api/engine/x both reach the engine's /api/x
  const p = path.join("/").replace(/^api\//, "");
  if (!SAFE.test(p) || p.includes("..")) return null;
  return ENGINE_URL + "/api/" + p + new URL(req.url).search;
}

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const url = target(path, req);
  if (!url) return Response.json({ error: "bad path" }, { status: 400 });
  const stream = path.join("/") === "stream";
  try {
    const r = await fetch(url, { cache: "no-store", headers: fwd(req), signal: stream ? req.signal : AbortSignal.timeout(15_000) });
    if (stream) return new Response(r.body, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" } });
    return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "the engine did not answer" }, { status: 502 });
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const p = path.join("/").replace(/^api\//, "");
  const url = target(path, req);
  if (!url || !(POSTS.has(p) || AUTOPILOT.test(p))) return Response.json({ error: "not found" }, { status: 404 });
  const body = await req.text();
  if (body.length > 64 * 1024) return Response.json({ error: "body too large" }, { status: 413 });
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...fwd(req) }, body, signal: AbortSignal.timeout(20_000) });
    return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "the engine did not answer" }, { status: 502 });
  }
}
