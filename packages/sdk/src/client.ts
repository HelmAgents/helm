// HelmClient: what an agent (or a bot, or the MCP server) uses to trade through a Helm account. It holds an agent key
// that can do one thing on chain: ask the account for a swap. The account enforces the rules; the client reads them
// first so it can say why before spending gas, and sends the agent's reason to the engine after.
import {
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  decodeEventLog,
  http,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { HelmAccountAbi } from "./abis.js";
import { NATIVE, WETH, knownSymbol, knownToken, sameAsset } from "./addresses.js";
import { PUBLIC_RPC, robinhoodChain } from "./chain.js";
import { ERC20_ABI } from "./external.js";
import { cleanReason, reasonHash, reasonMessage } from "./reason.js";
import { quoteAll, type Route } from "./routes.js";
import { readPrices, priceFor } from "./prices.js";
import { CODES, ERROR_TEXT, fairOut, minOutFor, type Code, type Rules } from "./rules.js";
import { parseUnits } from "./format.js";
import { EngineApi } from "./engine.js";

export interface HelmClientOptions {
  /** The Helm account the agent trades for. */
  account: `0x${string}`;
  /** The agent key (a private key made for this agent only). Leave out for read-only use. */
  agentKey?: Hex;
  rpcUrl?: string;
  /** The Helm engine, for reasons, history and the public feed. */
  engineUrl?: string;
  publicClient?: PublicClient;
  walletClient?: WalletClient;
  /** how long to wait for a trade to be mined (default three minutes) */
  receiptTimeoutMs?: number;
}

export interface TokenInfo {
  address: `0x${string}`;
  symbol: string;
  decimals: number;
}

export interface QuoteResult {
  tokenIn: TokenInfo;
  tokenOut: TokenInfo;
  amountIn: bigint;
  routes: { label: string; venue: number; out: bigint | null }[];
  best: { route: Route; label: string; out: bigint } | null;
  fairOut: bigint | null;
  minOut: bigint | null;
  usd: bigint;
  check: { code: Code; name: string; text: string };
}

export type TradeResult =
  | { status: "done"; tx: Hex; amountIn: bigint; amountOut: bigint; route: string; reasonSaved: boolean }
  | { status: "queued"; tx: Hex; queueId: bigint; text: string; reasonSaved: boolean }
  | { status: "refused"; code: string; text: string };

export class HelmClient {
  readonly account: `0x${string}`;
  readonly public: PublicClient;
  readonly wallet: WalletClient | null;
  readonly agent: PrivateKeyAccount | null;
  readonly engine: EngineApi | null;
  readonly receiptTimeoutMs: number;

  constructor(o: HelmClientOptions) {
    this.receiptTimeoutMs = o.receiptTimeoutMs ?? 180_000;
    this.account = o.account.toLowerCase() as `0x${string}`;
    const url = o.rpcUrl || PUBLIC_RPC;
    this.public = o.publicClient ?? (createPublicClient({ chain: robinhoodChain, transport: http(url) }) as PublicClient);
    this.agent = o.agentKey ? privateKeyToAccount(o.agentKey) : null;
    this.wallet = o.walletClient ?? (this.agent ? createWalletClient({ chain: robinhoodChain, transport: http(url), account: this.agent }) : null);
    this.engine = o.engineUrl ? new EngineApi(o.engineUrl) : null;
  }

  /** "ETH", "NVDA", "usdg" or an address. */
  async token(t: string): Promise<TokenInfo> {
    if (/^0x[0-9a-fA-F]{40}$/.test(t)) {
      const a = t.toLowerCase() as `0x${string}`;
      if (a === NATIVE) return { address: NATIVE, symbol: "ETH", decimals: 18 };
      const k = knownToken(a);
      if (k) return { address: k.token, symbol: k.symbol, decimals: k.decimals };
      const [symbol, decimals] = await Promise.all([
        this.public.readContract({ address: a, abi: ERC20_ABI, functionName: "symbol" }) as Promise<string>,
        this.public.readContract({ address: a, abi: ERC20_ABI, functionName: "decimals" }) as Promise<number>,
      ]);
      return { address: a, symbol, decimals: Number(decimals) };
    }
    if (t.trim().toUpperCase() === "ETH") return { address: NATIVE, symbol: "ETH", decimals: 18 };
    const k = knownSymbol(t);
    if (!k) throw new Error(`Unknown token "${t}". Use a stock symbol (NVDA, TSLA, ...), ETH, USDG or a token address.`);
    return { address: k.token, symbol: k.symbol, decimals: k.decimals };
  }

  async rules(): Promise<Rules> {
    return (await this.public.readContract({ address: this.account, abi: HelmAccountAbi, functionName: "rules" })) as unknown as Rules;
  }

  /** The agent's own limits and what is left of them today and this week, with the account's. */
  async budget(key = this.agent?.address) {
    if (!key) throw new Error("no agent key");
    const [a, r, d, ds, w, ws, now] = await Promise.all([
      this.public.readContract({ address: this.account, abi: HelmAccountAbi, functionName: "agent", args: [key] }) as Promise<any>,
      this.rules(),
      this.public.readContract({ address: this.account, abi: HelmAccountAbi, functionName: "dayIndex" }) as Promise<bigint>,
      this.public.readContract({ address: this.account, abi: HelmAccountAbi, functionName: "daySpent" }) as Promise<bigint>,
      this.public.readContract({ address: this.account, abi: HelmAccountAbi, functionName: "weekIndex" }) as Promise<bigint>,
      this.public.readContract({ address: this.account, abi: HelmAccountAbi, functionName: "weekSpent" }) as Promise<bigint>,
      this.public.getBlock().then((b) => Number(b.timestamp)),
    ]);
    const today = BigInt(Math.floor(now / 86_400));
    const week = (today + 3n) / 7n;
    const left = (limit: bigint, idx: bigint, spent: bigint, cur: bigint) => limit - (idx === cur ? spent : 0n);
    const min = (x: bigint, y: bigint) => (x < y ? x : y);
    return {
      active: a.active as boolean,
      expiresAt: Number(a.cfg.expiresAt),
      perTradeUsd: min(a.cfg.perTradeUsd, r.perTradeUsd),
      dayLeftUsd: min(left(a.cfg.perDayUsd, a.dayIndex, a.daySpent, today), left(r.perDayUsd, d, ds, today)),
      weekLeftUsd: min(left(a.cfg.perWeekUsd, a.weekIndex, a.weekSpent, week), left(r.perWeekUsd, w, ws, week)),
      lastTradeAt: Number(a.lastTradeAt),
      minGapSeconds: r.minGapSeconds,
    };
  }

  async status() {
    const read = (fn: string) => this.public.readContract({ address: this.account, abi: HelmAccountAbi, functionName: fn as never }) as Promise<any>;
    const [owner, frozen, reason, value, eth, held, guardian] = await Promise.all([read("owner"), read("frozen"), read("frozenReason"), read("value"), read("ethBalance"), read("held"), read("guardian")]);
    const tokens = [...new Set([WETH.token, ...(held as string[]).map((h) => h.toLowerCase())])].filter((t) => t !== WETH.token);
    const balances = await Promise.all(tokens.map(async (t) => ({ token: await this.token(t), balance: (await this.public.readContract({ address: t as `0x${string}`, abi: ERC20_ABI, functionName: "balanceOf", args: [this.account] })) as bigint })));
    return {
      account: this.account,
      owner: (owner as string).toLowerCase(),
      guardian: (guardian as string).toLowerCase(),
      frozen: frozen as boolean,
      frozenReason: ["", "owner", "guardian", "loss", "too fast"][Number(reason)] ?? "",
      valueUsd: value as bigint,
      eth: eth as bigint,
      balances: balances.filter((b) => b.balance > 0n),
    };
  }

  /** Every route's price for the trade, the fair price from Chainlink, the minimum output that sits inside the
   *  account's slippage cap, and what the account would say to it right now. */
  async quote(args: { tokenIn: string; tokenOut: string; amount: string | bigint; slippageBps?: number }): Promise<QuoteResult> {
    const [tin, tout] = await Promise.all([this.token(args.tokenIn), this.token(args.tokenOut)]);
    if (sameAsset(tin.address, tout.address)) throw new Error("ETH and WETH are one asset in Helm: pick two different tokens.");
    const amountIn = typeof args.amount === "bigint" ? args.amount : parseUnits(args.amount, tin.decimals);
    const [routes, prices, rules] = await Promise.all([quoteAll(this.public, tin.address, tout.address, amountIn), readPrices(this.public), this.rules()]);
    const pIn = priceFor(prices, tin.address);
    const pOut = priceFor(prices, tout.address);
    const fair = pIn && pOut ? fairOut(amountIn, pIn.price, tin.decimals, pOut.price, tout.decimals) : null;
    const best = routes.find((r) => r.out !== null && r.out > 0n) ?? null;
    const slip = Math.min(args.slippageBps ?? rules.maxSlippageBps, rules.maxSlippageBps);
    let minOut: bigint | null = null;
    if (best?.out) {
      minOut = (best.out * BigInt(10_000 - Math.min(slip, 50))) / 10_000n;
      if (fair) {
        const floor = minOutFor(fair, rules.maxSlippageBps);
        if (minOut < floor) minOut = floor <= best.out ? floor : minOut;
      }
    }
    const route = best?.route ?? { venue: 0, pool: NATIVE, data: "0x" as Hex };
    const check = await this.check(tin.address, tout.address, amountIn, minOut ?? 1n, route);
    return {
      tokenIn: tin,
      tokenOut: tout,
      amountIn,
      routes: routes.map((r) => ({ label: r.label, venue: r.route.venue, out: r.out })),
      best: best && best.out ? { route: best.route, label: best.label, out: best.out } : null,
      fairOut: fair,
      minOut,
      usd: check.usd,
      check: { code: check.code, name: CODES[check.code].name, text: CODES[check.code].text },
    };
  }

  /** The chain's own clock (a deadline is checked against block time, not this machine's). */
  async chainNow(): Promise<number> {
    try {
      return Number((await this.public.getBlock()).timestamp);
    } catch {
      return Math.floor(Date.now() / 1000);
    }
  }

  /** The account's own answer (HelmAccount.check) for this trade from this agent. */
  async check(tokenIn: `0x${string}`, tokenOut: `0x${string}`, amountIn: bigint, minOut: bigint, route: Route, key = this.agent?.address) {
    const deadline = BigInt((await this.chainNow()) + 600);
    const [code, usd] = (await this.public.readContract({
      address: this.account,
      abi: HelmAccountAbi,
      functionName: "check",
      args: [key ?? NATIVE, { tokenIn, tokenOut, amountIn, minOut, route, reason: `0x${"0".repeat(64)}`, deadline }],
    })) as readonly [number, bigint];
    return { code: Number(code) as Code, usd };
  }

  /** Asks the account for a swap with a reason. Refused trades come back with the reason in plain words before any
   *  gas is spent; trades over a limit come back queued for the owner. */
  async trade(args: { tokenIn: string; tokenOut: string; amount: string | bigint; reason: string; slippageBps?: number }): Promise<TradeResult> {
    if (!this.agent || !this.wallet) throw new Error("trading needs the agent key");
    const reason = cleanReason(args.reason);
    if (!reason) return { status: "refused", code: "NoReason", text: "Every Helm trade needs a reason." };
    const q = await this.quote(args);
    if (!q.best || q.minOut === null) return { status: "refused", code: "NoRoute", text: `No pool trades ${q.tokenIn.symbol} for ${q.tokenOut.symbol}.` };
    if (q.check.code !== 0 && q.check.code !== 1) return { status: "refused", code: q.check.name, text: q.check.text };
    const p = {
      tokenIn: q.tokenIn.address,
      tokenOut: q.tokenOut.address,
      amountIn: q.amountIn,
      minOut: q.minOut,
      route: q.best.route,
      reason: reasonHash(reason),
      deadline: BigInt((await this.chainNow()) + 600),
    };
    // the real thing, simulated: the sell check and the pool's own answer come back here before gas is spent
    try {
      await this.public.simulateContract({ address: this.account, abi: HelmAccountAbi, functionName: "trade", args: [p], account: this.agent.address });
    } catch (e) {
      return { status: "refused", ...explainRevert(e) };
    }
    const tx = await this.wallet.writeContract({ address: this.account, abi: HelmAccountAbi, functionName: "trade", args: [p], account: this.agent, chain: robinhoodChain });
    const receipt = await this.public.waitForTransactionReceipt({ hash: tx, timeout: this.receiptTimeoutMs });
    if (receipt.status !== "success") return { status: "refused", code: "Reverted", text: `The trade reverted on chain (${tx}).` };
    const reasonSaved = await this.saveReason(tx, reason);
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== this.account) continue;
      try {
        const ev = decodeEventLog({ abi: HelmAccountAbi, data: log.data, topics: log.topics });
        if (ev.eventName === "Traded") return { status: "done", tx, amountIn: q.amountIn, amountOut: (ev.args as any).amountOut, route: q.best.label, reasonSaved };
        if (ev.eventName === "Queued") return { status: "queued", tx, queueId: (ev.args as any).id, text: "Over a limit: the trade is waiting for the owner's approval.", reasonSaved };
      } catch {
        /* another event */
      }
    }
    return { status: "refused", code: "NoEvent", text: `The transaction went through but no trade event was found (${tx}).` };
  }

  /** Hands the reason to the engine, signed by the agent key. */
  async saveReason(tx: Hex, reason: string): Promise<boolean> {
    if (!this.engine || !this.agent) return false;
    const signature = await this.agent.signMessage({ message: reasonMessage(this.account, tx, reason) });
    try {
      await this.engine.postReason({ account: this.account, tx, reason: cleanReason(reason), signature });
      return true;
    } catch {
      return false;
    }
  }

  async history(limit = 20) {
    if (!this.engine) throw new Error("history needs the engine URL");
    return this.engine.trades(this.account, limit);
  }
}

/** A revert as a name and a sentence. */
export function explainRevert(e: unknown): { code: string; text: string } {
  const err = e as { cause?: { data?: { errorName?: string }; signature?: string }; data?: Hex; shortMessage?: string; message?: string };
  let name = err?.cause?.data?.errorName;
  if (!name && err?.data) {
    try {
      name = decodeErrorResult({ abi: HelmAccountAbi, data: err.data }).errorName;
    } catch {
      /* not ours */
    }
  }
  if (!name) {
    const m = (err?.shortMessage || err?.message || "").match(/reverted with the following reason:\s*\n?(.*)|Error: (\w+)\(/);
    name = m?.[2] ?? m?.[1]?.trim();
  }
  return { code: name || "Reverted", text: (name && ERROR_TEXT[name]) || err?.shortMessage || "The trade would revert." };
}
