// Where a trade can run: the Uniswap v2 pair, the v3 pools of each fee tier, a Pons token's launch curve or its v4 pool.
// Every candidate is one the Helm router can prove is real; quotes come from Uniswap's own quoters and the pools.
import { encodeAbiParameters, type PublicClient } from "viem";
import { NATIVE, VENUES, V3_FEES, WETH } from "./addresses.js";
import { PONS_ABI, V2_FACTORY_ABI, V2_PAIR_ABI, V3_FACTORY_ABI, V3_POOL_ABI, V3_QUOTER_ABI, V4_QUOTER_ABI, CURVE_ABI } from "./external.js";

export const VENUE = { V2: 0, V3: 1, V4: 2, CURVE: 3, AGGREGATOR: 4 } as const;
export const VENUE_NAMES = ["Uniswap v2", "Uniswap v3", "Uniswap v4", "Pons curve", "Aggregator"] as const;

export interface PoolKey {
  currency0: `0x${string}`;
  currency1: `0x${string}`;
  fee: number;
  tickSpacing: number;
  hooks: `0x${string}`;
}

export interface Route {
  venue: number;
  pool: `0x${string}`;
  data: `0x${string}`;
}

export interface Candidate {
  route: Route;
  label: string;
  key?: PoolKey;
  fee?: number;
}

const ZERO = NATIVE;
const wrap = (t: string) => (t.toLowerCase() === NATIVE ? WETH.token : (t.toLowerCase() as `0x${string}`));
const isEth = (t: string) => t.toLowerCase() === NATIVE || t.toLowerCase() === WETH.token;

export function encodeKey(k: PoolKey): `0x${string}` {
  return encodeAbiParameters(
    [{ type: "tuple", components: [{ name: "currency0", type: "address" }, { name: "currency1", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" }] }],
    [k],
  );
}

type Reader = Pick<PublicClient, "multicall" | "readContract" | "simulateContract">;

/** Every route the router can take between two tokens (address(0) is ETH). */
export async function findRoutes(client: Reader, tokenIn: string, tokenOut: string): Promise<Candidate[]> {
  const a = wrap(tokenIn);
  const b = wrap(tokenOut);
  const out: Candidate[] = [];
  const calls = [
    { address: VENUES.v2Factory, abi: V2_FACTORY_ABI, functionName: "getPair" as const, args: [a, b] as const },
    ...V3_FEES.map((fee) => ({ address: VENUES.v3Factory, abi: V3_FACTORY_ABI, functionName: "getPool" as const, args: [a, b, fee] as const })),
  ];
  const res = (await client.multicall({ contracts: calls as never, allowFailure: true })) as { status: string; result?: unknown }[];
  const pair = res[0]!.status === "success" ? (res[0]!.result as unknown as string) : ZERO;
  if (pair && pair !== ZERO) out.push({ route: { venue: VENUE.V2, pool: pair.toLowerCase() as `0x${string}`, data: "0x" }, label: "Uniswap v2" });
  const pools = V3_FEES.map((fee, i) => ({ fee, pool: res[i + 1]!.status === "success" ? (res[i + 1]!.result as unknown as string) : ZERO })).filter((p) => p.pool && p.pool !== ZERO);
  if (pools.length) {
    const liq = await client.multicall({ contracts: pools.map((p) => ({ address: p.pool as `0x${string}`, abi: V3_POOL_ABI, functionName: "liquidity" as const })), allowFailure: true });
    pools.forEach((p, i) => {
      const l = liq[i]!;
      if (l.status === "success" && (l.result as bigint) > 0n) out.push({ route: { venue: VENUE.V3, pool: p.pool.toLowerCase() as `0x${string}`, data: "0x" }, label: `Uniswap v3 ${p.fee / 10_000}%`, fee: p.fee });
    });
  }
  // a Pons token against ETH: its curve while it trades there, its v4 pool after it graduates
  const meme = isEth(tokenIn) ? tokenOut : isEth(tokenOut) ? tokenIn : null;
  if (meme && !isEth(meme)) {
    try {
      const l = (await client.readContract({ address: VENUES.ponsFactory, abi: PONS_ABI, functionName: "getLaunchedToken", args: [meme as `0x${string}`] })) as { exists: boolean; token: string; curve: `0x${string}`; pairToken: string; phase: number; poolFee: number; tickSpacing: number };
      if (l.exists && l.token.toLowerCase() === meme.toLowerCase() && l.pairToken === ZERO) {
        if (l.phase === 0) out.push({ route: { venue: VENUE.CURVE, pool: l.curve.toLowerCase() as `0x${string}`, data: "0x" }, label: "Pons launch curve" });
        if (l.phase === 2) {
          const hook = (await client.readContract({ address: VENUES.ponsFactory, abi: PONS_ABI, functionName: "memeHook" })) as `0x${string}`;
          const key: PoolKey = { currency0: ZERO, currency1: meme.toLowerCase() as `0x${string}`, fee: l.poolFee, tickSpacing: l.tickSpacing, hooks: hook };
          out.push({ route: { venue: VENUE.V4, pool: ZERO, data: encodeKey(key) }, label: "Pons pool (Uniswap v4)", key });
        }
      }
    } catch {
      /* not a launchpad token */
    }
  }
  return out;
}

/** What a route pays for `amountIn` right now, from the pool or Uniswap's quoter; null when it cannot say. */
export async function quoteRoute(client: Reader, c: Candidate, tokenIn: string, tokenOut: string, amountIn: bigint): Promise<bigint | null> {
  const a = wrap(tokenIn);
  const b = wrap(tokenOut);
  try {
    if (c.route.venue === VENUE.V2) {
      const [t0, reserves] = await Promise.all([
        client.readContract({ address: c.route.pool, abi: V2_PAIR_ABI, functionName: "token0" }) as Promise<string>,
        client.readContract({ address: c.route.pool, abi: V2_PAIR_ABI, functionName: "getReserves" }) as Promise<readonly [bigint, bigint, number]>,
      ]);
      const [rIn, rOut] = t0.toLowerCase() === a ? [reserves[0], reserves[1]] : [reserves[1], reserves[0]];
      const w = amountIn * 997n;
      return (w * rOut) / (rIn * 1000n + w);
    }
    if (c.route.venue === VENUE.V3) {
      const { result } = await client.simulateContract({ address: VENUES.v3Quoter, abi: V3_QUOTER_ABI, functionName: "quoteExactInputSingle", args: [{ tokenIn: a, tokenOut: b, amountIn, fee: c.fee!, sqrtPriceLimitX96: 0n }] });
      return (result as readonly bigint[])[0]!;
    }
    if (c.route.venue === VENUE.V4 && c.key) {
      const zeroForOne = isEth(tokenIn);
      const { result } = await client.simulateContract({ address: VENUES.v4Quoter, abi: V4_QUOTER_ABI, functionName: "quoteExactInputSingle", args: [{ poolKey: c.key, zeroForOne, exactAmount: amountIn, hookData: "0x" }] });
      return (result as readonly bigint[])[0]!;
    }
    if (c.route.venue === VENUE.CURVE && isEth(tokenIn)) {
      const who = "0x00000000000000000000000000000000000c0ffe" as const;
      const { result } = await client.simulateContract({ address: c.route.pool, abi: CURVE_ABI, functionName: "buy", args: [amountIn, 0n, who], value: amountIn, account: who, stateOverride: [{ address: who, balance: amountIn * 2n }] } as never);
      return result as bigint;
    }
  } catch {
    return null;
  }
  return null;
}

/** Each route with its quote, best first. */
export async function quoteAll(client: Reader, tokenIn: string, tokenOut: string, amountIn: bigint): Promise<(Candidate & { out: bigint | null })[]> {
  const routes = await findRoutes(client, tokenIn, tokenOut);
  const quoted = await Promise.all(routes.map(async (c) => ({ ...c, out: await quoteRoute(client, c, tokenIn, tokenOut, amountIn) })));
  return quoted.sort((x, y) => (y.out ?? -1n) > (x.out ?? -1n) ? 1 : (y.out ?? -1n) < (x.out ?? -1n) ? -1 : 0);
}
