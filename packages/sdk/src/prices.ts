// Dollar prices from Chainlink, read the way HelmRegistry reads them: a feed counts when its answer is above zero and it
// updated within the token's allowed age; a stock with a 24/7 feed uses whichever of its two feeds updated last.
import type { PublicClient } from "viem";
import { FEED_ABI } from "./external.js";
import { KNOWN_TOKENS, type KnownToken } from "./tokens.js";
import { NATIVE, WETH, knownToken } from "./addresses.js";

export interface Price {
  token: `0x${string}`;
  symbol: string;
  price: bigint; // 8 decimals
  decimals: number;
  updatedAt: number;
}

type Reader = Pick<PublicClient, "multicall">;

export async function readPrices(client: Reader, tokens: readonly KnownToken[] = KNOWN_TOKENS, now = Math.floor(Date.now() / 1000)): Promise<Map<string, Price>> {
  const calls = tokens.flatMap((t) => [t.feed, t.altFeed ?? t.feed].map((f) => ({ address: f, abi: FEED_ABI, functionName: "latestRoundData" as const })));
  const res = await client.multicall({ contracts: calls, allowFailure: true });
  const out = new Map<string, Price>();
  tokens.forEach((t, i) => {
    const pick = (r: (typeof res)[number]) => {
      if (r.status !== "success") return null;
      const [, answer, , updatedAt] = r.result as unknown as [bigint, bigint, bigint, bigint, bigint];
      const at = Number(updatedAt);
      if (answer <= 0n || at === 0 || at > now + 60 || now - at > t.maxAge) return null;
      return { price: answer, at };
    };
    const a = pick(res[2 * i]!);
    const b = t.altFeed ? pick(res[2 * i + 1]!) : null;
    const best = a && b ? (b.at > a.at ? b : a) : a ?? b;
    if (best) out.set(t.token, { token: t.token, symbol: t.symbol, price: best.price, decimals: t.decimals, updatedAt: best.at });
  });
  return out;
}

/** The price of a token (address(0) = ETH) from a price map, or null when it has none. */
export function priceFor(prices: Map<string, Price>, token: string): Price | null {
  const t = token.toLowerCase() === NATIVE ? WETH.token : token.toLowerCase();
  return prices.get(t) ?? null;
}

export function isPriced(token: string): boolean {
  return token.toLowerCase() === NATIVE || !!knownToken(token);
}
