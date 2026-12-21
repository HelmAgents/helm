"use client";
// The rules chapter's preset switch: the real presets the factory deploys (@helmprotocol/sdk PRESETS), drawn as the design's
// three cards. Custom shows a rule set an owner might write; every number in it is changeable in the app.
import { useState } from "react";
import { PRESETS, type Rules } from "@helmprotocol/sdk";
import { hhmm, usdg } from "@/lib/format";

type Key = "careful" | "normal" | "degen" | "custom";

const CUSTOM: Rules = {
  ...PRESETS.normal,
  perTradeUsd: 400_000_000n,
  perDayUsd: 1_750_000_000n,
  perWeekUsd: 6_000_000_000n,
  maxSlippageBps: 80,
  startMinute: 6 * 60,
  endMinute: 23 * 60,
  lossFreezeBps: 500,
  fastTrades: 8,
};

const NOTES: Record<Key, string> = {
  careful: "Small sizes, market hours on weekdays, and a short leash.",
  normal: "A sensible start for most accounts.",
  degen: "Wide limits and launchpad tokens. The safety rules stay exactly the same.",
  custom: "Every number is yours to set.",
};

const TOKENS: Record<Key, string[]> = {
  careful: ["NVDA", "SPY", "ETH", "USDG", "ADD"],
  normal: ["NVDA", "TSLA", "SPY", "ETH", "USDG", "ADD"],
  degen: ["NVDA", "TSLA", "SPY", "ETH", "USDG", "ADD"],
  custom: ["NVDA", "SPY", "ETH", "USDG", "ADD"],
};

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function hoursText(r: Rules): string {
  const days = r.weekdays === 0x7f ? "" : r.weekdays === 0x1f ? ", Mon to Fri" : ", " + DAYS.filter((_d, i) => (r.weekdays >> i) & 1).join(" ");
  if (r.startMinute === r.endMinute) return "All hours" + days;
  return hhmm(r.startMinute) + " to " + hhmm(r.endMinute) + days;
}

export function RulesPresets({ real }: { real: { symbol: string; address: string }[] }) {
  const [k, setK] = useState<Key>("normal");
  const r = k === "custom" ? CUSTOM : PRESETS[k];
  const slip = r.maxSlippageBps / 100;
  const on = (h: number) => {
    if (r.startMinute === r.endMinute) return true;
    const m = h * 60;
    return r.startMinute < r.endMinute ? m >= r.startMinute && m < r.endMinute : m >= r.startMinute || m < r.endMinute;
  };
  const frac = (x: bigint, pct: bigint) => usdg((x * pct) / 100n);
  return (
    <>
      <div className="rv">
        <div className="presets" role="group" aria-label="Rule presets">
          {(["careful", "normal", "degen", "custom"] as Key[]).map((p) => (
            <button key={p} aria-pressed={k === p} onClick={() => setK(p)}>
              {p[0]!.toUpperCase() + p.slice(1)}
            </button>
          ))}
        </div>
        <span className="preset-note">{NOTES[k]}</span>
      </div>
      <div className="rules-grid">
        <article className="card rule rv">
          <span className="label">Limits</span>
          <h3>How much, how often</h3>
          <p>Three ceilings in dollars. Anything above a limit goes to your phone instead of running.</p>
          {[
            ["Per trade", r.perTradeUsd, 72n, "Last trade"],
            ["Per day", r.perDayUsd, 64n, "Used today"],
            ["Per week", r.perWeekUsd, 41n, "Used this week"],
          ].map(([name, v, pct, what]) => (
            <div className="meter" key={name as string}>
              <div className="meter-top">
                <span>{name as string}</span>
                <span className="mono">{usdg(v as bigint)} USDG</span>
              </div>
              <div className="bar">
                <i style={{ width: String(pct) + "%" }}></i>
              </div>
              <small>
                {what as string} {frac(v as bigint, pct as bigint)}
              </small>
            </div>
          ))}
        </article>
        <article className="card rule rv" style={{ ["--d" as string]: ".12s" }}>
          <span className="label">Token list</span>
          <h3>What it may hold</h3>
          <p>Stock tokens, ETH and USDG{r.allowPons ? ", launchpad tokens" : ""}, plus any token you add yourself.</p>
          <div className="tokens">
            {["NVDA", "TSLA", "SPY", "ETH", "USDG"].map((t) => (
              <span key={t} className={"tok" + (TOKENS[k].includes(t) ? "" : " off")}>
                {t}
              </span>
            ))}
            <span className="tok add">+ Custom</span>
          </div>
          <div className="refused">
            <span className="label" style={{ display: "block", marginBottom: 10 }}>
              Checked by contract address
            </span>
            {real.map((t) => (
              <div key={t.symbol}>
                <span className="mono">
                  {t.symbol} · {t.address.slice(0, 6)}…{t.address.slice(-4)}
                </span>
                <b className="okb">Real</b>
              </div>
            ))}
            <div>
              <span className="mono">NVDAX · any other address</span>
              <b>Fake, refused</b>
            </div>
            <div>
              <span className="mono">A token that cannot be sold</span>
              <b>Never bought</b>
            </div>
          </div>
        </article>
        <article className="card rule rv" style={{ ["--d" as string]: ".24s" }}>
          <span className="label">Slippage and hours</span>
          <h3>How, and when</h3>
          <div className="big">
            <span>{slip.toFixed(1)}</span>
            <small>% slippage cap</small>
          </div>
          <div className="slip-track">
            <i style={{ width: (slip / 5) * 100 + "%" }}></i>
            <b style={{ left: "calc(" + (slip / 5) * 100 + "% - 1px)" }}></b>
          </div>
          <div className="scale">
            <span>0</span>
            <span>1</span>
            <span>2</span>
            <span>3</span>
            <span>4</span>
            <span>5%</span>
          </div>
          <div className="kv" style={{ marginTop: 20 }}>
            <span>Freeze on a loss of</span>
            <span>{r.lossFreezeBps / 100}%</span>
          </div>
          <div className="kv">
            <span>Freeze if faster than</span>
            <span>
              {r.fastTrades} trades in {r.fastWindowSeconds / 60} min
            </span>
          </div>
          <div className="split">
            <div className="kv" style={{ borderTop: 0, paddingTop: 0 }}>
              <span>
                <b>Active hours (UTC)</b>
              </span>
              <span>{hoursText(r)}</span>
            </div>
            <div className="hours">
              {Array.from({ length: 24 }, (_x, h) => (
                <i key={h} className={on(h) ? "on" : ""}></i>
              ))}
            </div>
            <div className="scale">
              <span>00</span>
              <span>06</span>
              <span>12</span>
              <span>18</span>
              <span>24</span>
            </div>
          </div>
        </article>
      </div>
    </>
  );
}
