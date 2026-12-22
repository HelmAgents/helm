"use client";
// Autopilot: built-in strategies that trade inside the account's rules with no AI of their own. Turning it on is two
// steps by the owner: one signed message (the engine then makes a key for this account and shows its address), and one
// transaction that adds that address as the agent "Autopilot" with its own budgets and a little gas. Every change to a
// strategy is one more signed message; nothing here can move money, and the key is revoked like any agent's.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { stringToHex } from "viem";
import { KNOWN_TOKENS, autopilotMessage, autopilotNonce, parseUnits, type AutopilotAction, type Rules } from "@helmprotocol/sdk";
import { useWallet, WalletButton } from "../Wallet";
import { injected, sendAll, txLink } from "@/lib/chain";
import { addAgentTx, removeAgentTx } from "@/lib/tx";
import { refreshAfterTx } from "@/lib/refresh";
import { Mark } from "../Icons";
import { amount, clock, day, shortAddr, usdg } from "@/lib/format";
import type { AgentView, AutopilotRun, AutopilotStrategy, AutopilotView } from "@/lib/types";

const USD = 1_000_000n;
type Kind = AutopilotStrategy["kind"];
type Say = { text: string; kind: "" | "err" | "ok" };
const TOKENS = ["ETH", ...KNOWN_TOKENS.filter((t) => t.kind === "stock").map((t) => t.symbol)];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const NAMES: Record<Kind | "system", string> = { dca: "DCA", rebalance: "Rebalance", dip: "Buy the dip", exit: "Exit rules", system: "Autopilot" };

function TokenSelect({ id, value, onChange, none }: { id?: string; value: string; onChange: (v: string) => void; none?: boolean }) {
  return (
    <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value)}>
      {none && <option value="">None</option>}
      {TOKENS.map((t) => (
        <option key={t} value={t}>
          {t}
        </option>
      ))}
    </select>
  );
}

function Num({ id, label, value, onChange, unit, hint }: { id: string; label: string; value: string; onChange: (v: string) => void; unit: string; hint?: string }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="unit">
        <input id={id} className="input" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
        <span>{unit}</span>
      </div>
      {hint && <small>{hint}</small>}
    </div>
  );
}

const str = (v: unknown, d = "") => (v === null || v === undefined ? d : String(v));

export function AutopilotPanel({ account, owner, rules, agents, view: first, runs: firstRuns }: { account: string; owner: string; rules: Rules; agents: AgentView[]; view: AutopilotView; runs: AutopilotRun[] }) {
  const w = useWallet();
  const router = useRouter();
  const isOwner = !!w.address && w.address.toLowerCase() === owner;
  const [view, setView] = useState(first);
  const [runs, setRuns] = useState(firstRuns);
  const [say, setSay] = useState<Record<string, Say>>({});
  const seen = useRef(new Set(firstRuns.map((r) => r.id)));
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const note = (where: string, text: string, kind: Say["kind"] = "") => setSay((s) => ({ ...s, [where]: { text, kind } }));

  // budgets for the Autopilot key: its own, on top of the account's
  const cap = (x: bigint, most: bigint) => ((x < most ? x : most) / USD).toString();
  const [perTrade, setPerTrade] = useState(cap(rules.perTradeUsd, 100n * USD));
  const [perDay, setPerDay] = useState(cap(rules.perDayUsd, 300n * USD));
  const [perWeek, setPerWeek] = useState(cap(rules.perWeekUsd, 1000n * USD));
  const [gas, setGas] = useState("0.0005");

  // the page stays live: strategies' next runs and the runs list, read again every few seconds
  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const [v, r] = await Promise.all([fetch("/api/engine/accounts/" + account + "/autopilot", { cache: "no-store" }), fetch("/api/engine/accounts/" + account + "/autopilot/runs?limit=40", { cache: "no-store" })]);
        if (stop || !v.ok || !r.ok) return;
        setView((await v.json()) as AutopilotView);
        const list = ((await r.json()) as { runs: AutopilotRun[] }).runs;
        const born = list.filter((x) => !seen.current.has(x.id)).map((x) => x.id);
        born.forEach((id) => seen.current.add(id));
        if (born.length) setFresh(new Set(born));
        setRuns(list);
      } catch {}
    };
    const t = setInterval(load, 4000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [account]);

  /** One change, signed by the owner's wallet (it sends nothing) and handed to the engine. */
  async function write(where: string, action: AutopilotAction, payload: Record<string, unknown> = {}): Promise<AutopilotView | null> {
    const p = injected();
    if (!p || !w.address) return null;
    const req = { account, action, payload, nonce: autopilotNonce(), expires: Math.floor(Date.now() / 1000) + 300 };
    note(where, "Sign one message in your wallet. It sends nothing.");
    const signature = (await p.request({ method: "personal_sign", params: [stringToHex(autopilotMessage(req)), w.address] })) as string;
    const r = await fetch("/api/engine/accounts/" + account + "/autopilot", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, payload, nonce: req.nonce, expires: req.expires, signature }) });
    const j = (await r.json()) as AutopilotView & { error?: string };
    if (!r.ok) throw new Error(j.error ? j.error[0]!.toUpperCase() + j.error.slice(1) + "." : "The engine did not take it.");
    setView(j);
    return j;
  }

  async function turnOn() {
    const p = injected();
    if (!p || !w.address) return;
    try {
      let v = view;
      if (!v.enabled || !v.key) v = (await write("on", "enable")) ?? v;
      if (!v.key) return;
      if (v.keyState !== "active") {
        const big = (s: string) => BigInt(s.replace(/\D/g, "") || "0") * USD;
        const tx = addAgentTx(account as `0x${string}`, v.key as `0x${string}`, { perTradeUsd: big(perTrade), perDayUsd: big(perDay), perWeekUsd: big(perWeek), expiresAt: 0n, allTokens: true, label: "Autopilot" }, [], parseUnits(gas || "0", 18));
        await sendAll(p, w.address, [tx], (s) => note("on", s));
        setView({ ...v, keyState: "active" });
        refreshAfterTx(router);
      }
      note("on", "Autopilot is on. It trades inside your rules.", "ok");
    } catch (e) {
      note("on", (e as Error).message, "err");
    }
  }

  async function turnOff() {
    try {
      await write("top", "disable");
      note("top", "Autopilot is off. Its strategies are kept.", "ok");
    } catch (e) {
      note("top", (e as Error).message, "err");
    }
  }

  async function revoke() {
    const p = injected();
    if (!p || !w.address || !view.key) return;
    try {
      await sendAll(p, w.address, [removeAgentTx(account as `0x${string}`, view.key as `0x${string}`)], (s) => note("top", s));
      setView({ ...view, keyState: "revoked" });
      refreshAfterTx(router);
      note("top", "Revoked. The Autopilot key can no longer trade.", "ok");
    } catch (e) {
      note("top", (e as Error).message, "err");
    }
  }

  async function save(kind: Kind, params: Record<string, unknown>) {
    try {
      await write(kind, "set", { kind, params });
      note(kind, "Saved. It counts from now.", "ok");
    } catch (e) {
      note(kind, (e as Error).message, "err");
    }
  }

  async function flip(kind: Kind, on: boolean) {
    try {
      await write(kind, on ? "resume" : "pause", { kind });
      note(kind, on ? "On again. It counts from now." : "Paused. Nothing runs until you turn it on.", "ok");
    } catch (e) {
      note(kind, (e as Error).message, "err");
    }
  }

  const agent = agents.find((g) => g.key === view.key) ?? null;
  const live = view.enabled && view.keyState === "active";
  const s = (k: Kind) => view.strategies.find((x) => x.kind === k) ?? null;

  if (!view.available)
    return (
      <div className="card empty-state">
        <b>Autopilot is not running here yet</b>
        The engine behind this site has not turned Autopilot on. Your agents trade as before.
      </div>
    );

  return (
    <>
      {!live ? (
        <div className="grid-7-5">
          <div className="card pad rv">
            <span className="label">What it is</span>
            <h3 className="ct">Four strategies, one key</h3>
            <p className="cs" style={{ marginBottom: 20 }}>
              Autopilot is an agent like any other, with no AI of its own. The engine makes one key for this account and you add it here. This key can only trade inside your rules, and you can revoke it at any time. It can never withdraw, change a rule or approve its own trade.
            </p>
            <div className="form">
              <div className="inline">
                <Num id="ap-trade" label="Per trade" value={perTrade} onChange={setPerTrade} unit="USDG" />
                <Num id="ap-day" label="Per day" value={perDay} onChange={setPerDay} unit="USDG" />
                <Num id="ap-week" label="Per week" value={perWeek} onChange={setPerWeek} unit="USDG" />
              </div>
              <Num id="ap-gas" label="Gas for the key" value={gas} onChange={setGas} unit="ETH" hint="From your wallet, in the same transaction. A trade costs about 0.00001 ETH." />
            </div>
          </div>
          <div className="card pad rv">
            <span className="label">Turn it on</span>
            <h3 className="ct">{view.keyState === "revoked" ? "The key was revoked" : view.key ? "Add the key to the account" : "Sign once, then add the key"}</h3>
            <p className="cs">
              {view.keyState === "revoked"
                ? "Autopilot stopped when its key was revoked. Adding the key again turns it back on with the budgets on the left."
                : "First your wallet signs one message that sends nothing. Then one transaction adds the Autopilot key with the budgets on the left."}
            </p>
            {view.key && (
              <div className="keybox" style={{ margin: "14px 0 4px" }}>
                {view.key}
              </div>
            )}
            <div className="form" style={{ marginTop: 16 }}>
              {!w.address ? (
                <WalletButton className="btn btn-ink wide" />
              ) : !isOwner ? (
                <p className="stepline err">Only the owner {shortAddr(owner)} can turn Autopilot on.</p>
              ) : (
                <button id="ap-on" className="btn red wide" onClick={turnOn}>
                  {view.key && view.enabled ? "Add Autopilot on chain" : "Turn Autopilot on"}
                </button>
              )}
            </div>
            <p className={"stepline " + (say.on?.kind ?? "")} style={{ marginTop: 12 }}>
              {say.on?.text}
            </p>
          </div>
        </div>
      ) : (
        <div className="card agent-card rv" id="ap-status">
          <span className="av">
            <Mark id="bot" />
          </span>
          <b>Autopilot</b>
          <span className={"tag" + (view.trading ? "" : " red")}>
            <i></i>
            {view.trading ? "On" : "Holding"}
          </span>
          <small>
            key {shortAddr(view.key)} · gas {view.gasWei ? amount(view.gasWei, 18, 5) : "0"} ETH · this key can only trade inside your rules, and you can revoke it at any time
          </small>
          {agent?.config && <Budget agent={agent} />}
          <div className="foot2">
            <span className={"stepline " + (say.top?.kind ?? "")} style={{ minHeight: 0 }}>
              {say.top?.text || (view.trading ? "Every run asks the account for a swap, like any agent. Over a limit, it waits for you." : "Strategies are kept, and nothing is traded until the engine is switched to trade.")}
            </span>
            {isOwner ? (
              <span style={{ display: "flex", gap: 8 }}>
                <button className="btn btn-line small" onClick={turnOff}>
                  Turn off
                </button>
                <button className="btn btn-line small" onClick={revoke}>
                  Revoke the key
                </button>
              </span>
            ) : (
              !w.address && <WalletButton className="btn btn-line small" />
            )}
          </div>
        </div>
      )}

      <div className="section-title">
        <h2>Strategies</h2>
        <p>Each one is saved with a signed message from the owner. A change counts from the moment it is saved.</p>
      </div>
      <div className="grid2 eq">
        <DcaCard s={s("dca")} can={isOwner && live} say={say.dca} onSave={(p) => save("dca", p)} onFlip={(on) => flip("dca", on)} />
        <ExitCard s={s("exit")} can={isOwner && live} say={say.exit} onSave={(p) => save("exit", p)} onFlip={(on) => flip("exit", on)} />
        <DipCard s={s("dip")} can={isOwner && live} say={say.dip} onSave={(p) => save("dip", p)} onFlip={(on) => flip("dip", on)} />
        <RebalanceCard s={s("rebalance")} can={isOwner && live} say={say.rebalance} onSave={(p) => save("rebalance", p)} onFlip={(on) => flip("rebalance", on)} />
      </div>

      <div className="section-title">
        <h2>Runs</h2>
        <p>Every run with its reason and what the account answered: done, waiting for you, or refused with the rule.</p>
      </div>
      {runs.length ? (
        <div className="card rv aprunlist" id="ap-runs" style={{ overflow: "hidden" }}>
          <div className="aprun h">
            <span>When</span>
            <span>Run</span>
            <span>Outcome</span>
          </div>
          {runs.map((r) => (
            <RunRow key={r.id} r={r} account={account} fresh={fresh.has(r.id)} />
          ))}
        </div>
      ) : (
        <div className="card empty-state" id="ap-runs">
          <b>No runs yet</b>
          The first time a strategy is due, its run shows here with its reason and the account&apos;s answer.
        </div>
      )}
    </>
  );
}

function Budget({ agent }: { agent: AgentView }) {
  const c = agent.config!;
  const today = BigInt(Math.floor(Date.now() / 1000 / 86_400));
  const week = (today + 3n) / 7n;
  const d = BigInt(agent.dayIndex) === today ? BigInt(agent.daySpent) : 0n;
  const wk = BigInt(agent.weekIndex) === week ? BigInt(agent.weekSpent) : 0n;
  const pct = (x: bigint, of: string) => (BigInt(of) > 0n ? Math.min(100, Number((x * 1000n) / BigInt(of)) / 10) : 0);
  return (
    <div className="meters">
      <div className="mini">
        Per trade<b>{usdg(c.perTradeUsd)} USDG</b>
      </div>
      <div className="mini">
        Today<b>{usdg(d) + " of " + usdg(c.perDayUsd)}</b>
        <div className="bar">
          <i style={{ ["--w" as string]: pct(d, c.perDayUsd) + "%" }}></i>
        </div>
      </div>
      <div className="mini">
        This week<b>{usdg(wk) + " of " + usdg(c.perWeekUsd)}</b>
        <div className="bar">
          <i style={{ ["--w" as string]: pct(wk, c.perWeekUsd) + "%" }}></i>
        </div>
      </div>
    </div>
  );
}

interface CardProps {
  s: AutopilotStrategy | null;
  can: boolean;
  say?: Say;
  onSave: (params: Record<string, unknown>) => void;
  onFlip: (on: boolean) => void;
}

/** The frame every strategy card shares: its name and switch, a line on what it does, the form, then its next run. */
function StrategyCard({ kind, title, what, s, can, say, next, onFlip, onSave, children }: { kind: Kind; title: string; what: string; s: AutopilotStrategy | null; can: boolean; say?: Say; next: string; onFlip: (on: boolean) => void; onSave: () => void; children: React.ReactNode }) {
  return (
    <div className="card pad rv apcard" id={"ap-" + kind}>
      <div className="aphead">
        <span className="label">{NAMES[kind]}</span>
        <button className="tog" role="switch" aria-checked={!!s?.enabled} aria-label={NAMES[kind] + (s?.enabled ? " on" : " off")} disabled={!can || !s} onClick={() => onFlip(!s?.enabled)}></button>
      </div>
      <h3 className="ct">{title}</h3>
      <p className="cs" style={{ marginBottom: 18 }}>
        {what}
      </p>
      <div className="form">{children}</div>
      <div className="apfoot">
        <div className="apnext">
          <span className="label">Next run</span>
          <span>{!s ? "Not set yet." : !s.enabled ? "Paused." : next}</span>
        </div>
        <button className="btn btn-ink small" disabled={!can} onClick={onSave}>
          {s ? "Save changes" : "Save " + NAMES[kind]}
        </button>
      </div>
      <p className={"stepline " + (say?.kind ?? "")}>{say?.text}</p>
    </div>
  );
}

const nextText = (s: AutopilotStrategy | null, idle: string) => (s?.nextRunAt ? day(s.nextRunAt) + " at " + clock(s.nextRunAt) + " UTC. " : "") + (s?.watch ?? idle);

function DcaCard({ s, can, say, onSave, onFlip }: CardProps) {
  const p = (s?.params ?? {}) as Record<string, unknown>;
  const [token, setToken] = useState(str(p.token, "NVDA"));
  const [amt, setAmt] = useState(str(p.amountUsdg, "50"));
  const [interval, setIntervalKind] = useState(str(p.interval, "weekly"));
  const [weekday, setWeekday] = useState(Number(p.weekday ?? 0));
  const [hour, setHour] = useState(str(p.hour, "14"));
  return (
    <StrategyCard kind="dca" title="Buy on a schedule" what="The same amount of USDG into one token, every day or every week, whatever the price." s={s} can={can} say={say} next={nextText(s, "Waiting for its first look.")} onFlip={onFlip} onSave={() => onSave({ token, amountUsdg: amt, interval, weekday, hour: Number(hour) })}>
      <div className="inline2">
        <div className="field">
          <label htmlFor="dca-token">Token</label>
          <TokenSelect id="dca-token" value={token} onChange={setToken} />
        </div>
        <Num id="dca-amount" label="Amount" value={amt} onChange={setAmt} unit="USDG" />
      </div>
      <div className="inline2">
        <div className="field">
          <span className="lbl">How often</span>
          <div className="days" style={{ gridTemplateColumns: "repeat(2,1fr)" }}>
            {["daily", "weekly"].map((v) => (
              <button key={v} type="button" aria-pressed={interval === v} onClick={() => setIntervalKind(v)}>
                {v === "daily" ? "Daily" : "Weekly"}
              </button>
            ))}
          </div>
        </div>
        <Num id="dca-hour" label="Hour" value={hour} onChange={setHour} unit="UTC" />
      </div>
      <div className="field">
        <span className="lbl">Day of the week</span>
        <div className="days" style={{ opacity: interval === "weekly" ? 1 : 0.45 }}>
          {DAYS.map((d, i) => (
            <button key={d} type="button" disabled={interval !== "weekly"} aria-pressed={interval === "weekly" && weekday === i} onClick={() => setWeekday(i)}>
              {d}
            </button>
          ))}
        </div>
      </div>
    </StrategyCard>
  );
}

function DipCard({ s, can, say, onSave, onFlip }: CardProps) {
  const p = (s?.params ?? {}) as Record<string, unknown>;
  const [token, setToken] = useState(str(p.token, "NVDA"));
  const [drop, setDrop] = useState(str(p.dropPct, "8"));
  const [look, setLook] = useState(str(p.lookbackDays, "7"));
  const [amt, setAmt] = useState(str(p.amountUsdg, "50"));
  const [cool, setCool] = useState(str(p.cooldownHours, "24"));
  return (
    <StrategyCard kind="dip" title="Buy when it drops" what="A buy when the token trades a set share under its high of the last days. Then it rests before it may buy again." s={s} can={can} say={say} next={nextText(s, "Waiting for its first look.")} onFlip={onFlip} onSave={() => onSave({ token, dropPct: Number(drop), lookbackDays: Number(look), amountUsdg: amt, cooldownHours: Number(cool) })}>
      <div className="inline2">
        <div className="field">
          <label htmlFor="dip-token">Token</label>
          <TokenSelect id="dip-token" value={token} onChange={setToken} />
        </div>
        <Num id="dip-amount" label="Amount" value={amt} onChange={setAmt} unit="USDG" />
      </div>
      <div className="inline2">
        <Num id="dip-drop" label="Drop from the high" value={drop} onChange={setDrop} unit="%" />
        <Num id="dip-look" label="High of the last" value={look} onChange={setLook} unit="days" />
      </div>
      <Num id="dip-cool" label="Rest after a buy" value={cool} onChange={setCool} unit="hours" />
    </StrategyCard>
  );
}

function ExitCard({ s, can, say, onSave, onFlip }: CardProps) {
  const saved = (((s?.params ?? {}) as { rules?: { token: string; takeProfitPct: number | null; stopLossPct: number | null }[] }).rules ?? []).map((r) => ({ token: r.token, tp: str(r.takeProfitPct), sl: str(r.stopLossPct) }));
  const [rows, setRows] = useState([...saved, { token: saved.length ? "" : "NVDA", tp: saved.length ? "" : "20", sl: saved.length ? "" : "10" }, { token: "", tp: "", sl: "" }, { token: "", tp: "", sl: "" }].slice(0, 3));
  const put = (i: number, k: "token" | "tp" | "sl", v: string) => setRows((r) => r.map((x, n) => (n === i ? { ...x, [k]: v } : x)));
  return (
    <StrategyCard
      kind="exit"
      title="Sell at a gain or a loss"
      what="For a token the account holds: sell the position to USDG when it is up or down a set share against its average cost."
      s={s}
      can={can}
      say={say}
      next={s?.watch ?? "Waiting for its first look."}
      onFlip={onFlip}
      onSave={() => onSave({ rules: rows.filter((r) => r.token).map((r) => ({ token: r.token, takeProfitPct: r.tp ? Number(r.tp) : null, stopLossPct: r.sl ? Number(r.sl) : null })) })}
    >
      {rows.map((r, i) => (
        <div className="inline" key={i}>
          <div className="field">
            <label htmlFor={"exit-token-" + i}>{i === 0 ? "Token" : "And"}</label>
            <TokenSelect id={"exit-token-" + i} value={r.token} onChange={(v) => put(i, "token", v)} none />
          </div>
          <Num id={"exit-tp-" + i} label="Take profit" value={r.tp} onChange={(v) => put(i, "tp", v)} unit="%" />
          <Num id={"exit-sl-" + i} label="Stop loss" value={r.sl} onChange={(v) => put(i, "sl", v)} unit="%" />
        </div>
      ))}
    </StrategyCard>
  );
}

function RebalanceCard({ s, can, say, onSave, onFlip }: CardProps) {
  const p = (s?.params ?? {}) as { targets?: { token: string; pct: number }[]; driftPct?: number };
  const saved = (p.targets ?? []).map((t) => ({ token: t.token, pct: String(t.pct) }));
  const [rows, setRows] = useState([...(saved.length ? saved : [{ token: "NVDA", pct: "40" }, { token: "ETH", pct: "20" }]), { token: "", pct: "" }, { token: "", pct: "" }, { token: "", pct: "" }].slice(0, 3));
  const [drift, setDrift] = useState(str(p.driftPct, "5"));
  const put = (i: number, k: "token" | "pct", v: string) => setRows((r) => r.map((x, n) => (n === i ? { ...x, [k]: v } : x)));
  const used = rows.filter((r) => r.token).reduce((n, r) => n + (Number(r.pct) || 0), 0);
  return (
    <StrategyCard kind="rebalance" title="Keep a mix" what="Up to three tokens at their share, the rest in USDG. When one drifts too far, it trades back to the mix." s={s} can={can} say={say} next={s?.watch ?? "Waiting for its first look."} onFlip={onFlip} onSave={() => onSave({ targets: rows.filter((r) => r.token).map((r) => ({ token: r.token, pct: Number(r.pct) })), driftPct: Number(drift) })}>
      {rows.map((r, i) => (
        <div className="inline2" key={i}>
          <div className="field">
            <label htmlFor={"reb-token-" + i}>{i === 0 ? "Token" : "And"}</label>
            <TokenSelect id={"reb-token-" + i} value={r.token} onChange={(v) => put(i, "token", v)} none />
          </div>
          <Num id={"reb-pct-" + i} label="Share" value={r.pct} onChange={(v) => put(i, "pct", v)} unit="%" />
        </div>
      ))}
      <div className="inline2">
        <div className="field">
          <span className="lbl">USDG, the rest</span>
          <div className="keybox" style={{ padding: "13px 14px" }}>
            {Math.max(0, 100 - used)}%
          </div>
        </div>
        <Num id="reb-drift" label="Trade past a drift of" value={drift} onChange={setDrift} unit="points" />
      </div>
    </StrategyCard>
  );
}

function RunRow({ r, account, fresh }: { r: AutopilotRun; account: string; fresh: boolean }) {
  const waiting = r.status === "queued" && (r.queueStatus === "waiting" || !r.queueStatus);
  const label =
    r.status === "done" ? "Done" : r.status === "pending" ? "Sending" : r.status === "refused" ? "Refused" : waiting ? "Waiting for approval" : r.queueStatus === "approved" ? "Approved" : r.queueStatus === "declined" ? "Declined" : "Expired";
  const tone = r.status === "refused" || waiting ? " red" : r.status === "pending" ? " ink" : "";
  const tag = (
    <span className={"tag" + tone}>
      <i></i>
      {label}
    </span>
  );
  return (
    <div className={"aprun" + (fresh ? " new" : "")}>
      <span className="t">{day(r.at) + " " + clock(r.at)}</span>
      <span className="what">
        <b>{NAMES[r.kind]}</b>
        <q>{r.reason}</q>
        {r.status === "refused" && (
          <small>
            {(r.rule ? "Rule " + r.rule + ". " : "") + (r.detail ?? "") + (r.seen > 1 ? " Seen " + r.seen + " times." : "")}
          </small>
        )}
        {waiting && <small>Over a limit. It waits in your approvals until you answer.</small>}
      </span>
      <span className="out">
        {waiting ? (
          <a href={"/app/approvals?account=" + account + "&id=" + r.queueId}>{tag}</a>
        ) : r.tx ? (
          <a href={txLink(r.tx)} target="_blank" rel="noopener noreferrer">
            {tag}
          </a>
        ) : (
          tag
        )}
      </span>
    </div>
  );
}
