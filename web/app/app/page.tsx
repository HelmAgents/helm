// Phase 53 and the app's front door: one account at a glance. What it is worth, what it holds, its agents and what
// they did today, what waits for the owner, and anything the owner should know.
import Link from "next/link";
import type { Metadata } from "next";
import { accountParam, getAccount, getAccountTrades, getAlerts, getQueue } from "@/lib/data";
import { AppFrame } from "@/components/app/AppFrame";
import { Row } from "@/components/FeedRows";
import { Mark, makerIcon } from "@/components/Icons";
import { amount, bps, shortAddr, usd, usdg, when } from "@/lib/format";
import type { AccountView } from "@/lib/types";

export const metadata: Metadata = { title: "Your account" };
export const dynamic = "force-dynamic";

const FROZEN = ["", "by you", "by the guardian", "after a loss over the limit", "after trading too fast"];

export default async function AppHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = accountParam(await searchParams);
  const [a, trades, queue, alerts] = account ? await Promise.all([getAccount(account), getAccountTrades(account, 6), getQueue(account), getAlerts(account)]) : [null, null, null, null];
  const v = a?.body ?? null;
  return (
    <AppFrame eyebrow="The app" title="Your account," em="at a glance." lead="Everything your agents did, what they hold, and what waits for you." account={account} missing={!!account && !v}>
      {v && <Overview v={v} trades={trades!.trades} waiting={queue!.queue.filter((q) => q.status === "waiting")} alerts={alerts!.alerts} />}
    </AppFrame>
  );
}

function Overview({ v, trades, waiting, alerts }: { v: AccountView; trades: Awaited<ReturnType<typeof getAccountTrades>>["trades"]; waiting: Awaited<ReturnType<typeof getQueue>>["queue"]; alerts: Awaited<ReturnType<typeof getAlerts>>["alerts"] }) {
  const q = "?account=" + v.account;
  const today = BigInt(Math.floor(Date.now() / 1000 / 86_400));
  const spentToday = BigInt(v.spent.dayIndex) === today ? BigInt(v.spent.day) : 0n;
  const active = v.agents.filter((g) => g.active);
  const total = v.balances.reduce((x, b) => x + (b.usd ? BigInt(b.usd) : 0n), 0n);
  return (
    <>
      {v.frozen && (
        <div className="notice warn">
          <span className="flag"></span>
          <div>
            <b>Frozen {FROZEN[v.frozenReason]}.</b> No agent can trade until you unfreeze it. Withdrawals still work.{" "}
            <Link className="sea" href={"/app/rules" + q}>
              Rules and safety
            </Link>
          </div>
        </div>
      )}
      {alerts
        .filter((x) => x.key !== "frozen")
        .slice(0, 3)
        .map((x) => (
          <div className={"notice " + (x.level === "info" ? "info" : "warn")} key={x.key}>
            <span className="flag"></span>
            <div>{x.message}</div>
          </div>
        ))}
      <div className="stats rv">
        <div>
          <span className="label">Account value</span>
          <div className="big">{usd(v.valueUsd)}</div>
          <small>owner {shortAddr(v.owner)}</small>
        </div>
        <div>
          <span className="label">Agents</span>
          <div className="big">{active.length}</div>
          <small>{v.agents.length - active.length} revoked</small>
        </div>
        <div>
          <span className="label">Waiting for you</span>
          <div className="big" style={{ color: waiting.length ? "var(--red)" : undefined }}>
            {waiting.length}
          </div>
          <small>{waiting.length ? <Link href={"/app/approvals" + q}>open the inbox</Link> : "nothing to approve"}</small>
        </div>
        <div>
          <span className="label">Traded today</span>
          <div className="big">{usdg(spentToday)}</div>
          <small>of {usdg(v.rules.perDayUsd)} USDG a day</small>
        </div>
      </div>

      <div className="grid-5-7 eq" style={{ marginTop: 22 }}>
        <div className="card pad rv">
          <span className="label">Holdings</span>
          <h3 className="ct">What the account holds</h3>
          <div style={{ marginTop: 10 }}>
            {v.balances.map((b) => {
              const share = total > 0n && b.usd ? Number((BigInt(b.usd) * 1000n) / total) / 10 : 0;
              return (
                <div className="hold" key={b.token}>
                  <b>{b.symbol}</b>
                  <span className="mono">{amount(b.balance, b.decimals, 4)}</span>
                  <span className="mono usdv">{b.usd ? usd(b.usd) : "no price"}</span>
                  <span className="barw">
                    <i style={{ width: share + "%" }}></i>
                  </span>
                </div>
              );
            })}
            {!v.balances.length && <p className="cs">Nothing yet. Deposit from Rules and safety, or send ETH to the account address.</p>}
          </div>
        </div>
        <div className="card pad rv" style={{ ["--d" as string]: ".1s" }}>
          <span className="label">The crew</span>
          <h3 className="ct">Agents on this account</h3>
          {active.map((g) => (
            <div className="hold" key={g.key}>
              <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Mark id={makerIcon(g.label)} className="ico-s" />
                <b>{g.label}</b>
              </span>
              <span className="mono">{g.performance ? g.performance.trades + " trades" : "no trades yet"}</span>
              <span className={"mono usdv " + (g.performance && g.performance.resultBps < 0 ? "red" : "sea")}>{g.performance ? bps(g.performance.resultBps) : when(g.lastTradeAt || v.readAt)}</span>
            </div>
          ))}
          {!active.length && <p className="cs">No agent yet. Connect one and it can trade inside your rules.</p>}
          <div className="cta" style={{ marginTop: 18 }}>
            <Link className="btn btn-ink small" href={"/app/agents" + q}>
              Connect an agent
            </Link>
            <Link className="btn btn-line small" href={"/app/portfolio" + q}>
              Portfolio
            </Link>
          </div>
        </div>
      </div>

      <div className="section-title">
        <h2>Latest trades</h2>
        <Link className="mono sea" href={"/app/feed" + q}>
          Every trade ↗
        </Link>
      </div>
      <div className="card feed rv">
        <div className="frow headrow">
          <span>Time</span>
          <span>Agent</span>
          <span>Trade</span>
          <span>Reason given</span>
          <span>Result</span>
          <span style={{ textAlign: "right" }}>Explorer</span>
        </div>
        {trades.map((t) => (
          <Row key={t.tx + t.block} t={t} showDay />
        ))}
        {!trades.length && (
          <div className="empty-state">
            <b>No trades yet</b>
            The first trade an agent makes shows here with its reason.
          </div>
        )}
      </div>
    </>
  );
}
