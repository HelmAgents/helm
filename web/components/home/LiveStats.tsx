"use client";
// The homepage's live counters: what the Helm contracts have done, counted by the engine from the chain and refreshed
// every minute. Each number counts up when it changes; the page arrives with the server's own reading, so it never
// flashes zeros.
import { useEffect, useRef, useState } from "react";

export interface Stats {
  accounts: number;
  agents: number;
  trades: number;
  /** USD with 6 decimals */
  volumeUsd: string;
}

const dollars = (v: string) => Number(BigInt(v) / 1_000_000n);

const ITEMS: { label: string; text: string; value: (s: Stats) => number; money?: boolean }[] = [
  { label: "Accounts opened", text: "The money only goes back to the owner.", value: (s) => s.accounts },
  { label: "AI agents connected", text: "Keys that trade but can never withdraw.", value: (s) => s.agents },
  { label: "Trades inside the rules", text: "Each one checked by the contract first.", value: (s) => s.trades },
  { label: "Volume traded", text: "In dollars, at the price of each trade.", value: (s) => dollars(s.volumeUsd), money: true },
];

function Count({ value, money }: { value: number; money?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef<number | null>(null);
  const fmt = (n: number) => (money ? "$" : "") + Math.round(n).toLocaleString("en-US");
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = shown.current ?? 0;
    shown.current = value;
    if (from === value || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.textContent = fmt(value);
      return;
    }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / 1400);
      el.textContent = fmt(from + (value - from) * (1 - Math.pow(1 - p, 4)));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <span ref={ref} className="ls-n">
      {fmt(value)}
    </span>
  );
}

export function LiveStats({ initial }: { initial: Stats }) {
  const [s, setS] = useState(initial);
  useEffect(() => {
    let on = true;
    const read = () =>
      fetch("/api/engine/stats", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: Stats | null) => on && j && typeof j.accounts === "number" && setS(j))
        .catch(() => {});
    const t = setInterval(read, 60_000);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, []);
  return (
    <dl className="ls-grid">
      {ITEMS.map((it) => (
        <div key={it.label} className="ls-item">
          <dt>{it.label}</dt>
          <dd className="ls-v">
            <Count value={it.value(s)} money={it.money} />
          </dd>
          <dd className="ls-t">{it.text}</dd>
        </div>
      ))}
    </dl>
  );
}
