// Block times. Logs carry no usable timestamp on this chain, so each read range keeps a few block headers as anchors
// and every block between two anchors gets its time by straight-line interpolation (blocks come about ten a second).
import type { PublicClient } from "viem";
import type { DB } from "../db.js";

export const ANCHOR_EVERY = 20_000n;

export class BlockTimes {
  constructor(
    private db: DB,
    private client: Pick<PublicClient, "getBlock">,
  ) {}

  private put = (b: bigint, t: number) => this.db.prepare("INSERT OR REPLACE INTO block_times (block, time) VALUES (?, ?)").run(Number(b), t);

  /** Reads anchors across [from, to] (both ends and every ANCHOR_EVERY blocks between), skipping those already kept. */
  async anchor(from: bigint, to: bigint): Promise<void> {
    const want: bigint[] = [from];
    for (let b = (from / ANCHOR_EVERY + 1n) * ANCHOR_EVERY; b < to; b += ANCHOR_EVERY) want.push(b);
    want.push(to);
    const have = new Set((this.db.prepare(`SELECT block FROM block_times WHERE block BETWEEN ? AND ?`).all(Number(from), Number(to)) as { block: number }[]).map((r) => r.block));
    const missing = [...new Set(want.map(Number))].filter((b) => !have.has(b));
    const blocks = await Promise.all(missing.map((b) => this.client.getBlock({ blockNumber: BigInt(b) })));
    this.db.transaction(() => blocks.forEach((blk) => this.put(blk.number!, Number(blk.timestamp))))();
  }

  /** The time of a block from the anchors on either side, or null when there are none. */
  timeOf(block: bigint | number): number | null {
    const b = Number(block);
    const lo = this.db.prepare("SELECT block, time FROM block_times WHERE block <= ? ORDER BY block DESC LIMIT 1").get(b) as { block: number; time: number } | undefined;
    const hi = this.db.prepare("SELECT block, time FROM block_times WHERE block >= ? ORDER BY block ASC LIMIT 1").get(b) as { block: number; time: number } | undefined;
    if (lo && lo.block === b) return lo.time;
    if (lo && hi) return interpolate(lo, hi, b);
    // past the newest anchor: ten blocks a second from it
    if (lo) return lo.time + Math.floor((b - lo.block) / 10);
    if (hi) return hi.time - Math.ceil((hi.block - b) / 10);
    return null;
  }

  /** A function for many lookups inside one range, with the anchors read once. */
  mapper(from: bigint, to: bigint): (block: bigint | number) => number {
    const rows = this.db.prepare("SELECT block, time FROM block_times WHERE block BETWEEN ? AND ? ORDER BY block").all(Number(from) - Number(ANCHOR_EVERY), Number(to) + Number(ANCHOR_EVERY)) as { block: number; time: number }[];
    return (block) => {
      const b = Number(block);
      let i = 0;
      let j = rows.length - 1;
      if (!rows.length) return this.timeOf(b) ?? 0;
      if (b <= rows[0]!.block) return rows[0]!.time - Math.ceil((rows[0]!.block - b) / 10);
      if (b >= rows[j]!.block) return rows[j]!.time + Math.floor((b - rows[j]!.block) / 10);
      while (j - i > 1) {
        const m = (i + j) >> 1;
        if (rows[m]!.block <= b) i = m;
        else j = m;
      }
      return interpolate(rows[i]!, rows[j]!, b);
    };
  }
}

export function interpolate(lo: { block: number; time: number }, hi: { block: number; time: number }, b: number): number {
  if (hi.block === lo.block) return lo.time;
  return lo.time + Math.floor(((hi.time - lo.time) * (b - lo.block)) / (hi.block - lo.block));
}
