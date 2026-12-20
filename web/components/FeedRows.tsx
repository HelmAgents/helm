"use client";
// Trade lines: when, which agent, what it traded, the reason it gave, how it went, and the explorer link. Live: new
// trades arrive over the engine's event stream and slide in at the top.
import { useEffect, useState } from "react";
import type { TradeRow } from "@/lib/types";
import { amount, clock, day, shortAddr } from "@/lib/format";
import { txLink } from "@/lib/chain";
import { Mark, makerIcon } from "./Icons";

const STABLE = new Set(["USDG"]);

export function tradeText(t: TradeRow): { verb: string; line: string } {
  const buy = STABLE.has(t.symbolIn) || t.symbolIn === "ETH";
  const inAmt = amount(t.amountIn, t.decimalsIn, 4);
  const outAmt = amount(t.amountOut, t.decimalsOut, 4);
  if (buy && !STABLE.has(t.symbolOut)) return { verb: "Bought", line: outAmt + " " + t.symbolOut + " for " + inAmt + " " + t.symbolIn };
  return { verb: "Sold", line: inAmt + " " + t.symbolIn + " for " + outAmt + " " + t.symbolOut };
}

export function Row({ t, isNew, showDay }: { t: TradeRow; isNew?: boolean; showDay?: boolean }) {
  const x = tradeText(t);
  return (
    <div className={"frow" + (isNew ? " new" : "")}>
      <span className="t">{showDay ? day(t.time) + " " + clock(t.time) : clock(t.time)}</span>
      <span className="a">
        <Mark id={makerIcon(t.agentLabel)} />
        {t.agentLabel || "Agent"} <small>{shortAddr(t.account)}</small>
      </span>
      <span className="x">
        {x.verb} {x.line.split(" for ")[0]}
        <br />
        for {x.line.split(" for ")[1]}
      </span>
      {t.reason ? <q>{t.reason}</q> : <q className="noreason">No reason was handed in for this trade.</q>}
      <span className={"st" + (t.kind === "approved" ? " p" : "")}>
        <i></i>
        {t.kind === "approved" ? "Approved by the owner" : "Filled inside the rules"}
      </span>
      <a className="tx" href={txLink(t.tx)} target="_blank" rel="noopener noreferrer">
        {shortAddr(t.tx)} ↗
      </a>
    </div>
  );
}

/** The live list. `account` limits it to one account; `rows` is what the server read first. */
export function LiveFeed({ initial, account, max = 6, showDay = false, fixed = true }: { initial: TradeRow[]; account?: string; max?: number; showDay?: boolean; fixed?: boolean }) {
  const [rows, setRows] = useState<{ t: TradeRow; isNew: boolean }[]>(initial.slice(0, max).map((t) => ({ t, isNew: false })));
  useEffect(() => {
    let es: EventSource | null = null;
    let stop = false;
    const refresh = async () => {
      const path = account ? "/api/engine/accounts/" + account + "/trades?limit=" + max : "/api/engine/feed?limit=" + max;
      try {
        const r = await fetch(path, { cache: "no-store" });
        const j = (await r.json()) as { trades: TradeRow[] };
        if (stop) return;
        setRows((old) => {
          const seen = new Set(old.map((o) => o.t.tx + o.t.block));
          return j.trades.slice(0, max).map((t) => ({ t, isNew: !seen.has(t.tx + t.block) && old.length > 0 }));
        });
      } catch {}
    };
    try {
      es = new EventSource("/api/engine/stream");
      es.addEventListener("Traded", (e) => {
        const d = JSON.parse((e as MessageEvent).data) as { account: string };
        if (!account || d.account === account) void refresh();
      });
    } catch {}
    const poll = setInterval(refresh, 30_000);
    return () => {
      stop = true;
      es?.close();
      clearInterval(poll);
    };
  }, [account, max]);
  return (
    <div className={fixed ? "rows-fixed" : ""} style={fixed ? { height: "calc(" + Math.min(max, Math.max(rows.length, 1)) + " * var(--row))" } : undefined}>
      {rows.map(({ t, isNew }) => (
        <Row key={t.tx + t.block} t={t} isNew={isNew} showDay={showDay} />
      ))}
    </div>
  );
}
