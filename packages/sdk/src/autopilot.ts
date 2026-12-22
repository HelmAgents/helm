// Helm Autopilot: built-in strategies that trade inside a Helm account with an agent key the engine keeps. What a
// strategy looks like, and the message an account's owner signs to change one. The engine takes a change only with
// that signature, checked against the account's owner on chain.
import { keccak256, toBytes } from "viem";
import { CHAIN_ID } from "./chain.js";

export const AUTOPILOT_LABEL = "Autopilot";
export const AUTOPILOT_KINDS = ["dca", "rebalance", "dip", "exit"] as const;
export type AutopilotKind = (typeof AUTOPILOT_KINDS)[number];
export const AUTOPILOT_ACTIONS = ["enable", "disable", "set", "pause", "resume", "delete"] as const;
export type AutopilotAction = (typeof AUTOPILOT_ACTIONS)[number];
/** A signed change is good for at most this long. */
export const AUTOPILOT_MAX_TTL = 600;

/** Buy `amountUsdg` of `token` every day, or every week on `weekday` (Monday is 0), at `hour` UTC. */
export interface DcaParams {
  token: string;
  amountUsdg: string;
  interval: "daily" | "weekly";
  weekday: number;
  hour: number;
}

/** Keep up to three tokens at their share of the mix (USDG is the rest) and trade when one drifts past `driftPct`. */
export interface RebalanceParams {
  targets: { token: string; pct: number }[];
  driftPct: number;
}

/** Buy `amountUsdg` of `token` when it trades `dropPct` under its high of the last `lookbackDays`, then wait. */
export interface DipParams {
  token: string;
  dropPct: number;
  lookbackDays: number;
  amountUsdg: string;
  cooldownHours: number;
}

/** Sell a held token to USDG at a gain of `takeProfitPct` or a loss of `stopLossPct` against its average cost. */
export interface ExitParams {
  rules: { token: string; takeProfitPct: number | null; stopLossPct: number | null }[];
}

export type AutopilotParams = DcaParams | RebalanceParams | DipParams | ExitParams;

/** JSON with its keys in order, so two sides hash the same text. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return "[" + v.map(canonicalJson).join(",") + "]";
  const o = v as Record<string, unknown>;
  return "{" + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canonicalJson(o[k])).join(",") + "}";
}

export function autopilotPayloadHash(payload: unknown): `0x${string}` {
  return keccak256(toBytes(canonicalJson(payload ?? {})));
}

export interface AutopilotWrite {
  account: string;
  action: AutopilotAction;
  payload: unknown;
  /** any text that was not used before, 8 to 64 letters and digits */
  nonce: string;
  /** unix seconds, at most AUTOPILOT_MAX_TTL from now */
  expires: number;
}

/** The text the owner signs (EIP-191, personal_sign). It names the chain, the account, the action and the exact
 *  settings by their hash, and it stops counting after `expires`. */
export function autopilotMessage(w: AutopilotWrite): string {
  return [
    "Helm Autopilot",
    "chain " + CHAIN_ID,
    "account " + w.account.toLowerCase(),
    "action " + w.action,
    "payload " + autopilotPayloadHash(w.payload),
    "nonce " + w.nonce,
    "expires " + w.expires,
  ].join("\n");
}

export function autopilotNonce(): string {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** The latest time a DCA was due at or before `now` (unix seconds, UTC; Monday is weekday 0). */
export function dcaSlot(p: Pick<DcaParams, "interval" | "weekday" | "hour">, now: number): number {
  const day = Math.floor(now / 86_400);
  let slot = day * 86_400 + p.hour * 3600;
  if (p.interval === "weekly") {
    const wd = (day + 3) % 7;
    slot -= ((wd - p.weekday + 7) % 7) * 86_400;
    if (slot > now) slot -= 7 * 86_400;
  } else if (slot > now) slot -= 86_400;
  return slot;
}

export function dcaNext(p: Pick<DcaParams, "interval" | "weekday" | "hour">, now: number): number {
  return dcaSlot(p, now) + (p.interval === "weekly" ? 7 : 1) * 86_400;
}
