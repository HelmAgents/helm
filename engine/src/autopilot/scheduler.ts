// The Autopilot scheduler. Each turn, for every account with Autopilot on: settle runs a restart left open, read the
// account's state, work out which strategies are due, and send each due trade through the SDK with the Autopilot key
// and a written reason. The account's contract still decides: a trade over a limit waits for the owner, a frozen
// account or a revoked key is refused, and every outcome is written down with the rule that made it.
//
// No double buys: a run is written as `pending` under a slot that is unique per account and kind before anything is
// sent. A slot is never started twice, an account with a pending run starts nothing else, and a pending run is settled
// from the chain's own record (the trade or queue entry carrying the run's reason hash) or, once its deadline is long
// past, closed as never confirmed.
import { dcaNext, dcaSlot, parseUnits, reasonHash, sameAsset, type AutopilotKind, type DcaParams, type DipParams, type ExitParams, type RebalanceParams, type TradeResult } from "@helmprotocol/sdk";
import { USDG_TOK, tokenOf, type Tok } from "./params.js";
import { MIN_TRADE_USD, averageCost, costOf, dipDue, exitDecision, paidPrice8, pct, rebalancePlan, usdOf, type CostTrade, type Holding } from "./rules.js";
import type { KeyRow, RunRow, Store, StrategyRow } from "./store.js";

export interface AccountState {
  /** the chain's clock: the latest block's time */
  now: number;
  frozen: boolean;
  /** known: the key was added to the account at some point; active: it may trade now */
  agent: { known: boolean; active: boolean };
  gasWei: bigint;
  /** roughly what one trade costs in gas at the current price */
  gasNeeded: bigint;
}

export interface Quote {
  out: bigint | null;
  /** the account's own answer to this trade from the Autopilot key: 0 runs, 1 waits for the owner, else refused */
  code: number;
  name: string;
  text: string;
}

export type Outcome = { status: "done"; tx: string; amountOut: string } | { status: "queued"; tx: string; queueId: number };

/** Everything the scheduler needs from outside, so tests can stand in for the chain. */
export interface Ports {
  state(account: string, key: string): Promise<AccountState>;
  /** the account's balance of each token (ETH: native and wrapped together) */
  balances(account: string, tokens: Tok[]): Promise<bigint[]>;
  /** the latest Chainlink price (8 decimals) the engine read, or null */
  price8(token: string): bigint | null;
  /** the highest hourly price since `sinceHour`, from the engine's price history, or null */
  high8(token: string, sinceHour: number): bigint | null;
  quote(k: KeyRow, tokenIn: Tok, tokenOut: Tok, amountIn: bigint): Promise<Quote>;
  trade(k: KeyRow, tokenIn: Tok, tokenOut: Tok, amountIn: bigint, reason: string): Promise<TradeResult>;
  /** the account's trades, oldest first, for the average cost */
  costTrades(account: string): CostTrade[];
  /** what the chain recorded for a reason hash from this key: a trade, a queue entry, or nothing */
  outcome(account: string, key: string, hash: string): Outcome | null;
  queueWaiting(account: string, queueId: number, now: number): boolean;
}

interface Intent {
  kind: AutopilotKind;
  slot: string;
  /** slot kinds are tried once per slot; the others watch a condition and keep one row per refusal that repeats */
  slotted: boolean;
  token: string;
  tokenIn: Tok;
  tokenOut: Tok;
  amountIn: bigint;
  reason: string;
  quote?: Quote;
  refuse?: { rule: string; text: string };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");
/** "22 Dec 14h05 UTC" */
export function stamp(t: number): string {
  const d = new Date(t * 1000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${two(d.getUTCHours())}h${two(d.getUTCMinutes())} UTC`;
}
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** How long after its time a DCA may still run (a restart, a short outage, the pause between two trades). */
export const DCA_GRACE = { daily: 6 * 3600, weekly: 24 * 3600 } as const;
/** A pending run is closed as never confirmed this long after it was written (a trade's deadline is ten minutes). */
export const GIVE_UP_SECONDS = 1800;
/** A condition strategy asks again for the same token no sooner than this after a run that went through or waits. */
export const RETRY_SECONDS = 3600;
const MAX_TRADES_PER_TURN = 3;
const ORDER: AutopilotKind[] = ["exit", "dca", "dip", "rebalance"];

export class Scheduler {
  errors = new Map<string, string>();
  lastRun = 0;

  constructor(
    readonly store: Store,
    readonly ports: Ports,
    private wallNow: () => number = () => Math.floor(Date.now() / 1000),
  ) {}

  /** One turn over every account with Autopilot on. One account failing never stops the others. */
  async tick(): Promise<{ accounts: number; started: number }> {
    let started = 0;
    const list = this.store.enabledAccounts();
    for (const k of list) {
      try {
        started += await this.account(k);
        this.errors.delete(k.account);
      } catch (e) {
        this.errors.set(k.account, String((e as Error)?.message ?? e).replace(/https?:\/\/[^\s"')]+/g, "<node>").slice(0, 200));
      }
    }
    this.lastRun = Date.now();
    return { accounts: list.length, started };
  }

  /** Runs left `pending` (a restart, or a node that dropped the answer): settled from what the chain recorded. */
  private settle(k: KeyRow, now: number): boolean {
    let open = false;
    for (const p of this.store.pending(k.account)) {
      const o = this.ports.outcome(k.account, k.address, p.reasonHash);
      if (o?.status === "done") this.store.finish(p.id, now, { status: "done", tx: o.tx, amountOut: o.amountOut });
      else if (o?.status === "queued") this.store.finish(p.id, now, { status: "queued", tx: o.tx, queueId: o.queueId, rule: "QUEUE", detail: "Over a limit: the trade is waiting for the owner's approval." });
      else if (now > p.at + GIVE_UP_SECONDS) this.store.finish(p.id, now, { status: "refused", rule: "NotConfirmed", detail: "The trade was never confirmed on chain before its deadline. Nothing moved, and it is not sent again." });
      else open = true;
    }
    return open;
  }

  async account(k: KeyRow): Promise<number> {
    const st = await this.ports.state(k.account, k.address);
    const open = this.settle(k, st.now);
    const strategies = this.store.strategies(k.account).filter((s) => s.enabled);
    if (!st.agent.known) {
      for (const s of strategies) this.store.watch(k.account, s.kind, "Waiting for the Autopilot key to be added to the account.", null);
      return 0;
    }
    if (!st.agent.active) {
      // the owner revoked the key on chain: everything stops, and it says so once
      this.store.setEnabled(k.account, false, st.now, "revoked");
      this.store.begin({ account: k.account, kind: "system", slot: "revoked:" + st.now, token: null, at: st.now, status: "refused", reason: "Autopilot stopped", reasonHash: reasonHash("Autopilot stopped"), rule: "NotAgent", detail: "The Autopilot key was revoked on chain. Autopilot is off and nothing more is traded." });
      for (const s of strategies) this.store.watch(k.account, s.kind, "Off: the Autopilot key was revoked.", null);
      return 0;
    }
    const intents: Intent[] = [];
    for (const kind of ORDER) {
      const s = strategies.find((x) => x.kind === kind);
      if (!s) continue;
      try {
        if (kind === "dca") intents.push(...(await this.dca(k, s, st)));
        if (kind === "dip") intents.push(...(await this.dip(k, s, st)));
        if (kind === "exit") intents.push(...(await this.exit(k, s, st)));
        if (kind === "rebalance") intents.push(...(await this.rebalance(k, s, st)));
      } catch (e) {
        this.errors.set(k.account + ":" + kind, String((e as Error)?.message ?? e).replace(/https?:\/\/[^\s"')]+/g, "<node>").slice(0, 200));
      }
    }
    if (open) return 0;
    let started = 0;
    for (const i of intents) {
      if (started >= MAX_TRADES_PER_TURN) break;
      const r = await this.run(k, st, i);
      if (r === "sent") started++;
      // a trade is in flight or the account asked for a pause between trades: the rest waits for the next turn
      if (r === "open" || r === "later") break;
    }
    return started;
  }

  // ---------------------------------------------------------------- one run

  private refuse(k: KeyRow, now: number, i: Intent, rule: string, text: string): void {
    if (!i.slotted) {
      const last = this.store.last(k.account, i.kind, i.token);
      if (last && last.status === "refused" && last.rule === rule && now - last.updatedAt < 86_400) return this.store.again(last.id, now);
    }
    this.store.begin({ account: k.account, kind: i.kind, slot: i.slot, token: i.token, at: now, status: "refused", reason: i.reason, reasonHash: reasonHash(i.reason), tokenIn: i.tokenIn.symbol, tokenOut: i.tokenOut.symbol, amountIn: i.amountIn.toString(), rule, detail: text });
  }

  private async run(k: KeyRow, st: AccountState, i: Intent): Promise<"sent" | "refused" | "later" | "open" | "skip"> {
    const now = st.now;
    if (this.store.hasSlot(k.account, i.kind, i.slot)) return "skip";
    if (i.refuse) return this.refuse(k, now, i, i.refuse.rule, i.refuse.text), "refused";
    if (st.frozen) return this.refuse(k, now, i, "IsFrozen", "The account is frozen. No trades until the owner unfreezes it."), "refused";
    if (st.gasWei < st.gasNeeded) return this.refuse(k, now, i, "NoGas", "The Autopilot key has no gas left. Send it a little ETH and it carries on."), "refused";
    const q = i.quote ?? (await this.ports.quote(k, i.tokenIn, i.tokenOut, i.amountIn));
    if (q.out === null || q.out <= 0n) return this.refuse(k, now, i, "NoRoute", `No pool trades ${i.tokenIn.symbol} for ${i.tokenOut.symbol} right now.`), "refused";
    // too soon after this key's last trade is the account's own pacing, not a refusal: the run waits a turn
    if (q.name === "TooSoon") return "later";
    if (q.code !== 0 && q.code !== 1) return this.refuse(k, now, i, q.name, q.text), "refused";
    const id = this.store.begin({ account: k.account, kind: i.kind, slot: i.slot, token: i.token, at: now, status: "pending", reason: i.reason, reasonHash: reasonHash(i.reason), tokenIn: i.tokenIn.symbol, tokenOut: i.tokenOut.symbol, amountIn: i.amountIn.toString() });
    if (id === null) return "skip";
    let r: TradeResult;
    try {
      r = await this.ports.trade(k, i.tokenIn, i.tokenOut, i.amountIn, i.reason);
    } catch (e) {
      // it may or may not have reached the chain: the run stays pending and is settled from the chain's record
      this.errors.set(k.account, String((e as Error)?.message ?? e).replace(/https?:\/\/[^\s"')]+/g, "<node>").slice(0, 200));
      return "open";
    }
    if (r.status === "done") this.store.finish(id, now, { status: "done", tx: r.tx, amountOut: r.amountOut.toString() });
    else if (r.status === "queued") this.store.finish(id, now, { status: "queued", tx: r.tx, queueId: Number(r.queueId), rule: "QUEUE", detail: r.text });
    else this.store.finish(id, now, { status: "refused", rule: r.code, detail: r.text });
    return r.status === "refused" ? "refused" : "sent";
  }

  /** A run of this kind and token went through or waits, a short while ago or still in the owner's queue. */
  private busy(k: KeyRow, kind: AutopilotKind, token: string, now: number): boolean {
    const last = this.lastOk(k.account, kind, token);
    if (!last) return false;
    if (last.status === "queued" && last.queueId !== null && this.ports.queueWaiting(k.account, last.queueId, now)) return true;
    return now - last.at < RETRY_SECONDS;
  }

  private lastOk(account: string, kind: AutopilotKind, token?: string): RunRow | null {
    return this.store.runs(account, 200).find((r) => r.kind === kind && (!token || r.token === token) && r.status !== "refused") ?? null;
  }

  // ---------------------------------------------------------------- the four strategies

  private async dca(k: KeyRow, s: StrategyRow, st: AccountState): Promise<Intent[]> {
    const p = s.params as DcaParams;
    const tok = tokenOf(p.token);
    const amountIn = parseUnits(p.amountUsdg, 6);
    const slot = dcaSlot(p, st.now);
    const next = dcaNext(p, st.now);
    const due = slot >= s.updatedAt && st.now - slot <= DCA_GRACE[p.interval] && !this.store.hasSlot(k.account, "dca", String(slot));
    const every = p.interval === "weekly" ? `every ${DAYS[p.weekday]}` : "every day";
    this.store.watch(k.account, "dca", `Buys ${p.amountUsdg} USDG of ${tok.symbol} ${every} at ${two(p.hour)}h UTC.`, due ? slot : next);
    if (!due) return [];
    const reason = `Autopilot DCA, ${p.interval} ${p.amountUsdg} USDG into ${tok.symbol}. Run of ${stamp(slot)}.`;
    const i: Intent = { kind: "dca", slot: String(slot), slotted: true, token: tok.symbol, tokenIn: USDG_TOK, tokenOut: tok, amountIn, reason };
    const [have] = await this.ports.balances(k.account, [USDG_TOK]);
    if (have! < amountIn) i.refuse = { rule: "InsufficientBalance", text: `The account holds ${fmt(have!, 6)} USDG, less than the ${p.amountUsdg} this buy needs. Nothing was bought.` };
    return [i];
  }

  private async dip(k: KeyRow, s: StrategyRow, st: AccountState): Promise<Intent[]> {
    const p = s.params as DipParams;
    const tok = tokenOf(p.token);
    const amountIn = parseUnits(p.amountUsdg, 6);
    const high8 = this.ports.high8(tok.address, Math.floor(this.wallNow() / 3600) - p.lookbackDays * 24);
    const usdg8 = this.ports.price8(USDG_TOK.address) ?? 100_000_000n;
    if (!high8) {
      this.store.watch(k.account, "dip", `No price history for ${tok.symbol} yet. It builds up hour by hour.`, null);
      return [];
    }
    const q = await this.ports.quote(k, USDG_TOK, tok, amountIn);
    if (q.out === null || q.out <= 0n) {
      this.store.watch(k.account, "dip", `No pool trades USDG for ${tok.symbol} right now.`, null);
      return [];
    }
    const price8 = paidPrice8(usdOf(amountIn, usdg8, 6), q.out, tok.decimals);
    const last = this.lastOk(k.account, "dip");
    const d = dipDue({ high8, price8, dropPct: p.dropPct, lastRunAt: last?.at ?? null, cooldownHours: p.cooldownHours, now: st.now });
    const under = d.dropBps > 0 ? `${pct(d.dropBps)} under` : "at";
    this.store.watch(k.account, "dip", `${tok.symbol} is ${under} its ${p.lookbackDays} day high. Buys ${p.amountUsdg} USDG at ${p.dropPct}% under.` + (d.coolingUntil ? ` Resting until ${stamp(d.coolingUntil)}.` : ""), d.coolingUntil);
    if (!d.due || this.busy(k, "dip", tok.symbol, st.now)) return [];
    const reason = `Autopilot buy the dip, ${tok.symbol} is ${pct(d.dropBps)} under its ${p.lookbackDays} day high, buying ${p.amountUsdg} USDG. Run of ${stamp(st.now)}.`;
    const i: Intent = { kind: "dip", slot: `${tok.symbol}:${st.now}`, slotted: false, token: tok.symbol, tokenIn: USDG_TOK, tokenOut: tok, amountIn, reason, quote: q };
    const [have] = await this.ports.balances(k.account, [USDG_TOK]);
    if (have! < amountIn) i.refuse = { rule: "InsufficientBalance", text: `The account holds ${fmt(have!, 6)} USDG, less than the ${p.amountUsdg} this buy needs. Nothing was bought.` };
    return [i];
  }

  private async exit(k: KeyRow, s: StrategyRow, st: AccountState): Promise<Intent[]> {
    const p = s.params as ExitParams;
    const toks = p.rules.map((r) => tokenOf(r.token));
    const bals = await this.ports.balances(k.account, toks);
    const trades = this.ports.costTrades(k.account);
    const usdg8 = this.ports.price8(USDG_TOK.address) ?? 100_000_000n;
    const out: Intent[] = [];
    const notes: string[] = [];
    for (const [n, rule] of p.rules.entries()) {
      const tok = toks[n]!;
      const bal = bals[n]!;
      const at = [rule.takeProfitPct !== null ? `+${rule.takeProfitPct}%` : null, rule.stopLossPct !== null ? `-${rule.stopLossPct}%` : null].filter(Boolean).join(" or ");
      if (bal === 0n) {
        notes.push(`No ${tok.symbol} held.`);
        continue;
      }
      const cost = costOf(averageCost(trades, tok.address, sameAsset), bal);
      if (cost === null) {
        notes.push(`${tok.symbol} has no average cost yet: it was not bought through the account.`);
        continue;
      }
      const q = await this.ports.quote(k, tok, USDG_TOK, bal);
      if (q.out === null || q.out <= 0n) {
        notes.push(`No pool trades ${tok.symbol} for USDG right now.`);
        continue;
      }
      const proceeds = usdOf(q.out, usdg8, 6);
      const d = exitDecision({ costUsd: cost, proceedsUsd: proceeds, takeProfitPct: rule.takeProfitPct, stopLossPct: rule.stopLossPct });
      notes.push(`${tok.symbol} is ${d.pnlBps >= 0 ? "+" : ""}${pct(d.pnlBps)} against its average cost. Sells at ${at}.`);
      if (!d.action || proceeds < MIN_TRADE_USD || this.busy(k, "exit", tok.symbol, st.now)) continue;
      const what = d.action === "take-profit" ? `Autopilot take profit, ${tok.symbol} is ${pct(d.pnlBps)} over its average cost` : `Autopilot stop loss, ${tok.symbol} is ${pct(-d.pnlBps)} under its average cost`;
      out.push({ kind: "exit", slot: `${tok.symbol}:${st.now}`, slotted: false, token: tok.symbol, tokenIn: tok, tokenOut: USDG_TOK, amountIn: bal, reason: `${what}, selling the position to USDG. Run of ${stamp(st.now)}.`, quote: q });
    }
    this.store.watch(k.account, "exit", notes.join(" "), null);
    return out;
  }

  private async rebalance(k: KeyRow, s: StrategyRow, st: AccountState): Promise<Intent[]> {
    const p = s.params as RebalanceParams;
    const toks = p.targets.map((t) => tokenOf(t.token));
    const bals = await this.ports.balances(k.account, [...toks, USDG_TOK]);
    const usdg8 = this.ports.price8(USDG_TOK.address) ?? 100_000_000n;
    const holdings: Holding[] = [];
    for (const [n, t] of p.targets.entries()) {
      const price8 = this.ports.price8(toks[n]!.address);
      if (!price8) {
        this.store.watch(k.account, "rebalance", `No price for ${toks[n]!.symbol} right now, so the mix cannot be weighed.`, null);
        return [];
      }
      holdings.push({ token: toks[n]!.symbol, balance: bals[n]!, decimals: toks[n]!.decimals, price8, targetPct: t.pct });
    }
    const plan = rebalancePlan(holdings, { balance: bals[toks.length]!, price8: usdg8 }, p.driftPct);
    const mix = plan.weights.map((w) => `${w.token} ${pct(w.nowBps)} of ${pct(w.targetBps)}`).join(", ");
    this.store.watch(k.account, "rebalance", plan.total === 0n ? "Nothing to weigh yet: the account holds none of the mix." : `${mix}. Trades when one is more than ${p.driftPct} points off.`, null);
    const out: Intent[] = [];
    for (const t of plan.trades) {
      if (this.busy(k, "rebalance", t.token, st.now)) continue;
      const tok = toks.find((x) => x.symbol === t.token)!;
      const reason =
        t.side === "sell"
          ? `Autopilot rebalance, ${t.token} is ${pct(t.nowBps)} of the mix against a ${pct(t.targetBps)} target, selling ${fmt(t.usd, 6, 2)} USDG worth. Run of ${stamp(st.now)}.`
          : `Autopilot rebalance, ${t.token} is ${pct(t.nowBps)} of the mix against a ${pct(t.targetBps)} target, buying ${fmt(t.amountIn, 6, 2)} USDG of it. Run of ${stamp(st.now)}.`;
      out.push({ kind: "rebalance", slot: `${t.token}:${st.now}`, slotted: false, token: t.token, tokenIn: t.side === "sell" ? tok : USDG_TOK, tokenOut: t.side === "sell" ? USDG_TOK : tok, amountIn: t.amountIn, reason });
    }
    return out;
  }
}

/** An amount as text, rounded down to `digits` places, with no trailing zeros. */
export function fmt(v: bigint, decimals: number, digits = 2): string {
  const base = 10n ** BigInt(decimals);
  const frac = ((v % base) * 10n ** BigInt(digits)) / base;
  const f = frac.toString().padStart(digits, "0").replace(/0+$/, "");
  return (v / base).toString() + (f ? "." + f : "");
}
