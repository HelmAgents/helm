"use client";
// The approval sheet's clock: how long the owner has left to answer, ticking down.
import { useEffect, useState } from "react";

export function Countdown({ from = 272 }: { from?: number }) {
  const [left, setLeft] = useState(from);
  useEffect(() => {
    const t = setInterval(() => setLeft((l) => (l > 1 ? l - 1 : 299)), 1000);
    return () => clearInterval(t);
  }, []);
  const m = Math.floor(left / 60);
  const s = left % 60;
  return <span>{"0" + m + ":" + (s < 10 ? "0" : "") + s}</span>;
}

export function CopyButton({ text, className }: { text: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className={className}
      onClick={() => {
        navigator.clipboard?.writeText(text).then(
          () => {
            setDone(true);
            setTimeout(() => setDone(false), 1400);
          },
          () => {},
        );
      }}
    >
      {done ? "Copied" : "Copy"}
    </button>
  );
}
