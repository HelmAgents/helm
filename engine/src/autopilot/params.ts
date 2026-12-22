// What a strategy may hold. Everything the owner sends is read field by field into a fresh object: nothing unknown is
// kept, and every number has a range. USDG amounts stay decimal text ("50", "12.5") and are read on the digits, never as a float.
import { KNOWN_TOKENS, NATIVE, USDG, parseUnits, type AutopilotKind, type AutopilotParams, type DcaParams, type DipParams, type ExitParams, type RebalanceParams } from "@helmprotocol/sdk";

export class ParamError extends Error {}

export interface Tok {
  symbol: string;
  address: `0x${string}`;
  decimals: number;
}

/** Autopilot trades ETH and the stock tokens, each against USDG: the tokens with a Chainlink price. */
export function tokenOf(symbol: unknown): Tok {
  const s = String(symbol ?? "").trim().toUpperCase();
  if (s === "ETH" || s === "WETH") return { symbol: "ETH", address: NATIVE, decimals: 18 };
  const k = KNOWN_TOKENS.find((t) => t.symbol === s && t.kind === "stock");
  if (!k) throw new ParamError(`"${String(symbol).slice(0, 16)}" is not a token Autopilot trades: ETH or a stock token`);
  return { symbol: k.symbol, address: k.token, decimals: k.decimals };
}

export const USDG_TOK: Tok = { symbol: "USDG", address: USDG.token, decimals: 6 };
export const MIN_USDG = 1_000_000n;
export const MAX_USDG = 1_000_000_000_000n;

function whole(v: unknown, name: string, min: number, max: number): number {
  const n = typeof v === "string" && /^\d{1,6}$/.test(v) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > max) throw new ParamError(`${name} must be a whole number from ${min} to ${max}`);
  return n;
}

/** "50" or "12.50" as the same amount written one way: "50", "12.5". */
function usdg(v: unknown, name: string): string {
  let a: bigint;
  try {
    a = parseUnits(String(v ?? ""), 6);
  } catch {
    throw new ParamError(`${name} must be an amount of USDG with at most 6 decimals`);
  }
  if (a < MIN_USDG || a > MAX_USDG) throw new ParamError(`${name} must be from 1 to 1,000,000 USDG`);
  return usdgText(a);
}

/** Micro-dollars as the text a person types: 50000000 gives "50". */
export function usdgText(micro: string | bigint): string {
  const a = BigInt(micro);
  const f = (a % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return (a / 1_000_000n).toString() + (f ? "." + f : "");
}

function dca(x: Record<string, unknown>): DcaParams {
  const interval = x.interval === "weekly" ? "weekly" : x.interval === "daily" ? "daily" : null;
  if (!interval) throw new ParamError("interval must be daily or weekly");
  return { token: tokenOf(x.token).symbol, amountUsdg: usdg(x.amountUsdg, "amount"), interval, weekday: interval === "weekly" ? whole(x.weekday, "weekday", 0, 6) : 0, hour: whole(x.hour, "hour", 0, 23) };
}

function rebalance(x: Record<string, unknown>): RebalanceParams {
  const list = Array.isArray(x.targets) ? x.targets : [];
  if (list.length < 1 || list.length > 3) throw new ParamError("the mix holds one to three tokens next to USDG");
  const targets = list.map((t) => ({ token: tokenOf((t as Record<string, unknown>)?.token).symbol, pct: whole((t as Record<string, unknown>)?.pct, "share", 1, 100) }));
  if (new Set(targets.map((t) => t.token)).size !== targets.length) throw new ParamError("a token is in the mix twice");
  if (targets.reduce((s, t) => s + t.pct, 0) > 100) throw new ParamError("the shares add up to more than 100%");
  return { targets, driftPct: whole(x.driftPct, "drift", 1, 50) };
}

function dip(x: Record<string, unknown>): DipParams {
  return { token: tokenOf(x.token).symbol, dropPct: whole(x.dropPct, "drop", 1, 90), lookbackDays: whole(x.lookbackDays, "lookback", 1, 30), amountUsdg: usdg(x.amountUsdg, "amount"), cooldownHours: whole(x.cooldownHours, "cooldown", 1, 720) };
}

function exit(x: Record<string, unknown>): ExitParams {
  const list = Array.isArray(x.rules) ? x.rules : [];
  if (list.length < 1 || list.length > 8) throw new ParamError("exit rules cover one to eight tokens");
  const rules = list.map((r) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const none = (v: unknown) => v === null || v === undefined || v === "" || v === 0 || v === "0";
    const takeProfitPct = none(o.takeProfitPct) ? null : whole(o.takeProfitPct, "take profit", 1, 1000);
    const stopLossPct = none(o.stopLossPct) ? null : whole(o.stopLossPct, "stop loss", 1, 95);
    if (takeProfitPct === null && stopLossPct === null) throw new ParamError("an exit rule needs a take profit, a stop loss or both");
    return { token: tokenOf(o.token).symbol, takeProfitPct, stopLossPct };
  });
  if (new Set(rules.map((r) => r.token)).size !== rules.length) throw new ParamError("a token has two exit rules");
  return { rules };
}

export function cleanParams(kind: AutopilotKind, raw: unknown): AutopilotParams {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ParamError("settings are missing");
  const x = raw as Record<string, unknown>;
  if (kind === "dca") return dca(x);
  if (kind === "rebalance") return rebalance(x);
  if (kind === "dip") return dip(x);
  return exit(x);
}
