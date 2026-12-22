// Everything the engine runs, put together once: the chain reader, prices, reasons, web push, performance, alerts, the
// burn keeper and the status record. main.ts starts it on the configured node; the fork rehearsal starts the same thing
// on a local fork. Phase 43: status() is what the status page shows.
import type { PublicClient } from "viem";
import type { Config } from "./config.js";
import type { DB } from "./db.js";
import { BlockTimes } from "./chain/time.js";
import { describeRpcError, onlyLocal, rpcUrls } from "./chain/client.js";
import { ChainReader } from "./reader.js";
import { PriceReader } from "./prices.js";
import { Push, type Sender } from "./push.js";
import { Performance } from "./performance.js";
import { Alerts, computeAlerts } from "./alerts.js";
import { Keeper } from "./keeper.js";
import { makeSigner, sendingMode } from "./signer.js";
import { Feed } from "./feed.js";
import { backfillHolds } from "./history.js";
import { Autopilot } from "./autopilot/index.js";
import type { Ports } from "./autopilot/scheduler.js";

const PARTS = ["chain", "prices", "keeper"] as const;
type Part = (typeof PARTS)[number];

export class App {
  readonly times: BlockTimes;
  readonly reader: ChainReader;
  readonly prices: PriceReader;
  readonly push: Push;
  readonly performance: Performance;
  readonly alerts: Alerts;
  readonly keeper: Keeper;
  readonly feed = new Feed();
  readonly autopilot: Autopilot;
  readonly mode: { mode: string; why: string };
  readonly signerAddress: string | null;
  head = 0n;
  headAt = 0;
  startedAt = Date.now();
  errors = new Map<string, { at: number; message: string }>();
  ran = new Map<string, number>();
  keeperBalance: bigint | null = null;
  current: ReturnType<Alerts["update"]> extends Promise<infer T> ? T : never = [];
  private stopped = false;
  private lastPrices = 0;
  private lastKeeper = 0;
  private lastHistory = 0;
  private lastAutopilot = 0;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    readonly db: DB,
    readonly client: PublicClient,
    readonly cfg: Config,
    opts: { urls?: string[]; pushSender?: Sender; autopilotPorts?: Ports } = {},
  ) {
    const urls = opts.urls ?? rpcUrls();
    this.times = new BlockTimes(db, client);
    this.reader = new ChainReader(db, client, cfg, this.times);
    this.prices = new PriceReader(db, client);
    this.push = new Push(db, this.prices, cfg.siteUrl, cfg.vapidSubject, process.env, opts.pushSender);
    this.performance = new Performance(db, this.prices);
    this.alerts = new Alerts(cfg.alertWebhook);
    const signer = makeSigner(cfg, client, urls);
    this.mode = sendingMode(cfg, urls);
    this.signerAddress = signer?.address ?? null;
    this.keeper = new Keeper(db, client, signer, (signer?.address ?? "0x000000000000000000000000000000000000dEaD") as `0x${string}`, cfg.contracts);
    this.local = onlyLocal(urls);
    this.autopilot = new Autopilot(db, client, this.prices, cfg, urls, { ports: opts.autopilotPorts });
    this.reader.listeners.push((e) => {
      this.feed.publish(e.name, e);
      // a queued trade read live (not from an old backfill) goes to the owner's phone
      if (e.name === "Queued" && Math.floor(Date.now() / 1000) - e.time < 900) {
        void this.push.notify(e.account, Number(e.args.id)).catch((err) => this.fail("push", err));
      }
    });
  }

  readonly local: boolean;

  private fail(name: string, e: unknown) {
    const message = describeRpcError(e);
    this.errors.set(name, { at: Date.now(), message });
    console.error(`[${name}] ${message}`);
  }

  private async guard(name: Part, fn: () => Promise<void>): Promise<void> {
    const began = Date.now();
    let outcome: "ok" | "slow" | "err" = "ok";
    try {
      await fn();
      this.errors.delete(name);
      this.ran.set(name, Date.now());
      if (Date.now() - began > 30_000) outcome = "slow";
    } catch (e) {
      outcome = "err";
      this.fail(name, e);
    }
    const hour = Math.floor(Date.now() / 3_600_000);
    this.db
      .prepare(`INSERT INTO track_parts (hour, part, ok, slow, err) VALUES (?, ?, ?, ?, ?) ON CONFLICT(hour, part) DO UPDATE SET ok = ok + excluded.ok, slow = slow + excluded.slow, err = err + excluded.err`)
      .run(hour, name, outcome === "ok" ? 1 : 0, outcome === "slow" ? 1 : 0, outcome === "err" ? 1 : 0);
  }

  /** One turn: the head and every account's new events; prices and the keeper every minute; alerts. */
  async tick(): Promise<void> {
    await this.guard("chain", async () => {
      this.head = await this.client.getBlockNumber();
      this.headAt = Date.now();
      const n = await this.reader.tick(this.head);
      this.feed.publish("block", { block: Number(this.head), events: n });
    });
    if (Date.now() - this.lastPrices > 60_000) {
      await this.guard("prices", async () => {
        await this.prices.tick();
        this.lastPrices = Date.now();
      });
    }
    if (Date.now() - this.lastHistory > 6 * 3_600_000) {
      this.lastHistory = Date.now();
      // the 30 day yardstick from Chainlink's own rounds, refreshed a few times a day, off the main path
      void backfillHolds(this.db, this.client).catch((e) => this.fail("history", e));
    }
    if (this.keeper.enabled && Date.now() - this.lastKeeper > 60_000) {
      await this.guard("keeper", async () => {
        const r = await this.keeper.tick();
        if (r.some((x) => x.outcome === "sent")) this.feed.publish("keeper", r);
        if (this.signerAddress) this.keeperBalance = await this.client.getBalance({ address: this.signerAddress as `0x${string}` });
        this.lastKeeper = Date.now();
      });
    }
    // Autopilot looks at its strategies only right after a clean read of the chain: it settles its runs from what the
    // reader stored, so it never acts on a stale picture
    if (this.autopilot.trading && !this.errors.has("chain") && Date.now() - this.lastAutopilot > this.cfg.autopilotMs) {
      this.lastAutopilot = Date.now();
      try {
        const r = await this.autopilot.tick();
        this.errors.delete("autopilot");
        if (r.started) this.feed.publish("autopilot", r);
      } catch (e) {
        this.fail("autopilot", e);
      }
    }
    const now = Math.floor(Date.now() / 1000);
    const runs = this.db.prepare("SELECT job, outcome, detail FROM keeper_runs ORDER BY id DESC LIMIT 50").all() as { job: string; outcome: string; detail: string }[];
    const failing = new Map<string, { job: string; count: number; detail: string; done: boolean }>();
    for (const r of runs) {
      const s = failing.get(r.job) ?? { job: r.job, count: 0, detail: r.detail, done: false };
      if (!s.done) {
        if (r.outcome === "failed") s.count++;
        else s.done = true;
      }
      failing.set(r.job, s);
    }
    this.current = await this.alerts.update(
      computeAlerts({
        now,
        headAgeSeconds: this.headAt ? Math.round((Date.now() - this.headAt) / 1000) : null,
        keeperMode: this.mode.mode,
        keeperBalanceWei: this.keeperBalance,
        failing: [...failing.values()],
        stageErrors: [...this.errors].map(([stage, e]) => ({ stage, message: e.message, seconds: Math.round((Date.now() - e.at) / 1000) })),
        pricesAgeSeconds: this.prices.last ? now - this.prices.last : null,
      }),
      now,
    );
  }

  run(): void {
    const loop = async () => {
      if (this.stopped) return;
      await this.tick().catch((e) => this.fail("loop", e));
      if (!this.stopped) this.timer = setTimeout(loop, this.cfg.pollMs);
    };
    void loop();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  /** The chain's own clock: the latest block's time (block times can run ahead of this machine's on a fork). */
  chainNow(): number {
    const real = Math.floor(Date.now() / 1000);
    const t = this.head ? this.times.timeOf(this.head) : null;
    return t && t > real - 3600 ? t : real;
  }

  counts() {
    const one = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n;
    const now = Math.floor(Date.now() / 1000);
    return {
      accounts: one("SELECT COUNT(*) AS n FROM accounts"),
      agents: one("SELECT COUNT(*) AS n FROM agents WHERE active = 1"),
      trades: one("SELECT COUNT(*) AS n FROM trades"),
      trades24h: (this.db.prepare("SELECT COUNT(*) AS n FROM trades WHERE time > ?").get(now - 86_400) as { n: number }).n,
      volume24hUsd: ((this.db.prepare("SELECT usd FROM trades WHERE time > ?").all(now - 86_400) as { usd: string }[]).reduce((x, r) => x + BigInt(r.usd), 0n)).toString(),
      waiting: (this.db.prepare("SELECT COUNT(*) AS n FROM queue WHERE status = 'waiting' AND expires_at > ?").get(now) as { n: number }).n,
      approved: one("SELECT COUNT(*) AS n FROM queue WHERE status = 'approved'"),
      frozen: one("SELECT COUNT(*) AS n FROM accounts WHERE frozen = 1"),
      reasons: one("SELECT COUNT(*) AS n FROM reasons WHERE verified = 1"),
      pushDevices: this.push.count(),
    };
  }

  /** Phase 43: everything the status page shows. */
  status() {
    const now = Math.floor(Date.now() / 1000);
    const age = (name: string) => {
      const t = this.ran.get(name);
      return t ? Math.round((Date.now() - t) / 1000) : null;
    };
    const parts = PARTS.map((p) => {
      const err = this.errors.get(p);
      const last = age(p);
      const off = (p === "keeper" && !this.keeper.enabled) || (p === "chain" && !this.reader.enabled && last !== null);
      const state = err ? "failing" : last === null ? (p === "keeper" && !this.keeper.enabled ? "off" : "starting") : last > 300 ? "slow" : "ok";
      return { part: p, state: off && p === "keeper" ? "off" : state, lastRunSeconds: last, error: err?.message ?? null };
    });
    const since = Math.floor(Date.now() / 3_600_000) - 23;
    const track = this.db.prepare("SELECT hour, part, ok, slow, err FROM track_parts WHERE hour >= ? ORDER BY hour").all(since);
    return {
      at: now,
      version: this.cfg.version,
      head: Number(this.head),
      headAgeSeconds: this.headAt ? Math.round((Date.now() - this.headAt) / 1000) : null,
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      deployed: !!this.cfg.contracts.factory,
      contracts: this.cfg.contracts,
      cursor: Number(this.reader.cursor),
      local: this.local,
      parts,
      counts: this.counts(),
      prices: { count: this.prices.all().length, ageSeconds: this.prices.last ? now - this.prices.last : null },
      keeper: { mode: this.mode.mode, why: this.mode.why, address: this.signerAddress, balanceWei: this.keeperBalance?.toString() ?? null, recent: this.keeper.recent(20) },
      token: this.keeper.lastToken,
      autopilot: this.autopilot.info(),
      alerts: this.current,
      track,
      listeners: this.feed.listeners,
      push: { devices: this.push.count(), sent24h: (this.db.prepare("SELECT COALESCE(SUM(sent), 0) AS n FROM push_log WHERE at > ?").get(now - 86_400) as { n: number }).n },
    };
  }
}
