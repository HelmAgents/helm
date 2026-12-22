// The engine's answers, written out by hand (engine/src/api.ts). Keep the two in step. Amounts are decimal strings.
import type { TradeRow } from "@helmprotocol/sdk";

export type { TradeRow };

export interface Deployment {
  deployed: boolean;
  factory: string | null;
  registry: string | null;
  router: string | null;
  token: string | null;
  splitter: string | null;
  burnPot: string | null;
  startBlock: string;
}

export interface RulesView {
  perTradeUsd: string;
  perDayUsd: string;
  perWeekUsd: string;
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

export interface AgentView {
  key: string;
  label: string;
  active: boolean;
  config: { perTradeUsd: string; perDayUsd: string; perWeekUsd: string; expiresAt: string; allTokens: boolean; label: string } | null;
  lastTradeAt: number;
  daySpent: string;
  dayIndex: string;
  weekSpent: string;
  weekIndex: string;
  performance: AgentScore | null;
}

export interface Balance {
  token: string;
  symbol: string;
  decimals: number;
  balance: string;
  usd: string | null;
}

export interface AccountView {
  account: string;
  owner: string;
  guardian: string | null;
  frozen: boolean;
  frozenReason: number;
  rules: RulesView;
  valueUsd: string;
  balances: Balance[];
  spent: { day: string; dayIndex: string; week: string; weekIndex: string };
  queueCount: number;
  agents: AgentView[];
  indexed: boolean;
  readAt: number;
}

export interface QueueRow {
  id: number;
  agent: string;
  agentLabel: string | null;
  tokenIn: string;
  tokenOut: string;
  symbolIn: string;
  symbolOut: string;
  decimalsIn: number;
  decimalsOut: number;
  amountIn: string;
  minOut: string;
  usd: string;
  reason: string | null;
  createdAt: number;
  expiresAt: number;
  status: "waiting" | "approved" | "declined" | "expired";
  tx: string;
  doneTx: string | null;
}

export interface Alert {
  key: string;
  level: "info" | "warn" | "error";
  message: string;
  since: number;
}

export interface PriceRow {
  token: string;
  symbol: string;
  price: string;
  decimals: number;
  updatedAt: number;
  source: string;
}

export interface Series {
  account: string;
  step?: number;
  agents: { agent: string; label: string }[];
  points: { day: number; values: Record<string, number> }[];
}

export interface HoldLine {
  symbol: string;
  points: { t: number; price: string }[];
}

export interface TokenState {
  token: string | null;
  totalSupply: string | null;
  burned: string;
  burns: number;
  ethSpent: string;
  potEth: string;
  nextBurnAt: number | null;
  burnReady: boolean;
  divided: string;
  at: number;
}

export interface Status {
  at: number;
  version: string;
  head: number;
  headAgeSeconds: number | null;
  uptimeSeconds: number;
  deployed: boolean;
  contracts: Record<string, string | null>;
  cursor: number;
  local: boolean;
  parts: { part: string; state: string; lastRunSeconds: number | null; error: string | null }[];
  counts: { accounts: number; agents: number; trades: number; trades24h: number; volume24hUsd: string; waiting: number; approved: number; frozen: number; reasons: number; pushDevices: number };
  prices: { count: number; ageSeconds: number | null };
  keeper: { mode: string; why: string; address: string | null; balanceWei: string | null; recent: { at: number; job: string; outcome: string; detail: string; tx: string | null }[] };
  token: TokenState | null;
  alerts: Alert[];
  track: { hour: number; part: string; ok: number; slow: number; err: number }[];
  listeners: number;
  push: { devices: number; sent24h: number };
}

export interface PracticeResult {
  tokenIn: { address: string; symbol: string; decimals: number };
  tokenOut: { address: string; symbol: string; decimals: number };
  amountIn: string;
  out: string | null;
  route: string | null;
  routes: { label: string; out: string | null }[];
  priceIn: string | null;
  priceOut: string | null;
  usd: string;
  code: number;
  lines: { rule: string; pass: boolean; detail: string }[];
  at: number;
}

/** The engine's rules (amounts as strings) as the SDK's Rules (amounts as bigint). */
export function toRules(r: RulesView): import("@helmprotocol/sdk").Rules {
  return { ...r, perTradeUsd: BigInt(r.perTradeUsd), perDayUsd: BigInt(r.perDayUsd), perWeekUsd: BigInt(r.perWeekUsd) };
}

/** Autopilot (engine/src/autopilot): what anyone may read of an account's Autopilot. Never a key, only its address. */
export interface AutopilotStrategy {
  kind: "dca" | "rebalance" | "dip" | "exit";
  enabled: boolean;
  params: Record<string, unknown>;
  watch: string | null;
  nextRunAt: number | null;
  updatedAt: number;
}

export interface AutopilotView {
  account: string;
  available: boolean;
  trading: boolean;
  enabled: boolean;
  note: string | null;
  key: string | null;
  keyState: "none" | "not-added" | "active" | "revoked";
  gasWei: string | null;
  strategies: AutopilotStrategy[];
  at: number;
}

export interface AutopilotRun {
  id: number;
  kind: "dca" | "rebalance" | "dip" | "exit" | "system";
  token: string | null;
  at: number;
  status: "pending" | "done" | "queued" | "refused";
  queueStatus: string | null;
  reason: string;
  rule: string | null;
  detail: string | null;
  tokenIn: string | null;
  tokenOut: string | null;
  amountIn: string | null;
  amountOut: string | null;
  tx: string | null;
  queueId: number | null;
  seen: number;
}
