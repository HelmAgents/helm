// Reads for a browser with no wallet: eth_call and a few other reads, passed to the site's node. Nothing that sends.
export const dynamic = "force-dynamic";

const RPC = process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com";
const READS = new Set(["eth_call", "eth_chainId", "eth_blockNumber", "eth_getBalance", "eth_getTransactionReceipt", "eth_estimateGas", "eth_getCode"]);

export async function POST(req: Request) {
  let q: { method?: string };
  try {
    q = (await req.json()) as { method?: string };
  } catch {
    return Response.json({ error: "not JSON" }, { status: 400 });
  }
  if (!q || typeof q.method !== "string" || !READS.has(q.method)) return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32601, message: "reads only" } }, { status: 200 });
  try {
    const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(q), signal: AbortSignal.timeout(15_000) });
    return new Response(await r.text(), { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "the node did not answer" } });
  }
}
