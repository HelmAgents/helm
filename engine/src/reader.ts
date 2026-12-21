// Phase 36: the chain reader. Follows the factory for new accounts and every account for its events (agents, trades,
// the queue, freezes, rules), in paced eth_getLogs ranges that split in half whenever the node refuses (over 10,000
// results or its time budget), newest state written to SQLite. Nothing here sends anything.
import { decodeEventLog, encodeEventTopics, type PublicClient } from "viem";
import { HelmAccountAbi, HelmFactoryAbi, bytes32ToLabel } from "@helmprotocol/sdk";
import type { Config } from "./config.js";
import { getMeta, json, setMeta, type DB } from "./db.js";
import { getLogsSplit, rawGetLogs, type RawLog } from "./chain/client.js";
import type { BlockTimes } from "./chain/time.js";

export interface ReaderEvent {
  name: string;
  account: string;
  args: Record<string, unknown>;
  tx: string;
  block: number;
  time: number;
}

const CREATED = encodeEventTopics({ abi: HelmFactoryAbi, eventName: "AccountCreated" })[0]!;
/** Addresses per eth_getLogs: the node takes a list; a few hundred keeps the request small. */
const ADDRESS_BATCH = 300;

export class ChainReader {
  cursor: bigint;
  listeners: ((e: ReaderEvent) => void)[] = [];

  constructor(
    private db: DB,
    private client: PublicClient,
    private cfg: Config,
    private times: BlockTimes,
  ) {
    const c = getMeta(db, "cursor");
    this.cursor = c ? BigInt(c) : cfg.startBlock > 0n ? cfg.startBlock - 1n : 0n;
  }

  get enabled() {
    return !!this.cfg.contracts.factory;
  }

  accounts(): string[] {
    return (this.db.prepare("SELECT address FROM accounts").all() as { address: string }[]).map((r) => r.address);
  }

  /** Reads everything from the cursor to `head`, one span at a time; returns how many events it applied. */
  async tick(head: bigint): Promise<number> {
    if (!this.enabled) return 0;
    if (this.cursor === 0n) this.cursor = head > 1000n ? head - 1000n : 0n;
    let applied = 0;
    while (this.cursor < head) {
      const from = this.cursor + 1n;
      const to = from + this.cfg.logSpan - 1n < head ? from + this.cfg.logSpan - 1n : head;
      applied += await this.range(from, to);
      this.cursor = to;
      setMeta(this.db, "cursor", to.toString());
    }
    return applied;
  }

  async range(from: bigint, to: bigint): Promise<number> {
    await this.times.anchor(from, to);
    const at = this.times.mapper(from, to);
    const factory = this.cfg.contracts.factory!;
    const created = await getLogsSplit((a, b) => rawGetLogs(this.client, { address: factory, fromBlock: a, toBlock: b, topics: [CREATED] }), from, to);
    for (const l of created) this.created(l, at(l.blockNumber));
    const list = this.accounts();
    let n = created.length;
    for (let i = 0; i < list.length; i += ADDRESS_BATCH) {
      const batch = list.slice(i, i + ADDRESS_BATCH) as `0x${string}`[];
      const logs = await getLogsSplit((a, b) => rawGetLogs(this.client, { address: batch, fromBlock: a, toBlock: b }), from, to);
      logs.sort((x, y) => (x.blockNumber === y.blockNumber ? x.logIndex - y.logIndex : Number(x.blockNumber - y.blockNumber)));
      this.db.transaction(() => {
        for (const l of logs) if (this.apply(l, at(l.blockNumber))) n++;
      })();
    }
    return n;
  }

  private created(l: RawLog, time: number) {
    const ev = decodeEventLog({ abi: HelmFactoryAbi, data: l.data, topics: l.topics as never }) as { args: { account: string; owner: string; preset: number } };
    this.db
      .prepare("INSERT OR IGNORE INTO accounts (address, owner, preset, created_block, created_at, tx) VALUES (?, ?, ?, ?, ?, ?)")
      .run(ev.args.account.toLowerCase(), ev.args.owner.toLowerCase(), Number(ev.args.preset), Number(l.blockNumber), time, l.transactionHash.toLowerCase());
    this.emit({ name: "AccountCreated", account: ev.args.account.toLowerCase(), args: ev.args as never, tx: l.transactionHash, block: Number(l.blockNumber), time });
  }

  /** Applies one account event. Returns false for a log that is not one of the account's events. */
  apply(l: RawLog, time: number): boolean {
    let ev: { eventName: string; args: Record<string, unknown> };
    try {
      ev = decodeEventLog({ abi: HelmAccountAbi, data: l.data, topics: l.topics as never }) as never;
    } catch {
      return false;
    }
    const account = l.address.toLowerCase();
    const tx = l.transactionHash.toLowerCase();
    const block = Number(l.blockNumber);
    const a = ev.args ?? {};
    const lc = (x: unknown) => String(x).toLowerCase();
    const ins = this.db.prepare("INSERT OR IGNORE INTO events (account, block, log_index, time, name, args, tx) VALUES (?, ?, ?, ?, ?, ?, ?)").run(account, block, l.logIndex, time, ev.eventName, json(a), tx);
    if (ins.changes === 0) return false;
    switch (ev.eventName) {
      case "Traded": {
        const eth = this.db.prepare("SELECT price FROM price_hours WHERE token = ? AND hour <= ? ORDER BY hour DESC LIMIT 1").get("0x0bd7d308f8e1639fab988df18a8011f41eacad73", Math.floor(time / 3600)) as { price: string } | undefined;
        const ethNow = this.db.prepare("SELECT price FROM prices WHERE token = ?").get("0x0bd7d308f8e1639fab988df18a8011f41eacad73") as { price: string } | undefined;
        const approved = this.db.prepare("SELECT id FROM queue WHERE account = ? AND done_tx = ?").get(account, tx) as { id: number } | undefined;
        this.db
          .prepare("INSERT OR IGNORE INTO trades (account, block, log_index, time, tx, agent, token_in, token_out, amount_in, amount_out, usd, venue, pool, reason_hash, approved_id, eth_price) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(account, block, l.logIndex, time, tx, lc(a.agent), lc(a.tokenIn), lc(a.tokenOut), String(a.amountIn), String(a.amountOut), String(a.usdValue), Number(a.venue), lc(a.pool), lc(a.reason), approved?.id ?? null, eth?.price ?? ethNow?.price ?? null);
        break;
      }
      case "Queued":
        this.db
          .prepare("INSERT OR IGNORE INTO queue (account, id, agent, token_in, token_out, amount_in, min_out, usd, reason_hash, created_at, expires_at, status, tx) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?)")
          .run(account, Number(a.id), lc(a.agent), lc(a.tokenIn), lc(a.tokenOut), String(a.amountIn), String(a.minOut), String(a.usdValue), lc(a.reason), time, Number(a.expiresAt), tx);
        break;
      case "QueueApproved":
        this.db.prepare("UPDATE queue SET status = 'approved', done_tx = ? WHERE account = ? AND id = ?").run(tx, account, Number(a.id));
        this.db.prepare("UPDATE trades SET approved_id = ? WHERE account = ? AND tx = ?").run(Number(a.id), account, tx);
        break;
      case "QueueDeclined":
        this.db.prepare("UPDATE queue SET status = 'declined', done_tx = ? WHERE account = ? AND id = ?").run(tx, account, Number(a.id));
        break;
      case "Frozen":
        this.db.prepare("INSERT OR IGNORE INTO freezes (account, block, log_index, time, by, reason, tx) VALUES (?, ?, ?, ?, ?, ?, ?)").run(account, block, l.logIndex, time, lc(a.by), Number(a.reason), tx);
        this.db.prepare("UPDATE accounts SET frozen = 1, frozen_reason = ? WHERE address = ?").run(Number(a.reason), account);
        break;
      case "Unfrozen":
        this.db.prepare("UPDATE freezes SET unfrozen_at = ? WHERE account = ? AND unfrozen_at IS NULL").run(time, account);
        this.db.prepare("UPDATE accounts SET frozen = 0, frozen_reason = 0 WHERE address = ?").run(account);
        break;
      case "AgentAdded":
      case "AgentChanged": {
        const cfg = a.config as { label: string };
        const label = bytes32ToLabel(cfg.label);
        this.db
          .prepare(
            `INSERT INTO agents (account, key, label, config, active, added_block, added_at) VALUES (?, ?, ?, ?, 1, ?, ?)
             ON CONFLICT(account, key) DO UPDATE SET label = excluded.label, config = excluded.config, active = 1, removed_at = NULL`,
          )
          .run(account, lc(a.agent), label, json(cfg), block, time);
        break;
      }
      case "AgentRemoved":
        this.db.prepare("UPDATE agents SET active = 0, removed_at = ? WHERE account = ? AND key = ?").run(time, account, lc(a.agent));
        break;
      case "RulesChanged":
        this.db.prepare("UPDATE accounts SET rules = ? WHERE address = ?").run(json(a.rules), account);
        break;
      case "GuardianChanged":
        this.db.prepare("UPDATE accounts SET guardian = ? WHERE address = ?").run(lc(a.guardian), account);
        break;
    }
    this.emit({ name: ev.eventName, account, args: a, tx, block, time });
    return true;
  }

  private emit(e: ReaderEvent) {
    for (const f of this.listeners) {
      try {
        f(e);
      } catch {
        /* a listener never stops the reader */
      }
    }
  }
}
