"use client";
// The rule set as a form: a preset to start from (Careful, Normal, Degen) or every number by hand (Custom). Used to
// create an account and to edit one. Dollar fields are whole USDG; the form keeps exact bigint values.
import { PRESETS, type Rules } from "@helmprotocol/sdk";
import { hhmm, usdg } from "@/lib/format";

export type PresetKey = "careful" | "normal" | "degen" | "custom";
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const USD = 1_000_000n;

export function presetOf(r: Rules): PresetKey {
  for (const k of ["careful", "normal", "degen"] as const) {
    const p = PRESETS[k];
    if (Object.keys(p).every((f) => String(p[f as keyof Rules]) === String(r[f as keyof Rules]))) return k;
  }
  return "custom";
}

function dollars(v: string): bigint {
  const n = v.replace(/[^0-9]/g, "");
  return n ? BigInt(n) * USD : 0n;
}

export function RulesForm({ value, preset, onChange }: { value: Rules; preset: PresetKey; onChange: (r: Rules, p: PresetKey) => void }) {
  const set = (patch: Partial<Rules>) => onChange({ ...value, ...patch }, "custom");
  const custom = preset === "custom";
  return (
    <div className="form">
      <div className="seg-big" role="group" aria-label="Preset">
        {(["careful", "normal", "degen", "custom"] as PresetKey[]).map((k) => (
          <button key={k} type="button" aria-pressed={preset === k} onClick={() => onChange(k === "custom" ? value : PRESETS[k], k)}>
            {k[0]!.toUpperCase() + k.slice(1)}
          </button>
        ))}
      </div>
      {!custom && (
        <div className="pcard summary">
          <div>
            <span>Per trade, day, week</span>
            <b>
              {usdg(value.perTradeUsd)} / {usdg(value.perDayUsd)} / {usdg(value.perWeekUsd)} USDG
            </b>
          </div>
          <div>
            <span>Slippage cap</span>
            <b>{(value.maxSlippageBps / 100).toFixed(1)}%</b>
          </div>
          <div>
            <span>Active hours (UTC)</span>
            <b>{value.startMinute === value.endMinute ? "all hours" : hhmm(value.startMinute) + " to " + hhmm(value.endMinute)}, {value.weekdays === 127 ? "every day" : DAYS.filter((_d, i) => (value.weekdays >> i) & 1).join(" ")}</b>
          </div>
          <div>
            <span>Freeze on a loss of</span>
            <b>{value.lossFreezeBps / 100}% in 24 h</b>
          </div>
          <div>
            <span>Freeze when faster than</span>
            <b>
              {value.fastTrades} trades in {value.fastWindowSeconds / 60} min
            </b>
          </div>
          <div>
            <span>Over a limit</span>
            <b>{value.approvalTtlSeconds ? "asks you, waits " + Math.round(value.approvalTtlSeconds / 3600) + " h" : "refused"}</b>
          </div>
          <div>
            <span>Tokens</span>
            <b>ETH, USDG, stock tokens{value.allowPons ? ", Pons tokens" : ""}</b>
          </div>
        </div>
      )}
      {custom && (
        <>
          <div className="inline">
            {(
              [
                ["Per trade", "perTradeUsd"],
                ["Per day", "perDayUsd"],
                ["Per week", "perWeekUsd"],
              ] as const
            ).map(([l, k]) => (
              <div className="field" key={k}>
                <label htmlFor={k}>{l}</label>
                <div className="unit">
                  <input id={k} className="input" inputMode="numeric" value={(value[k] / USD).toString()} onChange={(e) => set({ [k]: dollars(e.target.value) } as Partial<Rules>)} />
                  <span>USDG</span>
                </div>
              </div>
            ))}
          </div>
          <div className="inline">
            <div className="field">
              <label htmlFor="slip">Slippage cap</label>
              <div className="unit">
                <input id="slip" className="input" inputMode="decimal" value={(value.maxSlippageBps / 100).toString()} onChange={(e) => set({ maxSlippageBps: Math.min(5000, Math.round(Number(e.target.value || 0) * 100)) })} />
                <span>%</span>
              </div>
            </div>
            <div className="field">
              <label htmlFor="from">Active from (UTC)</label>
              <input id="from" className="input" type="time" value={hhmm(value.startMinute)} onChange={(e) => set({ startMinute: toMin(e.target.value) })} />
            </div>
            <div className="field">
              <label htmlFor="to">Active until (UTC)</label>
              <input id="to" className="input" type="time" value={hhmm(value.endMinute)} onChange={(e) => set({ endMinute: toMin(e.target.value) })} />
            </div>
          </div>
          <div className="field">
            <span className="lbl">Days it may trade</span>
            <div className="days">
              {DAYS.map((d, i) => (
                <button key={d} type="button" aria-pressed={((value.weekdays >> i) & 1) === 1} onClick={() => set({ weekdays: value.weekdays ^ (1 << i) })}>
                  {d}
                </button>
              ))}
            </div>
            <small>Same start and end time means all day.</small>
          </div>
          <div className="inline">
            <div className="field">
              <label htmlFor="loss">Freeze on a loss of</label>
              <div className="unit">
                <input id="loss" className="input" inputMode="decimal" value={(value.lossFreezeBps / 100).toString()} onChange={(e) => set({ lossFreezeBps: Math.min(10_000, Math.round(Number(e.target.value || 0) * 100)) })} />
                <span>% / 24 h</span>
              </div>
            </div>
            <div className="field">
              <label htmlFor="fast">Freeze after more than</label>
              <div className="unit">
                <input id="fast" className="input" inputMode="numeric" value={String(value.fastTrades)} onChange={(e) => set({ fastTrades: Math.min(65535, Number(e.target.value.replace(/\D/g, "") || 0)) })} />
                <span>/ 10 min</span>
              </div>
            </div>
            <div className="field">
              <label htmlFor="gap">Least time between trades</label>
              <div className="unit">
                <input id="gap" className="input" inputMode="numeric" value={String(value.minGapSeconds)} onChange={(e) => set({ minGapSeconds: Number(e.target.value.replace(/\D/g, "") || 0) })} />
                <span>s</span>
              </div>
            </div>
          </div>
          <div className="inline">
            <div className="field">
              <label htmlFor="ttl">Approval waits</label>
              <div className="unit">
                <input id="ttl" className="input" inputMode="numeric" value={String(value.approvalTtlSeconds / 3600)} onChange={(e) => set({ approvalTtlSeconds: Number(e.target.value.replace(/\D/g, "") || 0) * 3600 })} />
                <span>hours</span>
              </div>
              <small>0 refuses over-limit trades instead of asking you.</small>
            </div>
            <div className="field">
              <label htmlFor="sell">Sell check accepts a loss up to</label>
              <div className="unit">
                <input id="sell" className="input" inputMode="decimal" value={(value.maxSellLossBps / 100).toString()} onChange={(e) => set({ maxSellLossBps: Math.min(10_000, Math.round(Number(e.target.value || 0) * 100)) })} />
                <span>%</span>
              </div>
            </div>
            <div className="field">
              <span className="lbl">Tokens</span>
              <div className="checks">
                <label>
                  <input type="checkbox" checked={value.allowStocks} onChange={(e) => set({ allowStocks: e.target.checked })} />
                  Stock tokens
                </label>
                <label>
                  <input type="checkbox" checked={value.allowPons} onChange={(e) => set({ allowPons: e.target.checked })} />
                  Pons tokens
                </label>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function toMin(v: string): number {
  const [h = "0", m = "0"] = v.split(":");
  return Math.min(1439, Number(h) * 60 + Number(m));
}

/** What the contract would refuse in a rule set, in words (it reverts with BadRules). */
export function rulesProblem(r: Rules): string | null {
  if (r.perTradeUsd > r.perDayUsd || r.perDayUsd > r.perWeekUsd) return "Per trade must be at most per day, and per day at most per week.";
  if (r.maxSlippageBps > 5000) return "The slippage cap can be at most 50%.";
  if (r.weekdays === 0) return "Pick at least one day.";
  return null;
}
