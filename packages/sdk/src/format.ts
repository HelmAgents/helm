// Every amount shown to a person goes through these. Amounts are bigint in the token's smallest unit; nothing here
// multiplies a floating point amount.
export function formatUnits(v: bigint, decimals: number, maxFraction = 6): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const whole = a / base;
  let frac = (a % base).toString().padStart(decimals, "0").slice(0, maxFraction).replace(/0+$/, "");
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${w}${frac ? "." + frac : ""}`;
}

/** Parses a decimal string to the smallest unit, on the digits (never through a float). */
export function parseUnits(text: string, decimals: number): bigint {
  const t = text.trim().replace(/,/g, "");
  if (!/^\d*\.?\d*$/.test(t) || t === "" || t === ".") throw new Error(`not an amount: ${text}`);
  const [w = "0", f = ""] = t.split(".");
  if (f.length > decimals) throw new Error(`more than ${decimals} decimals: ${text}`);
  return BigInt(w || "0") * 10n ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals) || "0");
}

/** Dollars with 6 decimals as text: 1,234.56 */
export function formatUsd(usd6: bigint, cents = true): string {
  const neg = usd6 < 0n;
  const a = neg ? -usd6 : usd6;
  const c = (a + 5_000n) / 10_000n;
  const whole = (c / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${whole}${cents ? "." + (c % 100n).toString().padStart(2, "0") : ""}`;
}

export const shortAddress = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`;
