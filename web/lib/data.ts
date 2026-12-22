// Server-side reads from the engine. Never throws: a missing or slow engine gives an empty answer, and the page shows
// an empty state that says why. Twelve seconds: the engine answers from memory, but a chain read can be slow.
import { cache } from "react";
import { connection } from "next/server";
import type { AccountView, AgentScore, AutopilotRun, AutopilotView, Alert, Deployment, HoldLine, PriceRow, QueueRow, Series, Status, TokenState, TradeRow } from "./types";

export const ENGINE_URL = (process.env.ENGINE_URL || "http://127.0.0.1:8890").replace(/\/$/, "");
const TIMEOUT_MS = 12_000;

export async function engineTry<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T | null }> {
  try {
    const r = await fetch(ENGINE_URL + path, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS), ...init });
    if (!r.ok) return { status: r.status, body: null };
    return { status: 200, body: (await r.json()) as T };
  } catch {
    return { status: 0, body: null };
  }
}

async function get<T>(path: string, fallback: T): Promise<T> {
  await connection();
  return (await engineTry<T>(path)).body ?? fallback;
}

export const getDeployment = cache(() => get<Deployment>("/api/deployment", { deployed: false, factory: null, registry: null, router: null, token: null, splitter: null, burnPot: null, startBlock: "0" }));
export const getStatus = cache(() => engineTry<Status>("/api/status"));
export const getFeed = cache((limit = 50) => get<{ trades: TradeRow[] }>("/api/feed?limit=" + limit, { trades: [] }));
export const getPrices = cache(() => get<{ at: number; prices: PriceRow[] }>("/api/prices", { at: 0, prices: [] }));
export const getStats = cache(() => get<{ accounts: number; agents: number; trades: number; volumeUsd: string }>("/api/stats", { accounts: 0, agents: 0, trades: 0, volumeUsd: "0" }));
export const getHolds = cache((days = 30) => get<{ holds: HoldLine[] }>("/api/holds?days=" + days, { holds: [] }));
export const getCompare = cache(() => get<{ makers: { maker: string; agents: number; trades: number; volumeUsd: string; resultUsd: string; vsEthUsd: string; resultBps: number; vsEthBps: number }[]; agents: AgentScore[] }>("/api/compare", { makers: [], agents: [] }));
export const getToken = cache(() => get<{ deployed: boolean; splitter: string | null; burnPot: string | null; token: TokenState | null; keeper: { at: number; job: string; outcome: string; detail: string; tx: string | null }[] }>("/api/token", { deployed: false, splitter: null, burnPot: null, token: null, keeper: [] }));
export const getAccount = cache((a: string) => engineTry<AccountView>("/api/accounts/" + a));
export const getAccountTrades = cache((a: string, limit = 50) => get<{ trades: TradeRow[] }>("/api/accounts/" + a + "/trades?limit=" + limit, { trades: [] }));
export const getQueue = cache((a: string) => get<{ queue: QueueRow[]; now?: number }>("/api/accounts/" + a + "/queue", { queue: [] }));
export const getAlerts = cache((a: string) => get<{ alerts: Alert[] }>("/api/accounts/" + a + "/alerts", { alerts: [] }));
export const getSeries = cache((a: string) => get<Series>("/api/accounts/" + a + "/series?days=30", { account: a, agents: [], points: [] }));
export const getEvents = cache((a: string) => get<{ events: { block: number; time: number; name: string; args: string; tx: string }[] }>("/api/accounts/" + a + "/events?limit=60", { events: [] }));
export const getAutopilot = cache((a: string) => get<AutopilotView>("/api/accounts/" + a + "/autopilot", { account: a, available: false, trading: false, enabled: false, note: null, key: null, keyState: "none", gasWei: null, strategies: [], at: 0 }));
export const getAutopilotRuns = cache((a: string) => get<{ runs: AutopilotRun[]; now?: number }>("/api/accounts/" + a + "/autopilot/runs?limit=40", { runs: [] }));

export const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
export function accountParam(sp: Record<string, string | string[] | undefined>): string | null {
  const a = sp.account;
  const v = Array.isArray(a) ? a[0] : a;
  return v && ADDRESS.test(v) ? v.toLowerCase() : null;
}
