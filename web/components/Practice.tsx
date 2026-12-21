"use client";
// Phase 52: practice mode. Real prices and real pools, play money, no wallet. Each trade goes through the same rule
// check the account contract runs, line by line, and shows what would run, what would ask the owner and what would be
// stopped. Play balances and the history stay in this browser only.
import { useEffect, useState } from "react";
import { KNOWN_TOKENS, PRESETS, parseUnits, type Rules } from "@helmprotocol/sdk";
import { RulesForm, type PresetKey } from "./app/RulesForm";
import { amount, clock, usd } from "@/lib/format";
import type { PracticeResult } from "@/lib/types";

interface Book {
  balances: Record<string, string>;
  spentDay: string;
  day: number;
  spentWeek: string;
  week: number;
  lastTradeAt: number;
  history: { at: number; text: string; code: number; usd: string }[];
}

const START: Book = { balances: { USDG: "10000000000" }, spentDay: "0", day: 0, spentWeek: "0", week: 0, lastTradeAt: 0, history: [] };
const DEC: Record<string, number> = Object.fromEntries([["ETH", 18], ...KNOWN_TOKENS.map((k) => [k.symbol, k.decimals])]);
const LIST = ["USDG", "ETH", ...KNOWN_TOKENS.filter((k) => k.kind === "stock").map((k) => k.symbol)];
const CODE_TEXT: Record<number, string> = { 0: "Runs inside the rules", 1: "Over a limit: it would ask you", 2: "Frozen", 6: "Token not on the list", 7: "Fake stock token: refused", 8: "Outside active hours", 9: "Too soon after the last trade", 10: "No price on either side", 11: "Slippage above the cap", 12: "Over a limit: refused" };

const ser = (r: Rules) => ({ ...r, perTradeUsd: r.perTradeUsd.toString(), perDayUsd: r.perDayUsd.toString(), perWeekUsd: r.perWeekUsd.toString() });

export function Practice() {
  const [preset, setPreset] = useState<PresetKey>("normal");
  const [rules, setRules] = useState<Rules>(PRESETS.normal);
  const [book, setBook] = useState<Book>(START);
  const [tin, setTin] = useState("USDG");
  const [tout, setTout] = useState("NVDA");
  const [amt, setAmt] = useState("200");
  const [res, setRes] = useState<PracticeResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    try {
      const s = localStorage.getItem("helm-practice");
      if (s) setBook(JSON.parse(s) as Book);
    } catch {}
  }, []);
  const save = (b: Book) => {
    setBook(b);
    try {
      localStorage.setItem("helm-practice", JSON.stringify(b));
    } catch {}
  };

  const now = () => Math.floor(Date.now() / 1000);
  const today = () => Math.floor(now() / 86_400);
  const thisWeek = () => Math.floor((today() + 3) / 7);
  const spentToday = book.day === today() ? book.spentDay : "0";
  const spentWeek = book.week === thisWeek() ? book.spentWeek : "0";

  async function check() {
    setBusy(true);
    setErr("");
    setRes(null);
    try {
      const r = await fetch("/api/engine/practice/check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rules: ser(rules), tokenIn: tin, tokenOut: tout, amount: amt, spentToday, spentWeek, lastTradeAt: book.lastTradeAt }),
      });
      const j = (await r.json()) as PracticeResult & { error?: string };
      if (!r.ok) throw new Error(j.error || "The check did not run.");
      setRes(j);
      if (j.code !== 0 && j.code !== 1) record(j, false);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  }

  function record(j: PracticeResult, ran: boolean) {
    const b: Book = { ...book, history: [{ at: j.at, text: amount(j.amountIn, j.tokenIn.decimals, 4) + " " + j.tokenIn.symbol + " into " + j.tokenOut.symbol, code: ran ? 0 : j.code, usd: j.usd }, ...book.history].slice(0, 30) };
    if (ran && j.out) {
      const bal = { ...b.balances };
      const have = BigInt(bal[j.tokenIn.symbol] ?? "0");
      bal[j.tokenIn.symbol] = (have - BigInt(j.amountIn)).toString();
      bal[j.tokenOut.symbol] = (BigInt(bal[j.tokenOut.symbol] ?? "0") + BigInt(j.out)).toString();
      b.balances = bal;
      b.spentDay = (BigInt(spentToday) + BigInt(j.usd)).toString();
      b.day = today();
      b.spentWeek = (BigInt(spentWeek) + BigInt(j.usd)).toString();
      b.week = thisWeek();
      b.lastTradeAt = now();
    }
    save(b);
  }

  let enough = true;
  try {
    enough = BigInt(book.balances[tin] ?? "0") >= parseUnits(amt || "0", DEC[tin] ?? 18);
  } catch {
    enough = false;
  }
  const blocked = book.history.filter((h) => h.code !== 0 && h.code !== 1).length;

  return (
    <div className="grid-5-7">
      <div className="card pad">
        <span className="label">The rules you are testing</span>
        <h3 className="ct" style={{ marginBottom: 14 }}>
          Pick a preset, or write your own
        </h3>
        <RulesForm value={rules} preset={preset} onChange={(r, k) => (setRules(r), setPreset(k))} />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
        <div className="card" style={{ overflow: "hidden" }}>
          <div className="ptop">
            <div>
              <span className="label">Play money</span>
              <div className="big">
                {amount(book.balances.USDG ?? "0", 6, 2)}
                <small>USDG</small>
              </div>
            </div>
            <div>
              <span className="label">Trades tried</span>
              <div className="big">{book.history.length}</div>
            </div>
            <div>
              <span className="label">Rules stopped</span>
              <div className="big" style={{ color: "var(--red)" }}>
                {blocked}
              </div>
            </div>
          </div>
          <div className="pad">
            <div className="ptrade">
              <div className="field">
                <label htmlFor="tin">Pay with</label>
                <select id="tin" className="select" value={tin} onChange={(e) => setTin(e.target.value)}>
                  {LIST.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="tout">Buy</label>
                <input id="tout" className="input" list="practice-tokens" value={tout} onChange={(e) => setTout(e.target.value.toUpperCase())} />
                <datalist id="practice-tokens">
                  {LIST.map((s) => (
                    <option key={s} value={s} />
                  ))}
                  <option value="NVDAX" />
                </datalist>
              </div>
              <div className="field">
                <label htmlFor="amt">Amount</label>
                <div className="unit">
                  <input id="amt" className="input" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} />
                  <span>{tin}</span>
                </div>
              </div>
              <button className="btn btn-ink" onClick={check} disabled={busy || !amt || tin === tout}>
                {busy ? "Checking" : "Check"}
              </button>
            </div>
            <p className="stepline" style={{ marginTop: 10 }}>
              {err || "Held so far: " + Object.entries(book.balances).filter(([, v]) => v !== "0").map(([s, v]) => amount(v, DEC[s] ?? 18, 4) + " " + s).join(", ") + ". Today " + usd(spentToday) + " traded."}
            </p>
            {res && (
              <>
                <div className="lines">
                  {res.lines.map((l) => (
                    <div key={l.rule} className={l.pass ? "ok" : "no"}>
                      <svg viewBox="0 0 12 12">
                        <use href={l.pass ? "#i-check" : "#i-cross"} />
                      </svg>
                      <span>{l.rule}</span>
                      <span>{l.detail}</span>
                    </div>
                  ))}
                </div>
                <div className={"verdict " + (res.code === 0 ? "" : res.code === 1 ? "ask" : "stop")}>
                  <div>
                    <b>{CODE_TEXT[res.code] ?? "Stopped"}</b>
                    <div style={{ fontSize: 13.5, opacity: 0.85 }}>
                      {usd(res.usd)} at real prices{res.out ? ", " + amount(res.out, res.tokenOut.decimals, 4) + " " + res.tokenOut.symbol + " through " + res.route : ""}
                    </div>
                  </div>
                  {(res.code === 0 || res.code === 1) && res.out && (
                    <button
                      className="btn btn-line small"
                      style={{ borderColor: "currentColor", color: "inherit", background: "transparent" }}
                      disabled={!enough}
                      onClick={() => {
                        record(res, true);
                        setRes(null);
                      }}
                    >
                      {enough ? (res.code === 1 ? "Approve it on play money" : "Run it on play money") : "Not enough " + tin}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
        <div className="card" style={{ overflow: "hidden" }}>
          <div className="phead">
            <span className="label">This browser&apos;s practice log</span>
            <button className="label" onClick={() => save(START)}>
              Start over
            </button>
          </div>
          {book.history.map((h, i) => (
            <div className="prow" key={i}>
              <span className="mono">{clock(h.at)}</span>
              <span>
                <b>{h.text}</b>
              </span>
              <span className={"st " + (h.code === 0 ? "" : h.code === 1 ? "p" : "b")}>
                <i></i>
                {h.code === 0 ? "Ran on play money" : CODE_TEXT[h.code] ?? "Stopped"}
              </span>
            </div>
          ))}
          {!book.history.length && <div className="prow empty">Every trade you check shows here: the ones that ran and the ones the rules stopped.</div>}
        </div>
      </div>
    </div>
  );
}
