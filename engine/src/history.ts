// Price history from Chainlink itself: each feed's past rounds, read backwards from the latest one, kept as one price
// per token and hour. It gives the compare page its yardstick from the first start (what simply holding ETH or a stock
// did over the last 30 days) without waiting a month for the engine's own readings.
import { parseAbi, type PublicClient } from "viem";
import { KNOWN_TOKENS } from "@helmprotocol/sdk";
import type { DB } from "./db.js";

const ROUND_ABI = parseAbi([
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
  "function getRoundData(uint80 id) view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
]);

export const HOLD_SYMBOLS = ["WETH", "NVDA", "SPY", "TSLA"] as const;
const BATCH = 60;

/** Reads a feed's rounds back to `since` (at most `maxRounds`) and stores the last price of each hour. */
export async function backfillFeed(db: DB, client: Pick<PublicClient, "readContract" | "multicall">, token: string, feed: `0x${string}`, since: number, maxRounds = 3000): Promise<number> {
  const latest = (await client.readContract({ address: feed, abi: ROUND_ABI, functionName: "latestRoundData" })) as readonly [bigint, bigint, bigint, bigint, bigint];
  const phase = latest[0] >> 64n;
  let n = latest[0] & ((1n << 64n) - 1n);
  const put = db.prepare("INSERT OR IGNORE INTO price_hours (token, hour, price) VALUES (?, ?, ?)");
  let stored = 0;
  let read = 0;
  let done = false;
  const rows: { hour: number; price: bigint }[] = [];
  while (!done && n > 0n && read < maxRounds) {
    const ids: bigint[] = [];
    for (let i = 0; i < BATCH && n - BigInt(i) > 0n; i++) ids.push((phase << 64n) | (n - BigInt(i)));
    const res = (await client.multicall({ contracts: ids.map((id) => ({ address: feed, abi: ROUND_ABI, functionName: "getRoundData" as const, args: [id] })), allowFailure: true })) as { status: string; result?: readonly [bigint, bigint, bigint, bigint, bigint] }[];
    for (const r of res) {
      read++;
      if (r.status !== "success" || !r.result) continue;
      const at = Number(r.result[3]);
      if (at < since) {
        done = true;
        break;
      }
      if (r.result[1] > 0n) rows.push({ hour: Math.floor(at / 3600), price: r.result[1] });
    }
    n -= BigInt(ids.length);
  }
  // rows run newest first: the first seen of each hour is that hour's last price
  db.transaction(() => {
    const seen = new Set<number>();
    for (const r of rows) {
      if (seen.has(r.hour)) continue;
      seen.add(r.hour);
      stored += put.run(token, r.hour, r.price.toString()).changes;
    }
  })();
  return stored;
}

export async function backfillHolds(db: DB, client: Pick<PublicClient, "readContract" | "multicall">, days = 31, now = Math.floor(Date.now() / 1000)): Promise<number> {
  let n = 0;
  for (const s of HOLD_SYMBOLS) {
    const k = KNOWN_TOKENS.find((t) => t.symbol === s)!;
    n += await backfillFeed(db, client, k.token, k.feed, now - days * 86_400).catch(() => 0);
  }
  return n;
}

/** Day closes of each hold token over `days`, as the compare chart draws them. */
export function holdLines(db: DB, days = 30, now = Math.floor(Date.now() / 1000)) {
  const out: { symbol: string; points: { t: number; price: string }[] }[] = [];
  for (const s of HOLD_SYMBOLS) {
    const k = KNOWN_TOKENS.find((t) => t.symbol === s)!;
    const points: { t: number; price: string }[] = [];
    for (let d = days; d >= 0; d--) {
      const t = now - d * 86_400;
      const r = db.prepare("SELECT price FROM price_hours WHERE token = ? AND hour <= ? ORDER BY hour DESC LIMIT 1").get(k.token, Math.floor(t / 3600)) as { price: string } | undefined;
      if (r) points.push({ t, price: r.price });
    }
    out.push({ symbol: s === "WETH" ? "ETH" : s, points });
  }
  return out;
}
