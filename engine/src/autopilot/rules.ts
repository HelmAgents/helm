// The arithmetic of each strategy, with nothing but numbers in and out. Dollars have 6 decimals (like USDG), prices 8
// (like Chainlink), and every division rounds down, so a plan never asks for more than the account holds.

/** Dollars (6 decimals) of `amount` of a token at `price8`. */
export const usdOf = (amount: bigint, price8: bigint, decimals: number) => (amount * price8) / 10n ** BigInt(decimals + 2);
/** The amount of a token that `usd6` dollars buy at `price8`, rounded down. */
export const amountFor = (usd6: bigint, price8: bigint, decimals: number) => (price8 > 0n ? (usd6 * 10n ** BigInt(decimals + 2)) / price8 : 0n);

// ---------------------------------------------------------------- rebalance

export interface Holding {
  token: string;
  balance: bigint;
  decimals: number;
  price8: bigint;
  targetPct: number;
}

export interface RebalanceTrade {
  side: "sell" | "buy";
  token: string;
  /** what goes in: the token's own units for a sale, USDG's (6 decimals) for a buy */
  amountIn: bigint;
  usd: bigint;
  /** share of the mix now and wanted, in basis points */
  nowBps: number;
  targetBps: number;
}

/** Trades below this many dollars are not worth their gas. */
export const MIN_TRADE_USD = 1_000_000n;

/** What to trade so every token sits at its share again. Only tokens further than `driftPct` points from their share
 *  trade; sales come first so their USDG can pay for the buys; a buy never spends more USDG than there is. */
export function rebalancePlan(holdings: Holding[], usdg: { balance: bigint; price8: bigint }, driftPct: number): { total: bigint; weights: { token: string; nowBps: number; targetBps: number }[]; trades: RebalanceTrade[] } {
  const usdgUsd = usdOf(usdg.balance, usdg.price8, 6);
  const values = holdings.map((h) => usdOf(h.balance, h.price8, h.decimals));
  const total = values.reduce((s, v) => s + v, usdgUsd);
  const weights = holdings.map((h, i) => ({ token: h.token, nowBps: total > 0n ? Number((values[i]! * 10_000n) / total) : 0, targetBps: h.targetPct * 100 }));
  const sells: RebalanceTrade[] = [];
  const buys: RebalanceTrade[] = [];
  if (total === 0n) return { total, weights, trades: [] };
  holdings.forEach((h, i) => {
    const w = weights[i]!;
    if (Math.abs(w.nowBps - w.targetBps) <= driftPct * 100) return;
    const want = (total * BigInt(w.targetBps)) / 10_000n;
    const have = values[i]!;
    if (have > want) {
      const usd = have - want;
      let amountIn = amountFor(usd, h.price8, h.decimals);
      if (amountIn > h.balance) amountIn = h.balance;
      if (usd >= MIN_TRADE_USD && amountIn > 0n) sells.push({ side: "sell", token: h.token, amountIn, usd, nowBps: w.nowBps, targetBps: w.targetBps });
    } else {
      const usd = want - have;
      if (usd >= MIN_TRADE_USD) buys.push({ side: "buy", token: h.token, amountIn: amountFor(usd, usdg.price8, 6), usd, nowBps: w.nowBps, targetBps: w.targetBps });
    }
  });
  // buys share the USDG on hand; what the sales bring in is spent on a later turn, once it is really there
  let left = usdg.balance;
  const paid: RebalanceTrade[] = [];
  for (const b of buys) {
    const amountIn = b.amountIn > left ? left : b.amountIn;
    left -= amountIn;
    const usd = usdOf(amountIn, usdg.price8, 6);
    if (usd >= MIN_TRADE_USD) paid.push({ ...b, amountIn, usd });
  }
  return { total, weights, trades: [...sells, ...paid] };
}

// ---------------------------------------------------------------- buy the dip

/** How far `price8` sits under `high8`, in basis points (0 when it is at or above the high). */
export function dropBps(high8: bigint, price8: bigint): number {
  if (high8 <= 0n || price8 >= high8) return 0;
  return Number(((high8 - price8) * 10_000n) / high8);
}

/** The price paid per token (8 decimals) when `usdIn6` dollars buy `out` units. */
export function paidPrice8(usdIn6: bigint, out: bigint, decimals: number): bigint {
  return out > 0n ? (usdIn6 * 10n ** BigInt(decimals + 2)) / out : 0n;
}

export function dipDue(a: { high8: bigint | null; price8: bigint; dropPct: number; lastRunAt: number | null; cooldownHours: number; now: number }): { due: boolean; dropBps: number; coolingUntil: number | null } {
  const d = a.high8 ? dropBps(a.high8, a.price8) : 0;
  const until = a.lastRunAt !== null ? a.lastRunAt + a.cooldownHours * 3600 : null;
  const cooling = until !== null && a.now < until;
  return { due: !!a.high8 && d >= a.dropPct * 100 && !cooling, dropBps: d, coolingUntil: cooling ? until : null };
}

// ---------------------------------------------------------------- exit rules

export interface CostTrade {
  tokenIn: string;
  tokenOut: string;
  amountIn: bigint;
  amountOut: bigint;
  usd: bigint;
}

/** The average cost of what the account bought of `token` through its trades, oldest first: a buy adds its dollars and
 *  its units, a sale takes the same share off both. Units that were deposited, not bought, have no cost here. */
export function averageCost(trades: CostTrade[], token: string, same: (a: string, b: string) => boolean = (a, b) => a === b): { units: bigint; costUsd: bigint } {
  let units = 0n;
  let costUsd = 0n;
  for (const t of trades) {
    if (same(t.tokenOut, token)) {
      units += t.amountOut;
      costUsd += t.usd;
    } else if (same(t.tokenIn, token) && units > 0n) {
      const sold = t.amountIn > units ? units : t.amountIn;
      costUsd -= (costUsd * sold) / units;
      units -= sold;
    }
  }
  return { units, costUsd };
}

/** The cost of `balance` units at the average, in dollars (6 decimals), or null when nothing was bought. */
export function costOf(avg: { units: bigint; costUsd: bigint }, balance: bigint): bigint | null {
  if (avg.units === 0n || avg.costUsd === 0n) return null;
  return (avg.costUsd * balance) / avg.units;
}

export function exitDecision(a: { costUsd: bigint; proceedsUsd: bigint; takeProfitPct: number | null; stopLossPct: number | null }): { action: "take-profit" | "stop-loss" | null; pnlBps: number } {
  if (a.costUsd <= 0n) return { action: null, pnlBps: 0 };
  const pnlBps = Number(((a.proceedsUsd - a.costUsd) * 10_000n) / a.costUsd);
  if (a.takeProfitPct !== null && pnlBps >= a.takeProfitPct * 100) return { action: "take-profit", pnlBps };
  if (a.stopLossPct !== null && pnlBps <= -a.stopLossPct * 100) return { action: "stop-loss", pnlBps };
  return { action: null, pnlBps };
}

/** 250 as "2.5%", -1234 as "-12.3%". */
export function pct(bps: number): string {
  const s = (Math.abs(bps) / 100).toFixed(1).replace(/\.0$/, "");
  return (bps < 0 ? "-" : "") + s + "%";
}
