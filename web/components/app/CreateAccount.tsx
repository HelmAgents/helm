"use client";
// Phase 45 and 46: an account in under a minute. Connect, pick a preset (or write every rule), add a guardian and a
// first deposit if you like, and sign one transaction. The clock on the right counts it.
import Link from "next/link";
import { useEffect, useState } from "react";
import { decodeEventLog } from "viem";
import { HelmFactoryAbi, PRESETS, PRESET_IDS, parseUnits, type Rules } from "@helmprotocol/sdk";
import { useWallet, WalletButton } from "../Wallet";
import { injected, sendAll, receipt, addressLink } from "@/lib/chain";
import { createTx, saltFor } from "@/lib/tx";
import { RulesForm, rulesProblem, type PresetKey } from "./RulesForm";
import { shortAddr } from "@/lib/format";

/** Prefilled guardian: Helm's own watch wallet. A guardian can only freeze; the owner can change or remove it. */
const HELM_GUARDIAN = "0x9b14fe410D71A05b43634cdC05EC942acdf33183";

export function CreateAccount({ factory }: { factory: string | null }) {
  const w = useWallet();
  const [preset, setPreset] = useState<PresetKey>("normal");
  const [rules, setRules] = useState<Rules>(PRESETS.normal);
  const [guardian, setGuardian] = useState(HELM_GUARDIAN);
  const [deposit, setDeposit] = useState("");
  const [step, setStep] = useState<{ text: string; kind: "" | "err" | "ok" }>({ text: "", kind: "" });
  const [made, setMade] = useState<string | null>(null);
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [doneIn, setDoneIn] = useState<number | null>(null);
  useEffect(() => {
    if (doneIn !== null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [doneIn]);

  const problem = rulesProblem(rules) ?? (guardian && !/^0x[0-9a-fA-F]{40}$/.test(guardian.trim()) ? "The guardian must be a wallet address." : guardian && w.address && guardian.trim().toLowerCase() === w.address.toLowerCase() ? "The guardian has to be a different wallet from yours." : null);
  let depositWei = 0n;
  let depositBad = false;
  try {
    depositWei = deposit.trim() ? parseUnits(deposit, 18) : 0n;
  } catch {
    depositBad = true;
  }

  async function create() {
    const p = injected();
    if (!p || !w.address || !factory) return;
    try {
      const tx = createTx(factory as `0x${string}`, preset === "custom" ? null : PRESET_IDS[preset], rules, guardian.trim() || null, saltFor(w.address), depositWei);
      const [hash] = await sendAll(p, w.address, [tx], (s) => setStep({ text: s, kind: "" }));
      const r = await receipt(p, hash!);
      for (const l of r?.logs ?? []) {
        try {
          const ev = decodeEventLog({ abi: HelmFactoryAbi, data: l.data, topics: l.topics as never }) as { eventName: string; args: { account: string } };
          if (ev.eventName === "AccountCreated") {
            setMade(ev.args.account.toLowerCase());
            break;
          }
        } catch {}
      }
      setDoneIn(Math.round((Date.now() - started) / 1000));
      setStep({ text: "Your account is live on Robinhood Chain.", kind: "ok" });
    } catch (e) {
      setStep({ text: (e as Error).message || "The wallet did not send it.", kind: "err" });
    }
  }

  const secs = doneIn ?? Math.round((now - started) / 1000);
  return (
    <div className="grid-7-5">
      <div className="card pad">
        <span className="label">Step 1 of 1</span>
        <h3 className="ct">The rules your agents will live by</h3>
        <p className="cs" style={{ marginBottom: 18 }}>
          Start from a preset or set every number. You can change all of it later, and nothing an agent does can.
        </p>
        <RulesForm value={rules} preset={preset} onChange={(r, k) => (setRules(r), setPreset(k))} />
        <div className="inline2" style={{ marginTop: 18 }}>
          <div className="field">
            <label htmlFor="guardian">Guardian wallet (optional)</label>
            <input id="guardian" className="input mono" placeholder="0x... a second wallet of yours, or leave empty" value={guardian} onChange={(e) => setGuardian(e.target.value)} />
            <small>Helm's watch wallet by default. It can freeze the account, nothing else. Change it to your own wallet or clear it.</small>
          </div>
          <div className="field">
            <label htmlFor="deposit">First deposit (optional)</label>
            <div className="unit">
              <input id="deposit" className="input" inputMode="decimal" placeholder="0.1" value={deposit} onChange={(e) => setDeposit(e.target.value)} />
              <span>ETH</span>
            </div>
            <small>Sent with the same transaction. Tokens can be deposited after.</small>
          </div>
        </div>
      </div>
      <div className="card pad summary">
        <span className="label">Create</span>
        <div className="timer" style={{ margin: "10px 0 14px" }}>
          <b>{secs}s</b>
          {doneIn !== null ? "from opening this page to a live account" : "since you opened this page"}
        </div>
        {!factory && (
          <div className="notice info">
            <span className="flag"></span>
            <div>Helm&apos;s contracts are not on Robinhood Chain yet. This button works from the day they are.</div>
          </div>
        )}
        {made ? (
          <>
            <div className="pcard">
              <div>
                <span>Your account</span>
                <b>
                  <a href={addressLink(made)} target="_blank" rel="noopener noreferrer">
                    {shortAddr(made)} ↗
                  </a>
                </b>
              </div>
              <div>
                <span>Owner</span>
                <b>{shortAddr(w.address)}</b>
              </div>
            </div>
            <div className="cta" style={{ marginTop: 18 }}>
              <Link className="btn btn-ink wide" href={"/app/agents?account=" + made}>
                Connect your first agent
              </Link>
            </div>
          </>
        ) : (
          <>
            <div className="pcard">
              <div>
                <span>Owner</span>
                <b>{w.address ? shortAddr(w.address) : "your wallet"}</b>
              </div>
              <div>
                <span>Rules</span>
                <b>{preset[0]!.toUpperCase() + preset.slice(1)}</b>
              </div>
              <div>
                <span>Guardian</span>
                <b>{guardian.trim() ? shortAddr(guardian.trim()) : "none"}</b>
              </div>
              <div>
                <span>First deposit</span>
                <b>{depositWei > 0n ? deposit + " ETH" : "none"}</b>
              </div>
              <div>
                <span>Money can go</span>
                <b>back to you only</b>
              </div>
            </div>
            <div className="form" style={{ marginTop: 18 }}>
              {!w.address ? (
                <WalletButton className="btn btn-ink wide" />
              ) : (
                <button className="btn red wide" disabled={!factory || !!problem || depositBad} onClick={create}>
                  Create account
                </button>
              )}
              <p className={"stepline " + step.kind}>{problem || (depositBad ? "The deposit is not an amount." : step.text) || w.error}</p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
