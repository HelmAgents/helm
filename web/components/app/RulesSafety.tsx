"use client";
// Phase 50: the owner's controls. Freeze and unfreeze, withdraw (to the owner, the only destination there is), the
// emergency withdraw, the rules, the guardian, custom tokens, and deposits. Every button is one wallet transaction;
// the account contract checks it is the owner asking.
import { useRouter } from "next/navigation";
import { refreshAfterTx } from "@/lib/refresh";
import { useState } from "react";
import { KNOWN_TOKENS, parseUnits, type Rules } from "@helmprotocol/sdk";
import { useWallet, WalletButton } from "../Wallet";
import { injected, sendAll } from "@/lib/chain";
import { depositEthTx, depositTokenTxs, emergencyTx, freezeTx, setGuardianTx, setRulesTx, setTokenTx, unfreezeTx, withdrawTx } from "@/lib/tx";
import { RulesForm, presetOf, rulesProblem, type PresetKey } from "./RulesForm";
import { amount, shortAddr } from "@/lib/format";
import type { Balance } from "@/lib/types";

const FROZEN = ["", "you froze it", "the guardian froze it", "it lost more than its loss limit", "its agents traded too fast"];
const NATIVE = "0x0000000000000000000000000000000000000000";

export function RulesSafety({ account, owner, guardian, frozen, frozenReason, rules, balances }: { account: string; owner: string; guardian: string | null; frozen: boolean; frozenReason: number; rules: Rules; balances: Balance[] }) {
  const w = useWallet();
  const isOwner = !!w.address && w.address.toLowerCase() === owner;
  const [r, setR] = useState<Rules>(rules);
  const [preset, setPreset] = useState<PresetKey>(presetOf(rules));
  const [g, setG] = useState(guardian ?? "");
  const [wToken, setWToken] = useState(balances[0]?.token ?? NATIVE);
  const [wAmt, setWAmt] = useState("");
  const [dToken, setDToken] = useState(NATIVE);
  const [dAmt, setDAmt] = useState("");
  const [custom, setCustom] = useState("");
  const [check, setCheck] = useState<{ symbol: string; fake: boolean; why: string | null } | null>(null);
  const [step, setStep] = useState<{ where: string; text: string; kind: "" | "err" | "ok" }>({ where: "", text: "", kind: "" });
  const A = account as `0x${string}`;

  const router = useRouter();
  async function run(where: string, txs: Parameters<typeof sendAll>[2], done: string) {
    const p = injected();
    if (!p || !w.address) return;
    try {
      await sendAll(p, w.address, txs, (s) => setStep({ where, text: s, kind: "" }));
      refreshAfterTx(router);
      setStep({ where, text: done, kind: "ok" });
    } catch (e) {
      setStep({ where, text: (e as Error).message, kind: "err" });
    }
  }
  const say = (where: string) => (step.where === where ? <p className={"stepline " + step.kind}>{step.text}</p> : <p className="stepline"></p>);
  const gate = (node: React.ReactNode) => (isOwner ? node : w.address ? <p className="stepline err">Only the owner {shortAddr(owner)} can do this.</p> : <WalletButton className="btn btn-ink small" />);
  const wb = balances.find((b) => b.token === wToken);
  const dk = dToken === NATIVE ? { symbol: "ETH", decimals: 18 } : KNOWN_TOKENS.find((k) => k.token === dToken)!;

  return (
    <>
      <div className="grid2 eq">
        <div className={"card pad danger rv"}>
          <span className="label">Freeze</span>
          <h3 className="ct">{frozen ? "Frozen: " + FROZEN[frozenReason] : "Every agent can trade"}</h3>
          <p className="cs">{frozen ? "No agent can trade and no approval can run until you unfreeze. Withdrawals keep working." : "One tap stops every agent at once. Withdrawals keep working while frozen."}</p>
          <div className="cta" style={{ marginTop: 18 }}>
            {gate(
              frozen ? (
                <button className="btn btn-line" onClick={() => run("freeze", [unfreezeTx(A)], "Unfrozen. Agents can trade again.")}>
                  Unfreeze
                </button>
              ) : (
                <button className="btn red" onClick={() => run("freeze", [freezeTx(A)], "Frozen. No agent can trade.")}>
                  Freeze account
                </button>
              ),
            )}
          </div>
          {say("freeze")}
        </div>
        <div className="card pad danger rv" style={{ ["--d" as string]: ".1s" }}>
          <span className="label">Emergency withdraw</span>
          <h3 className="ct">Everything back to you, now</h3>
          <p className="cs">All ETH and every token the account holds, to {shortAddr(owner)}. Works frozen or not, reads no price, calls no pool.</p>
          <div className="cta" style={{ marginTop: 18 }}>
            {gate(
              <button className="btn btn-line" onClick={() => run("emergency", [emergencyTx(A, balances.filter((b) => b.token !== NATIVE).map((b) => b.token as `0x${string}`))], "Everything is on its way to your wallet.")}>
                Withdraw everything
              </button>,
            )}
          </div>
          {say("emergency")}
        </div>
      </div>

      <div className="grid2" style={{ marginTop: 22 }}>
        <div className="card pad rv">
          <span className="label">Withdraw</span>
          <h3 className="ct">To your wallet, any time</h3>
          <div className="form" style={{ marginTop: 12 }}>
            <div className="inline2">
              <select className="select" value={wToken} onChange={(e) => setWToken(e.target.value)} aria-label="Token">
                {balances.map((b) => (
                  <option key={b.token} value={b.token}>
                    {b.symbol} · {amount(b.balance, b.decimals, 4)}
                  </option>
                ))}
                {!balances.length && <option value={NATIVE}>ETH · 0</option>}
              </select>
              <div className="unit">
                <input className="input" inputMode="decimal" placeholder="Amount" value={wAmt} onChange={(e) => setWAmt(e.target.value)} />
                <span>{wb?.symbol ?? "ETH"}</span>
              </div>
            </div>
            {gate(
              <button
                className="btn btn-ink"
                disabled={!wAmt}
                onClick={() => {
                  try {
                    run("withdraw", [withdrawTx(A, wToken as `0x${string}`, parseUnits(wAmt, wb?.decimals ?? 18))], "Sent to your wallet.");
                  } catch {
                    setStep({ where: "withdraw", text: "That is not an amount.", kind: "err" });
                  }
                }}
              >
                Withdraw
              </button>,
            )}
            {say("withdraw")}
          </div>
        </div>
        <div className="card pad rv" style={{ ["--d" as string]: ".1s" }}>
          <span className="label">Deposit</span>
          <h3 className="ct">Add money for the agents</h3>
          <div className="form" style={{ marginTop: 12 }}>
            <div className="inline2">
              <select className="select" value={dToken} onChange={(e) => setDToken(e.target.value)} aria-label="Token">
                <option value={NATIVE}>ETH</option>
                {KNOWN_TOKENS.filter((k) => k.symbol !== "WETH").map((k) => (
                  <option key={k.token} value={k.token}>
                    {k.symbol}
                  </option>
                ))}
              </select>
              <div className="unit">
                <input className="input" inputMode="decimal" placeholder="Amount" value={dAmt} onChange={(e) => setDAmt(e.target.value)} />
                <span>{dk.symbol}</span>
              </div>
            </div>
            {w.address ? (
              <button
                className="btn btn-ink"
                disabled={!dAmt}
                onClick={() => {
                  try {
                    const v = parseUnits(dAmt, dk.decimals);
                    run("deposit", dToken === NATIVE ? [depositEthTx(A, v)] : depositTokenTxs(A, dToken as `0x${string}`, v, dk.symbol), "Deposited.");
                  } catch {
                    setStep({ where: "deposit", text: "That is not an amount.", kind: "err" });
                  }
                }}
              >
                Deposit
              </button>
            ) : (
              <WalletButton className="btn btn-ink small" />
            )}
            {say("deposit")}
          </div>
        </div>
      </div>

      <div className="section-title">
        <h2>The rules</h2>
        <p>Saved on chain in one transaction. Agents are held to the new rules from the next trade.</p>
      </div>
      <div className="grid-7-5">
        <div className="card pad rv">
          <RulesForm value={r} preset={preset} onChange={(x, k) => (setR(x), setPreset(k))} />
          <div className="form" style={{ marginTop: 18 }}>
            {gate(
              <button className="btn btn-ink" disabled={!!rulesProblem(r)} onClick={() => run("rules", [setRulesTx(A, r)], "The new rules are on chain.")}>
                Save the rules
              </button>,
            )}
            <p className={"stepline " + (rulesProblem(r) ? "err" : step.where === "rules" ? step.kind : "")}>{rulesProblem(r) ?? (step.where === "rules" ? step.text : "")}</p>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <div className="card pad rv">
            <span className="label">Guardian</span>
            <h3 className="ct">{guardian ? shortAddr(guardian) : "No guardian set"}</h3>
            <p className="cs">A second wallet that can freeze the account. It can never move a token or change a rule.</p>
            <div className="form" style={{ marginTop: 14 }}>
              <input className="input mono" placeholder="0x... (empty removes it)" value={g} onChange={(e) => setG(e.target.value)} />
              {gate(
                <button className="btn btn-line" disabled={!!g && !/^0x[0-9a-fA-F]{40}$/.test(g.trim())} onClick={() => run("guardian", [setGuardianTx(A, g.trim())], g.trim() ? "Guardian set." : "Guardian removed.")}>
                  {g.trim() ? "Set the guardian" : "Remove the guardian"}
                </button>,
              )}
              {say("guardian")}
            </div>
          </div>
          <div className="card pad rv">
            <span className="label">Custom tokens</span>
            <h3 className="ct">Add a token by address</h3>
            <p className="cs">Checked first: a token copying a real stock token&apos;s symbol is refused by the contract too.</p>
            <div className="form" style={{ marginTop: 14 }}>
              <input
                className="input mono"
                placeholder="0x..."
                value={custom}
                onChange={async (e) => {
                  const v = e.target.value.trim();
                  setCustom(v);
                  setCheck(null);
                  if (/^0x[0-9a-fA-F]{40}$/.test(v)) {
                    try {
                      const j = (await (await fetch("/api/engine/check-token?token=" + v)).json()) as { symbol: string; fakeOnChain: boolean; lookalike: { imitates: string; reason: string } | null };
                      setCheck({ symbol: j.symbol, fake: j.fakeOnChain || !!j.lookalike, why: j.lookalike ? "looks like " + j.lookalike.imitates + ": " + j.lookalike.reason : j.fakeOnChain ? "copies a stock token's symbol" : null });
                    } catch {}
                  }
                }}
              />
              {check && <p className={"stepline " + (check.fake ? "err" : "ok")}>{check.symbol ? check.symbol + ": " : ""}{check.fake ? "refused, " + check.why : "no look-alike found"}</p>}
              {gate(
                <button className="btn btn-line" disabled={!check || check.fake} onClick={() => run("token", [setTokenTx(A, custom as `0x${string}`, true)], "Listed. Agents may trade it now (the sell check still runs on every buy).")}>
                  List the token
                </button>,
              )}
              {say("token")}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
