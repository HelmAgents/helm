// Phase 37: the price reader. Chainlink for ETH, USDG and every stock token (the same reading the registry contract
// makes), and the pools for any other token an account holds or trades (a Pons token's curve or v4 pool, priced in ETH
// and then in dollars). Latest prices go to `prices`, one row per token and hour to `price_hours`.
import type { PublicClient } from "viem";
import { KNOWN_TOKENS, NATIVE, WETH, readPrices, quoteAll, ERC20_ABI } from "@helmprotocol/sdk";
import type { DB } from "./db.js";

export interface PriceRow {
  token: string;
  symbol: string;
  price: string;
  decimals: number;
  updatedAt: number;
  source: "chainlink" | "pool";
}

export class PriceReader {
  last = 0;

  constructor(
    private db: DB,
    private client: PublicClient,
  ) {}

  private put(r: PriceRow, now: number) {
    this.db
      .prepare("INSERT INTO prices (token, symbol, price, decimals, updated_at, source) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(token) DO UPDATE SET symbol = excluded.symbol, price = excluded.price, decimals = excluded.decimals, updated_at = excluded.updated_at, source = excluded.source")
      .run(r.token, r.symbol, r.price, r.decimals, r.updatedAt, r.source);
    this.db.prepare("INSERT OR REPLACE INTO price_hours (token, hour, price) VALUES (?, ?, ?)").run(r.token, Math.floor(now / 3600), r.price);
  }

  /** Reads every Chainlink feed, then a pool price for each other token seen in a trade. */
  async tick(now = Math.floor(Date.now() / 1000)): Promise<number> {
    const prices = await readPrices(this.client, KNOWN_TOKENS, now);
    this.db.transaction(() => {
      for (const p of prices.values()) this.put({ token: p.token, symbol: p.symbol, price: p.price.toString(), decimals: p.decimals, updatedAt: p.updatedAt, source: "chainlink" }, now);
    })();
    const eth = prices.get(WETH.token);
    let n = prices.size;
    if (eth) n += await this.pools(eth.price, now);
    this.last = now;
    return n;
  }

  /** Tokens without a feed that accounts traded: the best route's price for a small sale into ETH. */
  private async pools(ethPrice: bigint, now: number): Promise<number> {
    const known = new Set(KNOWN_TOKENS.map((k) => k.token));
    const rows = this.db.prepare("SELECT DISTINCT token_out AS t FROM trades UNION SELECT DISTINCT token_in AS t FROM trades").all() as { t: string }[];
    const others = rows.map((r) => r.t).filter((t) => t !== NATIVE && !known.has(t as `0x${string}`)).slice(0, 40);
    let n = 0;
    for (const t of others) {
      try {
        const [decimals, symbol] = await Promise.all([
          this.client.readContract({ address: t as `0x${string}`, abi: ERC20_ABI, functionName: "decimals" }) as Promise<number>,
          this.client.readContract({ address: t as `0x${string}`, abi: ERC20_ABI, functionName: "symbol" }) as Promise<string>,
        ]);
        const one = 10n ** BigInt(Number(decimals));
        const q = (await quoteAll(this.client, t, NATIVE, one)).find((r) => r.out && r.out > 0n);
        if (!q?.out) continue;
        // ETH per token times dollars per ETH, kept at 8 decimals
        const price = (q.out * ethPrice) / 10n ** 18n;
        this.put({ token: t, symbol, price: price.toString(), decimals: Number(decimals), updatedAt: now, source: "pool" }, now);
        n++;
      } catch {
        /* a token that cannot be priced stays unpriced */
      }
    }
    return n;
  }

  all(): PriceRow[] {
    return (this.db.prepare("SELECT token, symbol, price, decimals, updated_at AS updatedAt, source FROM prices ORDER BY symbol").all() as PriceRow[]);
  }

  /** Price (8 decimals) of a token now, or at an hour, or null. ETH is WETH. */
  price(token: string, hour?: number): bigint | null {
    const t = token.toLowerCase() === NATIVE ? WETH.token : token.toLowerCase();
    const r = (hour === undefined
      ? this.db.prepare("SELECT price FROM prices WHERE token = ?").get(t)
      : this.db.prepare("SELECT price FROM price_hours WHERE token = ? AND hour <= ? ORDER BY hour DESC LIMIT 1").get(t, hour)) as { price: string } | undefined;
    return r ? BigInt(r.price) : null;
  }

  decimals(token: string): number | null {
    const t = token.toLowerCase() === NATIVE ? WETH.token : token.toLowerCase();
    const r = this.db.prepare("SELECT decimals FROM prices WHERE token = ?").get(t) as { decimals: number } | undefined;
    return r?.decimals ?? KNOWN_TOKENS.find((k) => k.token === t)?.decimals ?? null;
  }

  symbol(token: string): string {
    const t = token.toLowerCase();
    if (t === NATIVE) return "ETH";
    const r = this.db.prepare("SELECT symbol FROM prices WHERE token = ?").get(t) as { symbol: string } | undefined;
    return r?.symbol ?? KNOWN_TOKENS.find((k) => k.token === t)?.symbol ?? t.slice(0, 8);
  }

  /** Dollars (6 decimals) of an amount now, or null. */
  usd(token: string, amount: bigint, hour?: number): bigint | null {
    const p = this.price(token, hour);
    const d = this.decimals(token);
    if (p === null || d === null) return null;
    return (amount * p) / 10n ** BigInt(d + 2);
  }
}
