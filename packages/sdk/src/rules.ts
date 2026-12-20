// The rules, as the account contract enforces them (docs/specs/rules.md, contracts/src/libraries/HelmRules.sol). The
// arithmetic here and in the contract are held to the same answers by a shared vector file
// (contracts/test/vectors/rules.json). Dollar amounts have 6 decimals, like USDG.

export interface Rules {
  perTradeUsd: bigint;
  perDayUsd: bigint;
  perWeekUsd: bigint;
  maxSlippageBps: number;
  startMinute: number;
  endMinute: number;
  weekdays: number;
  minGapSeconds: number;
  lossFreezeBps: number;
  lossWindowSeconds: number;
  fastTrades: number;
  fastWindowSeconds: number;
  approvalTtlSeconds: number;
  maxSellLossBps: number;
  allowStocks: boolean;
  allowPons: boolean;
}

export interface AgentConfig {
  perTradeUsd: bigint;
  perDayUsd: bigint;
  perWeekUsd: bigint;
  expiresAt: bigint;
  allTokens: boolean;
  label: `0x${string}`;
}

export type PresetName = "careful" | "normal" | "degen";
export const PRESET_IDS: Record<PresetName, number> = { careful: 0, normal: 1, degen: 2 };
const USD = 1_000_000n;

/** The same numbers as HelmPresets.sol; a test checks them against the factory's preset(). */
export const PRESETS: Record<PresetName, Rules> = {
  careful: {
    perTradeUsd: 100n * USD, perDayUsd: 300n * USD, perWeekUsd: 1_000n * USD, maxSlippageBps: 50,
    startMinute: 13 * 60, endMinute: 21 * 60, weekdays: 0x1f, minGapSeconds: 300,
    lossFreezeBps: 500, lossWindowSeconds: 86_400, fastTrades: 4, fastWindowSeconds: 600,
    approvalTtlSeconds: 6 * 3600, maxSellLossBps: 1000, allowStocks: true, allowPons: false,
  },
  normal: {
    perTradeUsd: 250n * USD, perDayUsd: 1_000n * USD, perWeekUsd: 4_000n * USD, maxSlippageBps: 100,
    startMinute: 8 * 60, endMinute: 22 * 60, weekdays: 0x7f, minGapSeconds: 60,
    lossFreezeBps: 800, lossWindowSeconds: 86_400, fastTrades: 6, fastWindowSeconds: 600,
    approvalTtlSeconds: 3600, maxSellLossBps: 1500, allowStocks: true, allowPons: false,
  },
  degen: {
    perTradeUsd: 2_500n * USD, perDayUsd: 10_000n * USD, perWeekUsd: 40_000n * USD, maxSlippageBps: 300,
    startMinute: 0, endMinute: 0, weekdays: 0x7f, minGapSeconds: 0,
    lossFreezeBps: 2500, lossWindowSeconds: 86_400, fastTrades: 30, fastWindowSeconds: 600,
    approvalTtlSeconds: 3600, maxSellLossBps: 3000, allowStocks: true, allowPons: true,
  },
};

/** Monday is 0. */
export const weekday = (ts: number | bigint) => Number((BigInt(ts) / 86_400n + 3n) % 7n);
export const dayIndex = (ts: number | bigint) => BigInt(ts) / 86_400n;
export const weekIndex = (ts: number | bigint) => (BigInt(ts) / 86_400n + 3n) / 7n;

export function inHours(r: Pick<Rules, "startMinute" | "endMinute" | "weekdays">, ts: number | bigint): boolean {
  const t = BigInt(ts);
  const minute = Number((t % 86_400n) / 60n);
  const day = weekday(t);
  const on = (d: number) => ((r.weekdays >> d) & 1) === 1;
  if (r.startMinute === r.endMinute) return on(day);
  if (r.startMinute < r.endMinute) return minute >= r.startMinute && minute < r.endMinute && on(day);
  if (minute >= r.startMinute) return on(day);
  if (minute < r.endMinute) return on((day + 6) % 7);
  return false;
}

/** What `amountIn` is worth in the output token at two USD prices with 8 decimals. */
export function fairOut(amountIn: bigint, priceIn: bigint, decIn: number, priceOut: bigint, decOut: number): bigint {
  if (priceOut === 0n) return 0n;
  return (amountIn * priceIn * 10n ** BigInt(decOut)) / (priceOut * 10n ** BigInt(decIn));
}

export const slippageOk = (minOut: bigint, fair: bigint, bps: number) => minOut * 10_000n >= fair * BigInt(10_000 - bps);

/** The least output inside the slippage cap of the fair price, rounded up. */
export function minOutFor(fair: bigint, bps: number): bigint {
  const n = fair * BigInt(10_000 - bps);
  return (n + 9_999n) / 10_000n;
}

/** USD value with 6 decimals of `amount` at a price with 8 decimals. */
export const usdValue = (amount: bigint, price8: bigint, decimals: number) => (amount * price8) / 10n ** BigInt(decimals + 2);

/** Result codes of HelmAccount.check(), and what each means in a sentence. */
export const CODES = {
  0: { name: "OK", text: "Every rule passes. The trade runs." },
  1: { name: "QUEUE", text: "Over a limit: the trade waits for the owner to approve it." },
  2: { name: "IsFrozen", text: "The account is frozen. No trades until the owner unfreezes it." },
  3: { name: "NotAgent", text: "This key is not an active agent of the account." },
  4: { name: "AgentExpired", text: "This agent key has expired." },
  5: { name: "Expired", text: "The trade's deadline passed before it reached the chain." },
  6: { name: "TokenNotAllowed", text: "A token in this trade is not on the account's list, or not on this agent's." },
  7: { name: "FakeToken", text: "A token in this trade copies a real stock token's symbol from another address." },
  8: { name: "OutsideHours", text: "Outside the account's active hours." },
  9: { name: "TooSoon", text: "Too soon after this agent's last trade." },
  10: { name: "Unpriced", text: "Neither side of the trade has a dollar price." },
  11: { name: "SlippageTooWide", text: "The minimum output is below the slippage cap of the fair price." },
  12: { name: "OverLimit", text: "Over a limit, and the account has no approval queue." },
  13: { name: "BadTrade", text: "The trade is not a trade: the same asset on both sides, a zero amount, or a token the sell check cannot reach." },
} as const;

export type Code = keyof typeof CODES;

/** Contract error names a refused trade reverts with, in plain words. */
export const ERROR_TEXT: Record<string, string> = {
  ...Object.fromEntries(Object.values(CODES).map((c) => [c.name, c.text])),
  TooLittleOut: "The pool paid less than the minimum output. Nothing moved.",
  SellCheckFailed: "The sell check failed: the token could not be sold back, or only at a heavy loss. The buy was refused.",
  QueueFull: "Thirty-two trades are already waiting for the owner.",
  TooManyTokens: "The account already holds sixteen different tokens.",
  NotAPool: "That pool is not a real pool of its factory.",
  HookNotAllowed: "That v4 pool has a hook Helm does not trade through.",
  BadCalldata: "The aggregator's calldata does not pay this account.",
  NotOwner: "Only the owner can do that.",
};

export interface CheckState {
  now: number;
  frozen: boolean;
  agent: { active: boolean; cfg: AgentConfig; lastTradeAt: number; daySpent: bigint; dayIndex: bigint; weekSpent: bigint; weekIndex: bigint } | null;
  account: { daySpent: bigint; dayIndex: bigint; weekSpent: bigint; weekIndex: bigint };
  rules: Rules;
}

export interface CheckTrade {
  amountIn: bigint;
  minOut: bigint;
  deadline: number;
  tokensAllowed: boolean;
  fake: boolean;
  priceIn: { price: bigint; decimals: number } | null;
  priceOut: { price: bigint; decimals: number } | null;
}

export interface CheckLine {
  rule: string;
  pass: boolean;
  detail: string;
}

const used = (idx: bigint, spent: bigint, now: bigint) => (idx === now ? spent : 0n);

/** Every rule against one trade, without stopping at the first that fails: what practice mode shows. The `code` is the
 *  one the contract would return (the first failure in the contract's order). */
export function explain(s: CheckState, t: CheckTrade): { code: Code; usd: bigint; lines: CheckLine[] } {
  const lines: CheckLine[] = [];
  const r = s.rules;
  let code: Code | null = null;
  const fail = (c: Code) => {
    if (code === null) code = c;
  };
  lines.push({ rule: "Not frozen", pass: !s.frozen, detail: s.frozen ? "The account is frozen" : "Trading is on" });
  if (s.frozen) fail(2);
  const a = s.agent;
  const agentOk = !!a && a.active;
  const expired = !!a && a.cfg.expiresAt !== 0n && BigInt(s.now) >= a.cfg.expiresAt;
  lines.push({ rule: "Agent key", pass: agentOk && !expired, detail: !agentOk ? "Not an active agent" : expired ? "Expired" : "Active" });
  if (!agentOk) fail(3);
  else if (expired) fail(4);
  if (s.now > t.deadline) fail(5);
  lines.push({ rule: "Tokens on the list", pass: t.tokensAllowed, detail: t.tokensAllowed ? "Both tokens allowed" : "A token is not on the list" });
  if (!t.tokensAllowed) fail(6);
  lines.push({ rule: "Real tokens only", pass: !t.fake, detail: t.fake ? "Copies a stock token's symbol" : "No look-alike" });
  if (t.fake) fail(7);
  const hours = inHours(r, s.now);
  lines.push({ rule: "Active hours", pass: hours, detail: hours ? "Inside the window" : "Outside the window" });
  if (!hours) fail(8);
  const gapOk = !a || a.lastTradeAt === 0 || s.now >= a.lastTradeAt + r.minGapSeconds;
  lines.push({ rule: "Time between trades", pass: gapOk, detail: gapOk ? "Enough time since the last trade" : `Wait ${a!.lastTradeAt + r.minGapSeconds - s.now} s` });
  if (!gapOk) fail(9);
  let usd = 0n;
  if (t.priceIn) usd = usdValue(t.amountIn, t.priceIn.price, t.priceIn.decimals);
  else if (t.priceOut) usd = usdValue(t.minOut, t.priceOut.price, t.priceOut.decimals);
  const priced = !!(t.priceIn || t.priceOut);
  if (!priced) fail(10);
  let slipOk = true;
  if (t.priceIn && t.priceOut) slipOk = slippageOk(t.minOut, fairOut(t.amountIn, t.priceIn.price, t.priceIn.decimals, t.priceOut.price, t.priceOut.decimals), r.maxSlippageBps);
  else slipOk = t.minOut > 0n;
  lines.push({ rule: "Slippage cap", pass: priced && slipOk, detail: !priced ? "No dollar price on either side" : slipOk ? `Within ${(r.maxSlippageBps / 100).toFixed(1)}% of the fair price` : "Minimum output too low" });
  if (priced && !slipOk) fail(11);
  const d = dayIndex(s.now);
  const w = weekIndex(s.now);
  const perTrade = usd <= r.perTradeUsd && (!a || usd <= a.cfg.perTradeUsd);
  const perDay = usd + used(s.account.dayIndex, s.account.daySpent, d) <= r.perDayUsd && (!a || usd + used(a.dayIndex, a.daySpent, d) <= a.cfg.perDayUsd);
  const perWeek = usd + used(s.account.weekIndex, s.account.weekSpent, w) <= r.perWeekUsd && (!a || usd + used(a.weekIndex, a.weekSpent, w) <= a.cfg.perWeekUsd);
  lines.push({ rule: "Per trade limit", pass: perTrade, detail: perTrade ? "Within the limit" : "Over: asks the owner" });
  lines.push({ rule: "Day budget", pass: perDay, detail: perDay ? "Within today's budget" : "Over: asks the owner" });
  lines.push({ rule: "Week budget", pass: perWeek, detail: perWeek ? "Within this week's budget" : "Over: asks the owner" });
  if (!(perTrade && perDay && perWeek)) fail(r.approvalTtlSeconds > 0 ? 1 : 12);
  return { code: (code ?? 0) as Code, usd, lines };
}

/** Bytes32 label from text (at most 31 bytes kept), and back. */
export function labelToBytes32(label: string): `0x${string}` {
  const b = new TextEncoder().encode(label.trim()).slice(0, 31);
  return ("0x" + [...b].map((x) => x.toString(16).padStart(2, "0")).join("").padEnd(64, "0")) as `0x${string}`;
}
export function bytes32ToLabel(b: string): string {
  const hex = b.replace(/^0x/, "").replace(/(00)+$/, "");
  const bytes = new Uint8Array(hex.match(/.{2}/g)?.map((h) => parseInt(h, 16)) ?? []);
  return new TextDecoder().decode(bytes);
}
