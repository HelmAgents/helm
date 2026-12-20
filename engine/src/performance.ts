// Phase 40: how each agent is doing. For every trade the engine knows what went in (its dollar value at the time, from
// the trade itself) and what came out. Three numbers per agent, all in dollars with 6 decimals:
//   result:  what every output is worth now, less what went in when it went in (each trade against not trading)
//   vsEth:   the same, but against putting those dollars into ETH at that moment instead
//   volume:  the dollars traded
// Agents are compared inside an account, and across all accounts by maker (Claude, ChatGPT, Cursor, Codex, Grok or an
// own bot, read from the agent's label).
import type { DB } from "./db.js";
import type { PriceReader } from "./prices.js";

export const MAKERS = ["Claude", "ChatGPT", "Cursor", "Codex", "Grok"] as const;
export function makerOf(label: string | null): string {
  const l = (label || "").toLowerCase();
  for (const m of MAKERS) if (l.includes(m.toLowerCase())) return m;
  if (l.includes("gpt") || l.includes("openai")) return "ChatGPT";
  return "Own bot";
}

interface TradeLite {
  account: string;
  agent: string;
  label: string | null;
  token_out: string;
  amount_out: string;
  usd: string;
  eth_price: string | null;
  time: number;
}

export interface AgentScore {
  account: string;
  agent: string;
  label: string;
  maker: string;
  trades: number;
  volumeUsd: string;
  resultUsd: string;
  vsEthUsd: string;
  resultBps: number;
  vsEthBps: number;
  lastTradeAt: number;
}

export class Performance {
  constructor(
    private db: DB,
    private prices: PriceReader,
  ) {}

  private rows(where = "", args: unknown[] = []): TradeLite[] {
    return this.db
      .prepare(`SELECT t.account, t.agent, a.label, t.token_out, t.amount_out, t.usd, t.eth_price, t.time FROM trades t LEFT JOIN agents a ON a.account = t.account AND a.key = t.agent ${where} ORDER BY t.block`)
      .all(...args) as TradeLite[];
  }

  private score(list: TradeLite[], hour?: number): { volume: bigint; result: bigint; vsEth: bigint; counted: number } {
    const ethNow = this.prices.price("0x0000000000000000000000000000000000000000", hour);
    let volume = 0n;
    let result = 0n;
    let vsEth = 0n;
    let counted = 0;
    for (const t of list) {
      const usd = BigInt(t.usd);
      const now = this.prices.usd(t.token_out, BigInt(t.amount_out), hour);
      volume += usd;
      if (now === null) continue;
      counted++;
      result += now - usd;
      if (ethNow !== null && t.eth_price) vsEth += now - (usd * ethNow) / BigInt(t.eth_price);
      else vsEth += now - usd;
    }
    return { volume, result, vsEth, counted };
  }

  private bps(x: bigint, of: bigint) {
    return of === 0n ? 0 : Number((x * 10_000n) / of);
  }

  /** Every agent of one account, or every agent of every account. */
  agents(account?: string): AgentScore[] {
    const all = account ? this.rows("WHERE t.account = ?", [account]) : this.rows();
    const by = new Map<string, TradeLite[]>();
    for (const t of all) {
      const k = `${t.account}:${t.agent}`;
      by.set(k, [...(by.get(k) ?? []), t]);
    }
    const out: AgentScore[] = [];
    for (const list of by.values()) {
      const s = this.score(list);
      const f = list[0]!;
      out.push({
        account: f.account,
        agent: f.agent,
        label: f.label || "Agent",
        maker: makerOf(f.label),
        trades: list.length,
        volumeUsd: s.volume.toString(),
        resultUsd: s.result.toString(),
        vsEthUsd: s.vsEth.toString(),
        resultBps: this.bps(s.result, s.volume),
        vsEthBps: this.bps(s.vsEth, s.volume),
        lastTradeAt: list[list.length - 1]!.time,
      });
    }
    return out.sort((a, b) => b.resultBps - a.resultBps);
  }

  /** Agents grouped by maker across every account. */
  makers() {
    const scores = this.agents();
    const by = new Map<string, AgentScore[]>();
    for (const s of scores) by.set(s.maker, [...(by.get(s.maker) ?? []), s]);
    return [...by.entries()]
      .map(([maker, list]) => {
        const volume = list.reduce((x, s) => x + BigInt(s.volumeUsd), 0n);
        const result = list.reduce((x, s) => x + BigInt(s.resultUsd), 0n);
        const vsEth = list.reduce((x, s) => x + BigInt(s.vsEthUsd), 0n);
        return { maker, agents: list.length, trades: list.reduce((x, s) => x + s.trades, 0), volumeUsd: volume.toString(), resultUsd: result.toString(), vsEthUsd: vsEth.toString(), resultBps: this.bps(result, volume), vsEthBps: this.bps(vsEth, volume) };
      })
      .sort((a, b) => b.resultBps - a.resultBps);
  }

  /** Day by day result (in basis points of the volume so far) for each agent of an account, and for holding ETH. */
  series(account: string, days = 30, now = Math.floor(Date.now() / 1000)) {
    const all = this.rows("WHERE t.account = ?", [account]);
    const agents = [...new Set(all.map((t) => t.agent))];
    // a young account is drawn hour by hour over its own life, an older one day by day over the window
    const first = all.length ? Math.min(...all.map((t) => t.time)) : now - days * 86_400;
    const young = now - first < 2 * 86_400;
    const step = young ? 3600 : 86_400;
    const start = young ? Math.min(first - 3 * 3600, now - 12 * 3600) : now - days * 86_400;
    const points: { day: number; values: Record<string, number> }[] = [];
    const eth0 = this.prices.price("0x0000000000000000000000000000000000000000", Math.floor(start / 3600));
    for (let d = start; d <= now + step - 1; d += step) {
      const at = Math.min(d, now);
      const hour = Math.floor(at / 3600);
      const values: Record<string, number> = {};
      for (const a of agents) {
        const s = this.score(all.filter((t) => t.agent === a && t.time <= at), hour);
        if (s.volume > 0n) values[a] = this.bps(s.result, s.volume);
      }
      const eth = this.prices.price("0x0000000000000000000000000000000000000000", hour);
      if (eth0 && eth) values.eth = Number(((eth - eth0) * 10_000n) / eth0);
      points.push({ day: at, values });
    }
    return { account, step, agents: agents.map((a) => ({ agent: a, label: all.find((t) => t.agent === a)?.label || "Agent" })), points };
  }
}
