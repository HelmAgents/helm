// A read-only go-between for local forks of Robinhood Chain (anvil, forge fork tests). It answers reads from the real
// chain and refuses everything that could send, sign or change anything there: only the methods on READS pass.
//
//   node scripts/readonly-proxy.mjs <port> [upstream]      (upstream: the public node by default)
//
// The public node keeps the state of an old block for a few minutes only, and a fork made at one block keeps asking
// for that block for as long as it lives: whatever it first touches later, it could no longer read. Through this, a
// state read the node no longer has for the fork's block is asked again at the newest block (the same answer, or a
// fresher one for a price feed), and what it did answer is kept and said again. GET / reports what happened.
import { createServer } from "node:http";
import { execFile } from "node:child_process";

const [portRaw, upstreamRaw] = process.argv.slice(2);
const port = Number(portRaw);
const upstream = upstreamRaw || "https://rpc.mainnet.chain.robinhood.com";
if (!port) throw new Error("usage: readonly-proxy.mjs <port> [upstream]");

export const READS = new Set([
  "eth_chainId", "net_version", "web3_clientVersion", "eth_blockNumber", "eth_getBlockByNumber", "eth_getBlockByHash",
  "eth_getBalance", "eth_getCode", "eth_getStorageAt", "eth_getTransactionCount", "eth_call", "eth_estimateGas",
  "eth_getLogs", "eth_getTransactionByHash", "eth_getTransactionReceipt", "eth_gasPrice", "eth_maxPriorityFeePerGas",
  "eth_feeHistory", "eth_getProof", "eth_getBlockReceipts", "eth_syncing", "eth_getTransactionByBlockNumberAndIndex",
]);

const stats = { refused: 0, refusedMethods: new Set(), lateReads: 0, turnedAway: 0, answered: 0 };
const kept = new Map();
const STATE = /^eth_(getStorageAt|getBalance|getTransactionCount|getCode|getProof|call)$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let inFlight = 0;
const waiting = [];
async function turn(fn) {
  if (inFlight >= 8) await new Promise((r) => waiting.push(r));
  inFlight++;
  try {
    return await fn();
  } finally {
    inFlight--;
    setTimeout(() => waiting.shift()?.(), 10);
  }
}

// curl: the node's front door at times turns Node's own client away while it answers curl
function curl(body) {
  return new Promise((resolve, reject) => {
    const c = execFile("curl", ["-s", "-m", "60", "-X", "POST", "-H", "content-type: application/json", "--data-binary", "@-", upstream], { maxBuffer: 256 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(out)));
    c.stdin.end(body);
  });
}

// Node's own client first (it keeps its connection open, so a read costs one round trip); curl when the front door
// answers it with anything but JSON
async function viaFetch(text) {
  const r = await fetch(upstream, { method: "POST", headers: { "content-type": "application/json" }, body: text, signal: AbortSignal.timeout(60_000) });
  const t = await r.text();
  if (!r.ok && r.status !== 400) throw new Error(`status ${r.status}`);
  return t;
}

async function ask(body) {
  const text = JSON.stringify(body);
  for (let wait = 400; ; wait = Math.min(wait * 2, 15_000)) {
    try {
      return JSON.parse(await turn(() => viaFetch(text)));
    } catch {
      try {
        return JSON.parse(await turn(() => curl(text)));
      } catch {
        stats.turnedAway++;
        await sleep(wait);
      }
    }
  }
}

async function one(q) {
  if (!q || typeof q.method !== "string") return { jsonrpc: "2.0", id: q?.id ?? null, error: { code: -32600, message: "invalid request" } };
  if (!READS.has(q.method)) {
    stats.refused++;
    stats.refusedMethods.add(q.method);
    return { jsonrpc: "2.0", id: q.id, error: { code: -32601, message: `refused: ${q.method} is not a read, and this proxy never sends anything to the real chain` } };
  }
  const state = STATE.test(q.method) && Array.isArray(q.params) && q.params.length > 0;
  const key = state ? `${q.method}:${JSON.stringify(q.params)}` : "";
  if (state && kept.has(key)) return { jsonrpc: "2.0", id: q.id, result: kept.get(key) };
  const a = await ask(q);
  stats.answered++;
  if (state && a.error === undefined && a.result !== undefined) {
    kept.set(key, a.result);
    return a;
  }
  const gone = /not available|missing trie node|pruned|state.*(unavailable|not found)/i.test(a.error?.message ?? "");
  if (!gone || !state) return a;
  stats.lateReads++;
  const b = await ask({ ...q, params: [...q.params.slice(0, -1), "latest"] });
  if (b.error === undefined && b.result !== undefined) kept.set(key, b.result);
  return b;
}

createServer((req, res) => {
  const json = (status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.method === "GET") return json(200, { ...stats, refusedMethods: [...stats.refusedMethods], kept: kept.size });
  const parts = [];
  req.on("data", (c) => parts.push(c));
  req.on("end", async () => {
    try {
      const q = JSON.parse(Buffer.concat(parts).toString("utf8"));
      json(200, Array.isArray(q) ? await Promise.all(q.map(one)) : await one(q));
    } catch (e) {
      json(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: String(e?.message || e) } });
    }
  });
}).listen(port, "127.0.0.1", () => console.log(`read-only proxy on 127.0.0.1:${port}`));
