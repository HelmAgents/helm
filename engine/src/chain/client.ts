// The engine's way to Robinhood Chain. Requests are spaced (the public node turns bursts away), retried with backoff
// on 429/403 and dropped sockets, and tried against each configured node in turn: HELM_RPC_URL first, then
// HELM_RPC_FALLBACK_URLS (comma separated), then the public node. Node URLs never reach a log line.
import { createPublicClient, fallback, http, type Log, type PublicClient, type Transport } from "viem";
import { PUBLIC_RPC, robinhoodChain } from "@helmprotocol/sdk";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function rpcUrls(env = process.env): string[] {
  // a rehearsal points at its local fork only: nothing may fall back to the real chain
  if (env.HELM_RPC_ONLY === "1" && env.HELM_RPC_URL) return [env.HELM_RPC_URL];
  const list = [env.HELM_RPC_URL, ...(env.HELM_RPC_FALLBACK_URLS || "").split(","), PUBLIC_RPC].map((s) => (s || "").trim()).filter(Boolean);
  return [...new Set(list)];
}

/** True when every node the engine talks to is on this machine (a local fork). */
export function onlyLocal(urls = rpcUrls()): boolean {
  return urls.every((u) => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(u));
}

/** Strips node URLs (they can carry keys) out of an error message. */
export function describeRpcError(e: unknown): string {
  const x = e as { shortMessage?: string; details?: string; message?: string; cause?: { message?: string } };
  const msg = [x?.shortMessage, x?.details, x?.cause?.message].filter(Boolean).join(": ") || String(x?.message || e);
  return msg.replace(/https?:\/\/[^\s"')]+/g, "<node>").slice(0, 240);
}

let last = 0;
const SPACING_MS = Number(process.env.HELM_RPC_SPACING_MS || 120);

/** A fetch that waits its turn and backs off when the node says slow down. */
export const pacedFetch: typeof fetch = async (input, init) => {
  let wait = 500;
  for (let attempt = 0; ; attempt++) {
    const now = Date.now();
    const at = Math.max(now, last + SPACING_MS);
    last = at;
    if (at > now) await sleep(at - now);
    try {
      const r = await fetch(input, init);
      if ((r.status === 429 || r.status === 403 || r.status >= 500) && attempt < 5) {
        await sleep(r.status === 429 ? wait * 2 : wait);
        wait = Math.min(wait * 2, 15_000);
        continue;
      }
      return r;
    } catch (e) {
      if (attempt >= 4) throw e;
      await sleep(wait);
      wait = Math.min(wait * 2, 15_000);
    }
  }
};

export function makeClient(urls = rpcUrls()): PublicClient {
  const transports: Transport[] = urls.map((u) => http(u, { fetchFn: pacedFetch, timeout: 20_000, retryCount: 1, batch: false }));
  return createPublicClient({ chain: robinhoodChain, transport: transports.length > 1 ? fallback(transports) : transports[0]!, batch: { multicall: { wait: 16 } } }) as PublicClient;
}

/** eth_getLogs over a range, split in halves whenever the node refuses (over 10,000 results, its time budget, or a
 *  span it will not take). A refusal is the node answering, not failing, so it never counts as an error. */
export async function getLogsSplit<T>(fetchRange: (from: bigint, to: bigint) => Promise<T[]>, from: bigint, to: bigint, depth = 0): Promise<T[]> {
  try {
    return await fetchRange(from, to);
  } catch (e) {
    const m = describeRpcError(e);
    if (depth < 20 && to > from && /exceeds limit|timed out|too many|range|limit|spans|narrow/i.test(m)) {
      const mid = from + (to - from) / 2n;
      const a = await getLogsSplit(fetchRange, from, mid, depth + 1);
      const b = await getLogsSplit(fetchRange, mid + 1n, to, depth + 1);
      return a.concat(b);
    }
    throw e;
  }
}

export type RawLog = Log & { blockNumber: bigint; logIndex: number; topics: `0x${string}`[]; data: `0x${string}`; address: `0x${string}`; transactionHash: `0x${string}` };

/** eth_getLogs with raw topics. Block numbers come back as bigint and log indexes as numbers. */
export async function rawGetLogs(
  client: Pick<PublicClient, "request">,
  args: { address?: `0x${string}` | `0x${string}`[]; fromBlock: bigint; toBlock: bigint; topics?: unknown },
): Promise<RawLog[]> {
  const res = (await client.request({
    method: "eth_getLogs",
    params: [{ address: args.address, topics: args.topics as never, fromBlock: `0x${args.fromBlock.toString(16)}`, toBlock: `0x${args.toBlock.toString(16)}` }],
  } as never)) as (Omit<Log, "blockNumber" | "logIndex"> & { blockNumber: string; logIndex: string })[];
  return res.map((l) => ({ ...l, blockNumber: BigInt(l.blockNumber), logIndex: Number(l.logIndex) }) as unknown as RawLog);
}
