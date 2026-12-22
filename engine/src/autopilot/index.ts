// Helm Autopilot: built-in strategies (DCA, rebalance, buy the dip, exit rules) that trade inside a Helm account with
// no AI of their own. No new contract: per account the engine makes one key, keeps it sealed (crypto.ts) and shows only
// its address; the owner adds that address as an agent named "Autopilot" with its own budgets. From then on it is an
// agent like any other: it can only ask the account for a swap inside the rules, and the owner revokes it in one
// transaction. Changes are taken only with the owner's signature (auth.ts); reads are public.
//
// It trades only when HELM_AUTOPILOT_SECRET is set AND either every node is on this machine (a fork) or the host says
// so (HELM_AUTOPILOT_SEND=1, set on the one server that runs it). Without the secret it is off and takes no changes.
import type { PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { AUTOPILOT_KINDS, HelmAccountAbi, KNOWN_TOKENS, WETH, type AutopilotKind } from "@helmprotocol/sdk";
import type { Config } from "../config.js";
import type { DB } from "../db.js";
import type { PriceReader } from "../prices.js";
import { onlyLocal } from "../chain/client.js";
import { backfillFeed } from "../history.js";
import { AuthError, authorise, readWrite } from "./auth.js";
import { ChainPorts } from "./chain.js";
import { Vault } from "./crypto.js";
import { ParamError, cleanParams, tokenOf } from "./params.js";
import { Scheduler, type Ports } from "./scheduler.js";
import { Store } from "./store.js";

export type AutopilotMode = "off" | "hold" | "fork" | "live";

export class AutopilotError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function autopilotMode(cfg: Pick<Config, "autopilotSecret" | "autopilotSend">, urls: string[]): { mode: AutopilotMode; why: string } {
  if (!cfg.autopilotSecret) return { mode: "off", why: "HELM_AUTOPILOT_SECRET is not set: Autopilot is off on this engine." };
  if (urls.length > 0 && onlyLocal(urls)) return { mode: "fork", why: "Trades on the local fork only." };
  if (cfg.autopilotSend) return { mode: "live", why: "Trades with each account's Autopilot key." };
  return { mode: "hold", why: "The secret is set but HELM_AUTOPILOT_SEND is not: strategies are kept, nothing is traded." };
}

export class Autopilot {
  readonly store: Store;
  readonly mode: { mode: AutopilotMode; why: string };
  readonly scheduler: Scheduler | null = null;
  private vault: Vault | null = null;
  private ports: ChainPorts | null = null;

  constructor(
    private db: DB,
    private client: PublicClient,
    prices: PriceReader,
    private cfg: Config,
    urls: string[],
    opts: { ports?: Ports; receiptTimeoutMs?: number } = {},
  ) {
    this.store = new Store(db);
    let mode = autopilotMode(cfg, urls);
    if (mode.mode !== "off") {
      try {
        this.vault = new Vault(cfg.autopilotSecret);
      } catch (e) {
        mode = { mode: "off", why: (e as Error).message + ": Autopilot is off on this engine." };
        console.error("[autopilot] " + mode.why);
      }
    }
    this.mode = mode;
    if (this.vault && (mode.mode === "fork" || mode.mode === "live")) {
      this.ports = new ChainPorts(db, client, prices, this.vault, urls[0]!, opts.receiptTimeoutMs ?? (mode.mode === "fork" ? 900_000 : 180_000));
      this.scheduler = new Scheduler(this.store, opts.ports ?? this.ports);
    }
  }

  get available(): boolean {
    return !!this.vault;
  }

  get trading(): boolean {
    return !!this.scheduler;
  }

  async tick() {
    return this.scheduler ? this.scheduler.tick() : { accounts: 0, started: 0 };
  }

  info() {
    return { available: this.available, trading: this.trading, mode: this.mode.mode, why: this.mode.why, ...this.store.counts(), lastRunSeconds: this.scheduler?.lastRun ? Math.round((Date.now() - this.scheduler.lastRun) / 1000) : null, errors: this.scheduler?.errors.size ?? 0 };
  }

  /** The owner of a Helm account, read from the chain now. Null for anything the factory did not make. */
  private async ownerOf(account: string): Promise<string | null> {
    if (this.cfg.contracts.factory && !this.db.prepare("SELECT 1 FROM accounts WHERE address = ?").get(account)) return null;
    try {
      return String(await this.client.readContract({ address: account as `0x${string}`, abi: HelmAccountAbi, functionName: "owner" })).toLowerCase();
    } catch {
      return null;
    }
  }

  private async chainNow(): Promise<number> {
    return Number((await this.client.getBlock()).timestamp);
  }

  /** A signed change from the account's owner: enable, disable, set a strategy, pause, resume or delete one. */
  async write(account: string, body: unknown, now = Math.floor(Date.now() / 1000)) {
    if (!this.vault) throw new AutopilotError(503, "Autopilot is not set up on this engine");
    try {
      const w = readWrite(body);
      const p = (w.payload ?? {}) as { kind?: string; params?: unknown };
      const kind = p.kind as AutopilotKind;
      const needsKind = w.action !== "enable" && w.action !== "disable";
      if (needsKind && !(AUTOPILOT_KINDS as readonly string[]).includes(String(p.kind))) throw new ParamError("kind must be dca, rebalance, dip or exit");
      const params = w.action === "set" ? cleanParams(kind, p.params) : null;
      await authorise(this.store, (a) => this.ownerOf(a), account, w, now);
      const at = await this.chainNow();
      if (w.action === "enable") {
        if (!this.store.key(account)) {
          const pk = generatePrivateKey();
          this.store.putKey(account, privateKeyToAccount(pk).address, this.vault.seal(account, pk), at);
        }
        this.store.setEnabled(account, true, at);
      } else if (!this.store.key(account)) {
        throw new AutopilotError(409, "turn Autopilot on first");
      } else if (w.action === "disable") {
        this.store.setEnabled(account, false, at, "owner");
      } else if (w.action === "set") {
        this.store.setStrategy(account, kind, params!, at);
        if (kind === "dip") this.history((params as { token: string }).token);
      } else if (w.action === "pause" || w.action === "resume") {
        if (!this.store.pauseStrategy(account, kind, w.action === "resume", at)) throw new AutopilotError(404, "no such strategy");
      } else if (!this.store.deleteStrategy(account, kind)) throw new AutopilotError(404, "no such strategy");
      return this.view(account);
    } catch (e) {
      if (e instanceof AuthError) throw new AutopilotError(e.status, e.message);
      if (e instanceof ParamError) throw new AutopilotError(400, e.message);
      throw e;
    }
  }

  /** Buy the dip measures against a token's high of the last days: read that history from Chainlink once, off the path. */
  private history(symbol: string): void {
    const t = tokenOf(symbol);
    const k = t.symbol === "ETH" ? WETH : KNOWN_TOKENS.find((x) => x.symbol === t.symbol);
    if (k) void backfillFeed(this.db, this.client, k.token, k.feed, Math.floor(Date.now() / 1000) - 31 * 86_400).catch(() => 0);
  }

  /** What anyone may read: whether it is on, the key's address (never the key), each strategy and what it waits for. */
  async view(account: string) {
    const k = this.store.key(account);
    const agent = k ? (this.db.prepare("SELECT active FROM agents WHERE account = ? AND key = ?").get(account, k.address) as { active: number } | undefined) : undefined;
    let gasWei: string | null = null;
    if (k) gasWei = await this.client.getBalance({ address: k.address as `0x${string}` }).then((b) => b.toString(), () => null);
    return {
      account,
      available: this.available,
      trading: this.trading,
      enabled: !!k?.enabled,
      note: k?.note ?? null,
      key: k?.address ?? null,
      keyState: !k ? "none" : !agent ? "not-added" : agent.active ? "active" : "revoked",
      gasWei,
      strategies: this.store.strategies(account).map((s) => ({ kind: s.kind, enabled: s.enabled, params: s.params, watch: s.watch, nextRunAt: s.nextRunAt, updatedAt: s.updatedAt })),
      at: Math.floor(Date.now() / 1000),
    };
  }

  /** `now` is the chain's clock: a queued trade's expiry is a block time. */
  runs(account: string, limit = 50, now = Math.floor(Date.now() / 1000)) {
    const queue = this.db.prepare("SELECT status, expires_at FROM queue WHERE account = ? AND id = ?");
    return this.store.runs(account, limit).map((r) => {
      let queueStatus: string | null = null;
      if (r.status === "queued" && r.queueId !== null) {
        const q = queue.get(account, r.queueId) as { status: string; expires_at: number } | undefined;
        queueStatus = !q ? "waiting" : q.status === "waiting" && q.expires_at <= now ? "expired" : q.status;
      }
      return { id: r.id, kind: r.kind, token: r.token, at: r.at, status: r.status, queueStatus, reason: r.reason, rule: r.rule, detail: r.detail, tokenIn: r.tokenIn, tokenOut: r.tokenOut, amountIn: r.amountIn, amountOut: r.amountOut, tx: r.tx, queueId: r.queueId, seen: r.seen };
    });
  }
}
