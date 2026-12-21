"use client";
// Phase 47: connect an agent. The key is made here, in this browser, shown once and never sent anywhere: only its
// address goes on chain, with the agent's own budget, expiry and token list. Then the setup for the AI it goes into,
// with the key already filled in. The list shows every agent's budget use and lets the owner revoke one at once.
import { useRouter } from "next/navigation";
import { refreshAfterTx } from "@/lib/refresh";
import { useMemo, useState } from "react";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { KNOWN_TOKENS, parseUnits, type Rules } from "@helmprotocol/sdk";
import { useWallet, WalletButton } from "../Wallet";
import { injected, sendAll } from "@/lib/chain";
import { addAgentTx, removeAgentTx } from "@/lib/tx";
import { MAKERS, Mark, makerIcon } from "../Icons";
import { setups } from "./setup";
import { shortAddr, usdg, when, day } from "@/lib/format";
import type { AgentView } from "@/lib/types";

const USD = 1_000_000n;
const EXPIRY = [
  { label: "7 days", s: 7 * 86_400 },
  { label: "30 days", s: 30 * 86_400 },
  { label: "90 days", s: 90 * 86_400 },
  { label: "Never", s: 0 },
];

export function AgentsPanel({ account, owner, rules, agents, engine }: { account: string; owner: string; rules: Rules; agents: AgentView[]; engine: string }) {
  const w = useWallet();
  const isOwner = !!w.address && w.address.toLowerCase() === owner;
  const [maker, setMaker] = useState<string>("claude");
  const [label, setLabel] = useState("Claude");
  const [perTrade, setPerTrade] = useState((rules.perTradeUsd / USD).toString());
  const [perDay, setPerDay] = useState((rules.perDayUsd / USD).toString());
  const [perWeek, setPerWeek] = useState((rules.perWeekUsd / USD).toString());
  const [expiry, setExpiry] = useState(EXPIRY[1]!.s);
  const [only, setOnly] = useState<string[] | null>(null);
  const [gas, setGas] = useState("0.0005");
  const [key, setKey] = useState<`0x${string}` | null>(null);
  const [added, setAdded] = useState(false);
  const [tab, setTab] = useState("claude");
  const [step, setStep] = useState<{ text: string; kind: "" | "err" | "ok" }>({ text: "", kind: "" });
  const address = useMemo(() => (key ? privateKeyToAccount(key).address.toLowerCase() : null), [key]);
  const stocks = KNOWN_TOKENS.filter((t) => t.kind === "stock").slice(0, 12);

  const router = useRouter();
  async function add() {
    const p = injected();
    if (!p || !w.address || !key || !address) return;
    try {
      const big = (s: string) => BigInt(s.replace(/\D/g, "") || "0") * USD;
      const now = Math.floor(Date.now() / 1000);
      const tx = addAgentTx(
        account as `0x${string}`,
        address as `0x${string}`,
        { perTradeUsd: big(perTrade), perDayUsd: big(perDay), perWeekUsd: big(perWeek), expiresAt: BigInt(expiry ? now + expiry : 0), allTokens: only === null, label: label.trim() || "Agent" },
        (only ?? []).map((s) => KNOWN_TOKENS.find((k) => k.symbol === s)!.token),
        parseUnits(gas || "0", 18),
      );
      await sendAll(p, w.address, [tx], (s) => setStep({ text: s, kind: "" }));
      refreshAfterTx(router);
      setAdded(true);
      setStep({ text: label + " can trade now, inside your rules.", kind: "ok" });
    } catch (e) {
      setStep({ text: (e as Error).message, kind: "err" });
    }
  }

  async function revoke(k: string) {
    const p = injected();
    if (!p || !w.address) return;
    try {
      await sendAll(p, w.address, [removeAgentTx(account as `0x${string}`, k as `0x${string}`)], (s) => setStep({ text: s, kind: "" }));
      refreshAfterTx(router);
      setStep({ text: "Revoked. That key can no longer trade.", kind: "ok" });
    } catch (e) {
      setStep({ text: (e as Error).message, kind: "err" });
    }
  }

  const today = BigInt(Math.floor(Date.now() / 1000 / 86_400));
  const week = (today + 3n) / 7n;
  const s = key ? setups({ account, key, engine }) : [];
  const sel = s.find((x) => x.id === tab) ?? s[0];

  return (
    <>
      <div className="grid2">
        {agents.map((g) => {
          const c = g.config;
          const d = BigInt(g.dayIndex) === today ? BigInt(g.daySpent) : 0n;
          const wk = BigInt(g.weekIndex) === week ? BigInt(g.weekSpent) : 0n;
          const pct = (x: bigint, of: string) => (BigInt(of) > 0n ? Number((x * 1000n) / BigInt(of)) / 10 : 0);
          const exp = c ? Number(c.expiresAt) : 0;
          return (
            <div className="card agent-card rv" key={g.key}>
              <span className="av">
                <Mark id={makerIcon(g.label)} />
              </span>
              <b>{g.label}</b>
              <span className={"tag" + (g.active ? "" : " red")}>
                <i></i>
                {g.active ? (exp && exp * 1000 < Date.now() ? "Expired" : "Trading") : "Revoked"}
              </span>
              <small>
                key {shortAddr(g.key)} · {exp ? "expires " + day(exp) : "no expiry"} · {g.lastTradeAt ? "last trade " + when(g.lastTradeAt) : "no trades yet"}
              </small>
              {c && (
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
              )}
              <div className="foot2">
                <span className="muted">{c?.allTokens ? "Every token on the account's list" : "Its own token list"}</span>
                {g.active && isOwner && (
                  <button className="btn btn-line small" onClick={() => revoke(g.key)}>
                    Revoke now
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {!agents.length && (
          <div className="card empty-state">
            <b>No agent on this account yet</b>
            Connect one below. It gets a key that can only ask this account for a swap.
          </div>
        )}
      </div>

      <div className="section-title">
        <h2>Connect an agent</h2>
        <p>The key is made in this browser and shown once. Only its address goes on chain.</p>
      </div>
      <div className="grid-7-5">
        <div className="card pad">
          <span className="label">Who it is</span>
          <div className="checks" style={{ margin: "12px 0 18px" }}>
            {[...MAKERS.map((m) => ({ id: m.id, name: m.name })), { id: "bot", name: "Own bot" }].map((m) => (
              <label key={m.id} style={{ borderColor: maker === m.id ? "var(--ink)" : undefined }}>
                <input
                  type="radio"
                  name="maker"
                  checked={maker === m.id}
                  onChange={() => {
                    setMaker(m.id);
                    setLabel(m.name);
                    setTab(m.id === "bot" ? "bot" : m.id);
                  }}
                />
                {m.name}
              </label>
            ))}
          </div>
          <div className="form">
            <div className="field">
              <label htmlFor="label">Name it</label>
              <input id="label" className="input" maxLength={31} value={label} onChange={(e) => setLabel(e.target.value)} />
            </div>
            <div className="inline">
              {(
                [
                  ["Per trade", perTrade, setPerTrade],
                  ["Per day", perDay, setPerDay],
                  ["Per week", perWeek, setPerWeek],
                ] as const
              ).map(([l, v, f]) => (
                <div className="field" key={l}>
                  <label>{l}</label>
                  <div className="unit">
                    <input className="input" inputMode="numeric" value={v} onChange={(e) => f(e.target.value)} />
                    <span>USDG</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="inline2">
              <div className="field">
                <span className="lbl">Key expires</span>
                <div className="days" style={{ gridTemplateColumns: "repeat(4,1fr)" }}>
                  {EXPIRY.map((e) => (
                    <button key={e.label} type="button" aria-pressed={expiry === e.s} onClick={() => setExpiry(e.s)}>
                      {e.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <label htmlFor="gas">Gas for the key</label>
                <div className="unit">
                  <input id="gas" className="input" inputMode="decimal" value={gas} onChange={(e) => setGas(e.target.value)} />
                  <span>ETH</span>
                </div>
                <small>From your wallet, in the same transaction. A trade costs about 0.00001 ETH.</small>
              </div>
            </div>
            <div className="field">
              <span className="lbl">Tokens it may buy</span>
              <div className="checks">
                <label>
                  <input type="checkbox" checked={only === null} onChange={(e) => setOnly(e.target.checked ? null : ["NVDA", "SPY"])} />
                  Everything on the account&apos;s list
                </label>
                {only !== null &&
                  stocks.map((t) => (
                    <label key={t.symbol}>
                      <input type="checkbox" checked={only.includes(t.symbol)} onChange={(e) => setOnly(e.target.checked ? [...only, t.symbol] : only.filter((x) => x !== t.symbol))} />
                      {t.symbol}
                    </label>
                  ))}
              </div>
              <small>ETH and USDG are always allowed.</small>
            </div>
          </div>
        </div>
        <div className="card pad">
          <span className="label">The agent key</span>
          {!key ? (
            <>
              <h3 className="ct">Make a key for {label || "the agent"}</h3>
              <p className="cs" style={{ marginBottom: 16 }}>
                This key can only ask your account for a swap, inside the limits on the left. It can never withdraw, change a rule or approve its own
                trade.
              </p>
              <button className="btn btn-ink wide" onClick={() => setKey(generatePrivateKey())}>
                Make the key
              </button>
            </>
          ) : (
            <>
              <h3 className="ct">{added ? label + " is on board" : "Add it to the account"}</h3>
              <div className="keybox" style={{ margin: "10px 0" }}>
                {address}
              </div>
              <p className="cs">The private key is in the setup below. Copy it now: it is not kept anywhere.</p>
              {!added && (
                <div className="form" style={{ marginTop: 14 }}>
                  {!w.address ? (
                    <WalletButton className="btn btn-ink wide" />
                  ) : !isOwner ? (
                    <p className="stepline err">Only the owner {shortAddr(owner)} can add an agent.</p>
                  ) : (
                    <button className="btn red wide" onClick={add}>
                      Add {label || "the agent"} on chain
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          <p className={"stepline " + step.kind}>{step.text}</p>
        </div>
      </div>

      {key && sel && (
        <div className="card rv" style={{ marginTop: 22, overflow: "hidden" }}>
          <div className="tabs" role="tablist" style={{ padding: "0 14px" }}>
            {s.map((x) => (
              <button key={x.id} role="tab" aria-selected={sel.id === x.id} onClick={() => setTab(x.id)}>
                <Mark id={x.id === "claude-code" ? "claude" : x.id} />
                {x.name}
              </button>
            ))}
          </div>
          <p className="cs" style={{ padding: "16px 22px" }}>
            {sel.where}
          </p>
          <div className="codeblk">
            <button className="copy" onClick={() => navigator.clipboard?.writeText(sel.code)}>
              Copy
            </button>
            <pre>{sel.code}</pre>
          </div>
        </div>
      )}
    </>
  );
}
