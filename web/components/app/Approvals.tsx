"use client";
// Phase 49: the approvals inbox. Trades over a limit wait here on chain until the owner approves (runs it, with a
// minimum output from a fresh quote) or declines, or until they expire. Approval pushes to this device can be turned
// on here: the browser subscribes, the owner's wallet signs one message, and the engine sends "Approval needed".
import { useRouter } from "next/navigation";
import { refreshAfterTx } from "@/lib/refresh";
import { useEffect, useState } from "react";
import { useWallet, WalletButton } from "../Wallet";
import { injected, sendAll, txLink } from "@/lib/chain";
import { approveTx, declineTx } from "@/lib/tx";
import { amount, clock, day, shortAddr, usd } from "@/lib/format";
import { Mark, makerIcon } from "../Icons";
import type { QueueRow } from "@/lib/types";

function left(s: number) {
  if (s <= 0) return "expired";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : String(m).padStart(2, "0")) + ":" + String(ss).padStart(2, "0");
}

export function Inbox({ account, owner, queue, perTrade, focus, chainNow }: { account: string; owner: string; queue: QueueRow[]; perTrade: string; focus: number | null; chainNow: number | null }) {
  const w = useWallet();
  const isOwner = !!w.address && w.address.toLowerCase() === owner;
  // the chain's clock, carried forward from the engine's reading (it can differ from this device's)
  const [offset] = useState(() => (chainNow ? chainNow - Math.floor(Date.now() / 1000) : 0));
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000) + offset);
  const [step, setStep] = useState<Record<number, { text: string; kind: "" | "err" | "ok" }>>({});
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000) + offset), 1000);
    return () => clearInterval(t);
  }, [offset]);
  const waiting = queue.filter((q) => q.status === "waiting" && q.expiresAt > now);
  const done = queue.filter((q) => !(q.status === "waiting" && q.expiresAt > now)).slice(0, 12);

  const router = useRouter();
  async function act(q: QueueRow, yes: boolean) {
    const p = injected();
    if (!p || !w.address) return;
    const say = (text: string, kind: "" | "err" | "ok" = "") => setStep((s) => ({ ...s, [q.id]: { text, kind } }));
    try {
      let tx;
      if (yes) {
        say("Pricing the trade again.");
        let minOut = BigInt(q.minOut);
        try {
          const r = await fetch("/api/engine/quote?tokenIn=" + q.symbolIn + "&tokenOut=" + q.symbolOut + "&amount=" + amount(q.amountIn, q.decimalsIn, 18).replace(/,/g, ""));
          const j = (await r.json()) as { routes?: { out: string | null }[] };
          const best = j.routes?.map((x) => (x.out ? BigInt(x.out) : 0n)).reduce((a, b) => (b > a ? b : a), 0n) ?? 0n;
          // never below what the agent asked for: that floor already passed the fair-price rule when it was queued
          if (best > 0n) { const fresh = (best * 995n) / 1000n; if (fresh > minOut) minOut = fresh; }
        } catch {}
        tx = approveTx(account as `0x${string}`, BigInt(q.id), minOut);
      } else tx = declineTx(account as `0x${string}`, BigInt(q.id));
      await sendAll(p, w.address, [tx], (s) => say(s));
      refreshAfterTx(router);
      say(yes ? "Approved. The trade ran." : "Declined. Nothing moved.", "ok");
    } catch (e) {
      say((e as Error).message, "err");
    }
  }

  return (
    <>
      <PushSwitch account={account} owner={owner} />
      <div className="inbox">
        {waiting.map((q) => (
          <div className={"card req rv" + (focus === q.id ? " focus" : "")} key={q.id}>
            <div>
              <span className="label red">
                Approval needed · {left(q.expiresAt - now)} left
              </span>
              <h3>
                {(q.agentLabel || "An agent") + " wants to buy " + q.symbolOut + " with " + amount(q.amountIn, q.decimalsIn, 4) + " " + q.symbolIn + "."}
              </h3>
              <div className="who muted" style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13.5 }}>
                <Mark id={makerIcon(q.agentLabel)} className="ico-s" />
                {(q.agentLabel || "Agent") + " · key " + shortAddr(q.agent) + " · asked " + clock(q.createdAt)}
              </div>
              {q.reason && <q>{q.reason}</q>}
            </div>
            <div>
              <div className="kvs2">
                <div className="kv">
                  <span>Your per trade limit</span>
                  <span>{usd(perTrade)}</span>
                </div>
                <div className="kv">
                  <span>This trade</span>
                  <span className="over">{usd(q.usd)}</span>
                </div>
                <div className="kv">
                  <span>Waits until</span>
                  <span>{clock(q.expiresAt)} UTC</span>
                </div>
              </div>
              <div className="acts" style={{ marginTop: 12 }}>
                {isOwner ? (
                  <>
                    <button className="btn btn-line small" onClick={() => act(q, false)}>
                      Decline
                    </button>
                    <button className="btn btn-ink small" onClick={() => act(q, true)}>
                      Approve
                    </button>
                  </>
                ) : w.address ? (
                  <p className="stepline err" style={{ gridColumn: "1/-1" }}>
                    Only the owner {shortAddr(owner)} can answer.
                  </p>
                ) : (
                  <span style={{ gridColumn: "1/-1" }}>
                    <WalletButton className="btn btn-ink small wide" />
                  </span>
                )}
              </div>
              <p className={"stepline " + (step[q.id]?.kind ?? "")}>{step[q.id]?.text}</p>
            </div>
          </div>
        ))}
        {!waiting.length && (
          <div className="card empty-state">
            <b>Nothing waits for you</b>
            When an agent asks for a trade over a limit, it waits here, and on your phone if pushes are on.
          </div>
        )}
      </div>
      {done.length > 0 && (
        <>
          <div className="section-title">
            <h2>Answered and expired</h2>
          </div>
          <div className="card" style={{ overflow: "hidden" }}>
            <div className="brow h q">
              <span>Asked</span>
              <span>Trade</span>
              <span>Value</span>
              <span>Outcome</span>
            </div>
            {done.map((q) => (
              <div className="brow q" key={q.id}>
                <span>{day(q.createdAt) + " " + clock(q.createdAt)}</span>
                <span>{(q.agentLabel || "Agent") + ": " + q.symbolIn + " into " + q.symbolOut}</span>
                <span>{usd(q.usd)}</span>
                {q.doneTx ? (
                  <a href={txLink(q.doneTx)} target="_blank" rel="noopener noreferrer">
                    {q.status}
                  </a>
                ) : (
                  <span>{q.status}</span>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function b64ToBytes(s: string): Uint8Array {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

function PushSwitch({ account, owner }: { account: string; owner: string }) {
  const w = useWallet();
  const [state, setState] = useState<"unknown" | "off" | "on" | "unsupported">("unknown");
  const [text, setText] = useState("");
  useEffect(() => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      setState("unsupported");
      return;
    }
    navigator.serviceWorker
      .getRegistration("/")
      .then((r) => r?.pushManager.getSubscription())
      .then((s) => setState(s ? "on" : "off"))
      .catch(() => setState("off"));
  }, []);

  async function turnOn() {
    const p = injected();
    if (!p || !w.address) return;
    try {
      setText("Asking this browser for permission.");
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error("Notifications are blocked for this site in the browser's settings.");
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const { publicKey } = (await (await fetch("/api/engine/push/key")).json()) as { publicKey: string };
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) as BufferSource });
      const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
      const message = "Helm approvals on this device\naccount " + account + "\ndevice " + json.endpoint.slice(-24);
      setText("Sign one message in your wallet. It sends nothing.");
      const signature = (await p.request({ method: "personal_sign", params: [message, w.address] })) as string;
      const r = await fetch("/api/engine/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account, subscription: json, signature }) });
      if (!r.ok) throw new Error(((await r.json()) as { error?: string }).error || "The engine did not take it.");
      setState("on");
      setText("This device will be asked whenever a trade waits for you.");
    } catch (e) {
      setText((e as Error).message);
    }
  }

  const mine = !!w.address && w.address.toLowerCase() === owner;
  return (
    <div className="notice info" style={{ alignItems: "center" }}>
      <span className="flag"></span>
      <div style={{ flex: 1 }}>
        <b>Approvals on your phone.</b>{" "}
        {state === "on"
          ? "On for this device."
          : state === "unsupported"
            ? "This browser cannot take push messages. On an iPhone, add Helm to the home screen first."
            : "A trade that waits for you sends a push to this device, even with the page closed."}{" "}
        <span className="muted">{text}</span>
      </div>
      {state === "off" && (mine ? <button className="btn btn-ink small" onClick={turnOn}>Turn on</button> : <WalletButton className="btn btn-line small" />)}
    </div>
  );
}
