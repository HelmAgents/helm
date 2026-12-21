// Every number on a page goes through these. Amounts arrive as decimal strings of the smallest unit and are read as
// bigint; nothing multiplies a floating point amount.
import { formatUnits, formatUsd } from "@helmprotocol/sdk";

export { formatUnits, formatUsd };

export const shortAddr = (a: string | null | undefined) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "");

export function amount(v: string | bigint | null | undefined, decimals: number, digits = 4): string {
  if (v === null || v === undefined) return "";
  const b = typeof v === "bigint" ? v : BigInt(v);
  const whole = (b < 0n ? -b : b) / 10n ** BigInt(decimals);
  const d = whole >= 1000n ? Math.min(2, digits) : whole >= 1n ? digits : 6;
  return formatUnits(b, decimals, d);
}

/** Dollars with 6 decimals as $1,234.56 (no cents from $10,000). */
export function usd(v: string | bigint | null | undefined): string {
  if (v === null || v === undefined) return "";
  const b = typeof v === "bigint" ? v : BigInt(v);
  const abs = b < 0n ? -b : b;
  return (b < 0n ? "-$" : "$") + formatUsd(abs, abs < 10_000_000_000n);
}

/** USD with 6 decimals without the sign, as in "1,000 USDG". */
export function usdg(v: string | bigint): string {
  const b = typeof v === "bigint" ? v : BigInt(v);
  return formatUsd(b, b % 1_000_000n !== 0n);
}

export function bps(n: number, signed = true): string {
  const s = (Math.abs(n) / 100).toFixed(Math.abs(n) >= 1000 ? 1 : 2);
  return (signed ? (n > 0 ? "+" : n < 0 ? "-" : "") : "") + s + "%";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

export function clock(t: number): string {
  const d = new Date(t * 1000);
  return pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
}

export function day(t: number): string {
  const d = new Date(t * 1000);
  return d.getUTCDate() + " " + MONTHS[d.getUTCMonth()];
}

export function when(t: number, now = Math.floor(Date.now() / 1000)): string {
  const s = now - t;
  if (s < 60) return "just now";
  if (s < 3600) return Math.floor(s / 60) + " min ago";
  if (s < 86_400) return Math.floor(s / 3600) + " h ago";
  return day(t);
}

export function duration(s: number): string {
  if (s < 60) return s + " s";
  if (s < 3600) return Math.round(s / 60) + " min";
  if (s < 86_400) return Math.round(s / 3600) + " h";
  return Math.round(s / 86_400) + " days";
}

export const hhmm = (m: number) => pad(Math.floor(m / 60)) + ":" + pad(m % 60);
