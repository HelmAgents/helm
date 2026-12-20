"use client";
// The visitor's wallet, held in one place for every page. Connecting works on a phone from the first tap: with no
// wallet in the browser it offers to open this page in MetaMask's browser (a deep link that keeps the page) or in
// Robinhood Wallet's browser tab (the page address, copied). The address is remembered on this device only, to show it
// again; nothing is ever signed without the wallet asking.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { connect, injected, ensureChain, metamaskDeepLink } from "@/lib/chain";
import { shortAddr } from "@/lib/format";

interface WalletState {
  address: `0x${string}` | null;
  chainOk: boolean;
  error: string | null;
  busy: boolean;
  choosing: boolean;
  connect: () => Promise<void>;
  disconnect: () => void;
  closeChooser: () => void;
}

const Ctx = createContext<WalletState>({ address: null, chainOk: false, error: null, busy: false, choosing: false, connect: async () => {}, disconnect: () => {}, closeChooser: () => {} });

export function useWallet() {
  return useContext(Ctx);
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<`0x${string}` | null>(null);
  const [chainOk, setChainOk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);

  useEffect(() => {
    const p = injected();
    let saved: string | null = null;
    try {
      saved = localStorage.getItem("helm-wallet");
    } catch {}
    if (!p || !saved) return;
    p.request({ method: "eth_accounts" })
      .then(async (a) => {
        const acc = (a as string[])?.[0];
        if (acc && acc.toLowerCase() === saved!.toLowerCase()) {
          setAddress(acc as `0x${string}`);
          setChainOk(await ensureChain(p).catch(() => false));
        }
      })
      .catch(() => {});
    const onAcc = (...args: unknown[]) => {
      const a = (args[0] as string[])?.[0];
      setAddress((a as `0x${string}`) ?? null);
    };
    p.on?.("accountsChanged", onAcc);
    return () => p.removeListener?.("accountsChanged", onAcc);
  }, []);

  const doConnect = useCallback(async () => {
    setBusy(true);
    setError(null);
    const r = await connect();
    setBusy(false);
    if (r.kind === "connected") {
      setAddress(r.address);
      setChainOk(r.chainOk);
      try {
        localStorage.setItem("helm-wallet", r.address);
      } catch {}
    } else if (r.kind === "choose") setChoosing(true);
    else setError(r.message);
  }, []);

  const disconnect = useCallback(() => {
    setAddress(null);
    try {
      localStorage.removeItem("helm-wallet");
    } catch {}
  }, []);

  return (
    <Ctx.Provider value={{ address, chainOk, error, busy, choosing, connect: doConnect, disconnect, closeChooser: () => setChoosing(false) }}>
      {children}
      {choosing && <Chooser onClose={() => setChoosing(false)} />}
    </Ctx.Provider>
  );
}

function Chooser({ onClose }: { onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const here = typeof window !== "undefined" ? window.location.href : "";
  return (
    <div className="chooser" role="dialog" aria-label="Open in a wallet">
      <div className="chooser-card">
        <span className="label">Open Helm in your wallet</span>
        <h3>This browser has no wallet.</h3>
        <p>Phone wallets have their own browser. Open this same page there and connect.</p>
        <a className="btn btn-ink" href={metamaskDeepLink()}>
          Open in MetaMask
        </a>
        <button
          className="btn btn-line"
          onClick={() => {
            navigator.clipboard?.writeText(here).then(() => setCopied(true), () => setCopied(false));
          }}
        >
          {copied ? "Copied. Paste it in Robinhood Wallet's browser" : "Robinhood Wallet: copy this page's address"}
        </button>
        <button className="chooser-x" onClick={onClose}>
          Not now
        </button>
      </div>
    </div>
  );
}

export function WalletButton({ className = "wal" }: { className?: string }) {
  const w = useWallet();
  if (w.address)
    return (
      <button className={className} onClick={() => w.disconnect()} title={"Connected: " + w.address + ". Tap to forget on this device."}>
        <i aria-hidden="true"></i>
        {shortAddr(w.address)}
      </button>
    );
  return (
    <button className={className} onClick={() => w.connect()} disabled={w.busy}>
      {w.busy ? "Connecting" : "Connect wallet"}
    </button>
  );
}
