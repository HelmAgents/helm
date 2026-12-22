// The scheduler's way to the chain and to the engine's own records. Trades go through the SDK's HelmClient with the
// account's Autopilot key, opened from its sealed form only here; reads come from the engine's node and database.
import type { PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ERC20_ABI, HelmAccountAbi, HelmClient, NATIVE, WETH, reasonMessage, type TradeResult } from "@helmprotocol/sdk";
import type { DB } from "../db.js";
import type { PriceReader } from "../prices.js";
import { acceptReason } from "../reasons.js";
import type { Vault } from "./crypto.js";
import type { Tok } from "./params.js";
import type { CostTrade } from "./rules.js";
import type { AccountState, Outcome, Ports, Quote } from "./scheduler.js";
import type { KeyRow } from "./store.js";

/** Gas one trade may use at most (a buy with its sell check is the heaviest). */
const TRADE_GAS = 900_000n;

export class ChainPorts implements Ports {
  private clients = new Map<string, HelmClient>();

  constructor(
    private db: DB,
    private client: PublicClient,
    private prices: PriceReader,
    private vault: Vault,
    private rpcUrl: string,
    private receiptTimeoutMs = 180_000,
  ) {}

  private helm(k: KeyRow): HelmClient {
    let c = this.clients.get(k.account);
    if (!c || c.agent?.address.toLowerCase() !== k.address) {
      c = new HelmClient({ account: k.account as `0x${string}`, agentKey: this.vault.open(k.account, k.sealed), rpcUrl: this.rpcUrl, publicClient: this.client, receiptTimeoutMs: this.receiptTimeoutMs });
      if (c.agent!.address.toLowerCase() !== k.address) throw new Error("the sealed Autopilot key does not match its address");
      this.clients.set(k.account, c);
    }
    return c;
  }

  forget(account: string): void {
    this.clients.delete(account);
  }

  async state(account: string, key: string): Promise<AccountState> {
    const a = account as `0x${string}`;
    const [frozen, agent] = (await this.client.multicall({
      contracts: [
        { address: a, abi: HelmAccountAbi, functionName: "frozen" },
        { address: a, abi: HelmAccountAbi, functionName: "agent", args: [key as `0x${string}`] },
      ],
      allowFailure: false,
    })) as [boolean, { active: boolean; cfg: { label: `0x${string}` } }];
    const [block, gasWei, gasPrice] = await Promise.all([this.client.getBlock(), this.client.getBalance({ address: key as `0x${string}` }), this.client.getGasPrice()]);
    return { now: Number(block.timestamp), frozen, agent: { known: !/^0x0*$/.test(agent.cfg.label), active: agent.active }, gasWei, gasNeeded: gasPrice * TRADE_GAS };
  }

  async balances(account: string, tokens: Tok[]): Promise<bigint[]> {
    const a = account as `0x${string}`;
    const r = await this.client.multicall({
      contracts: tokens.map((t) => (t.address === NATIVE ? { address: a, abi: HelmAccountAbi, functionName: "ethBalance" } : { address: t.address, abi: ERC20_ABI, functionName: "balanceOf", args: [a] })) as never,
      allowFailure: false,
    });
    return r as unknown as bigint[];
  }

  price8(token: string): bigint | null {
    return this.prices.price(token);
  }

  high8(token: string, sinceHour: number): bigint | null {
    const t = token.toLowerCase() === NATIVE ? WETH.token : token.toLowerCase();
    const rows = this.db.prepare("SELECT price FROM price_hours WHERE token = ? AND hour >= ?").all(t, sinceHour) as { price: string }[];
    let high: bigint | null = null;
    for (const r of rows) {
      const p = BigInt(r.price);
      if (high === null || p > high) high = p;
    }
    return high;
  }

  async quote(k: KeyRow, tokenIn: Tok, tokenOut: Tok, amountIn: bigint): Promise<Quote> {
    const q = await this.helm(k).quote({ tokenIn: tokenIn.address, tokenOut: tokenOut.address, amount: amountIn });
    return { out: q.best?.out ?? null, code: q.check.code, name: q.check.name, text: q.check.text };
  }

  async trade(k: KeyRow, tokenIn: Tok, tokenOut: Tok, amountIn: bigint, reason: string): Promise<TradeResult> {
    const c = this.helm(k);
    const r = await c.trade({ tokenIn: tokenIn.address, tokenOut: tokenOut.address, amount: amountIn, reason });
    if (r.status !== "refused") {
      // the reason goes into the engine's own log the way any agent's does: signed by the key that made the trade
      try {
        const signature = await c.agent!.signMessage({ message: reasonMessage(k.account, r.tx, reason) });
        await acceptReason(this.db, this.client, { account: k.account, tx: r.tx, reason, signature });
      } catch {
        /* the trade stands; its reason is still in the run */
      }
    }
    return r;
  }

  costTrades(account: string): CostTrade[] {
    const rows = this.db.prepare("SELECT token_in, token_out, amount_in, amount_out, usd FROM trades WHERE account = ? ORDER BY block, log_index").all(account) as { token_in: string; token_out: string; amount_in: string; amount_out: string; usd: string }[];
    return rows.map((r) => ({ tokenIn: r.token_in, tokenOut: r.token_out, amountIn: BigInt(r.amount_in), amountOut: BigInt(r.amount_out), usd: BigInt(r.usd) }));
  }

  outcome(account: string, key: string, hash: string): Outcome | null {
    const h = hash.toLowerCase();
    const q = this.db.prepare("SELECT id, tx FROM queue WHERE account = ? AND agent = ? AND reason_hash = ? ORDER BY id DESC LIMIT 1").get(account, key, h) as { id: number; tx: string } | undefined;
    if (q) return { status: "queued", tx: q.tx, queueId: q.id };
    const t = this.db.prepare("SELECT tx, amount_out FROM trades WHERE account = ? AND agent = ? AND reason_hash = ? AND approved_id IS NULL ORDER BY block DESC LIMIT 1").get(account, key, h) as { tx: string; amount_out: string } | undefined;
    return t ? { status: "done", tx: t.tx, amountOut: t.amount_out } : null;
  }

  queueWaiting(account: string, queueId: number, now: number): boolean {
    const q = this.db.prepare("SELECT status, expires_at FROM queue WHERE account = ? AND id = ?").get(account, queueId) as { status: string; expires_at: number } | undefined;
    // not read yet counts as waiting: the engine reads the chain a moment after the trade
    return !q || (q.status === "waiting" && q.expires_at > now);
  }
}

export const addressOfKey = (key: `0x${string}`) => privateKeyToAccount(key).address.toLowerCase();
