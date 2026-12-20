// Contracts on Robinhood Chain that Helm trades through, each checked on the live chain (code present, the function
// Helm calls present). Compare addresses lowercased.
import { KNOWN_TOKENS, type KnownToken } from "./tokens.js";

export const NATIVE = "0x0000000000000000000000000000000000000000" as const;

export const VENUES = {
  v2Factory: "0x8bceaa40b9acdfaedf85adf4ff01f5ad6517937f",
  v3Factory: "0x1f7d7550b1b028f7571e69a784071f0205fd2efa",
  v3Quoter: "0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7",
  poolManager: "0x8366a39cc670b4001a1121b8f6a443a643e40951",
  v4Quoter: "0x8dc178efb8111bb0973dd9d722ebeff267c98f94",
  stateView: "0xf3334192d15450cdd385c8b70e03f9a6bd9e673b",
  ponsFactory: "0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e",
  kyber: "0x6131b5fae19ea4f9d964eac0408e4408b66337b5",
  openOcean: "0x6352a56caadc4f1e25cd6c75970fa768a3304e64",
} as const;

/** Uniswap v3 fee tiers on Robinhood Chain. */
export const V3_FEES = [100, 500, 3000, 10_000] as const;

/** Where a Helm system was deployed. Null until it is; set with HELM_FACTORY (and friends) or pass your own. */
export interface HelmDeployment {
  factory: `0x${string}`;
  registry: `0x${string}`;
  router: `0x${string}`;
  startBlock?: bigint;
}

export const MAINNET_DEPLOYMENT: HelmDeployment | null = null;

export const WETH = KNOWN_TOKENS.find((t) => t.symbol === "WETH")!;
export const USDG = KNOWN_TOKENS.find((t) => t.symbol === "USDG")!;

const BY_ADDRESS = new Map(KNOWN_TOKENS.map((t) => [t.token, t]));
export function knownToken(address: string): KnownToken | undefined {
  return BY_ADDRESS.get(address.toLowerCase() as `0x${string}`);
}
export function knownSymbol(symbol: string): KnownToken | undefined {
  const s = symbol.trim().toUpperCase();
  if (s === "ETH") return WETH;
  return KNOWN_TOKENS.find((t) => t.symbol === s);
}

/** ETH and WETH are one asset in Helm: address(0) is ETH. */
export function sameAsset(a: string, b: string): boolean {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  const eth = (z: string) => z === NATIVE || z === WETH.token;
  return x === y || (eth(x) && eth(y));
}

export function sameAddress(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a.toLowerCase() === b.toLowerCase();
}
