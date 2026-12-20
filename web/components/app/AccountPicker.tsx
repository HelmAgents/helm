"use client";
// No account in the address: the wallet says which accounts it owns (the engine indexes the factory), and the visitor
// opens one or makes a new one. An account address pasted in works without a wallet (read only).
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useWallet, WalletButton } from "../Wallet";
import { shortAddr, day } from "@/lib/format";

interface Row {
  address: string;
  preset: number;
  createdAt: number;
  frozen: number;
}

const PRESET = ["Careful", "Normal", "Degen"];

export function AccountPicker({ target = "/app" }: { target?: string }) {
  const w = useWallet();
  const router = useRouter();
  const [rows, setRows] = useState<{ owner: string; list: Row[] } | null>(null);
  const [paste, setPaste] = useState("");
  useEffect(() => {
    if (!w.address) return;
    const owner = w.address.toLowerCase();
    fetch("/api/engine/accounts?owner=" + owner)
      .then((r) => r.json())
      .then((j: { accounts: Row[] }) => setRows({ owner, list: j.accounts ?? [] }))
      .catch(() => setRows({ owner, list: [] }));
  }, [w.address]);
  const mine = rows && w.address && rows.owner === w.address.toLowerCase() ? rows.list : null;
  return (
    <div className="grid-7-5">
      <div className="card pad">
        <span className="label">Your accounts</span>
        <h3 className="ct">{w.address ? (mine && mine.length ? "Pick the account to open" : mine ? "This wallet has no Helm account yet" : "Reading the chain") : "Connect the wallet that owns the account"}</h3>
        <p className="cs">Helm reads which accounts a wallet owns straight from the factory. Nothing is signed to look.</p>
        <div className="acards" style={{ marginTop: 20 }}>
          {mine?.map((a) => (
            <Link key={a.address} className="card acard" href={target + "?account=" + a.address}>
              <div className="acard-top">
                <span className="mono">{shortAddr(a.address)}</span>
                <span className={"tag" + (a.frozen ? " red" : "")}>
                  <i></i>
                  {a.frozen ? "Frozen" : "Open"}
                </span>
              </div>
              <div className="row">
                <span>{PRESET[a.preset] ?? "Custom"} rules</span>
                <span>since {day(a.createdAt)}</span>
              </div>
            </Link>
          ))}
        </div>
        <div className="cta" style={{ marginTop: 22 }}>
          {!w.address && <WalletButton className="btn btn-ink" />}
          <Link className={w.address ? "btn btn-ink" : "btn btn-line"} href="/app/create">
            Create an account
          </Link>
        </div>
        {w.error && <p className="stepline err">{w.error}</p>}
      </div>
      <div className="card pad">
        <span className="label">Open any account</span>
        <h3 className="ct">Read only, no wallet needed</h3>
        <p className="cs">Every account is public on chain. Paste an address to see its rules, agents and trades.</p>
        <form
          className="form"
          style={{ marginTop: 18 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (/^0x[0-9a-fA-F]{40}$/.test(paste.trim())) router.push(target + "?account=" + paste.trim().toLowerCase());
          }}
        >
          <input className="input mono" placeholder="0x..." value={paste} onChange={(e) => setPaste(e.target.value)} aria-label="Account address" />
          <button className="btn btn-line" type="submit" disabled={!/^0x[0-9a-fA-F]{40}$/.test(paste.trim())}>
            Open
          </button>
        </form>
      </div>
    </div>
  );
}
