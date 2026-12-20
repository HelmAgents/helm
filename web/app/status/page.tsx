// Phase 43: the status page. What the engine reads and how fresh it is, the keeper and how it sends, alerts, and an
// hour by hour record of the last day.
import type { Metadata } from "next";
import { getStatus } from "@/lib/data";
import { PageHero } from "@/components/PageHero";
import { duration, shortAddr, usd, when, amount } from "@/lib/format";
import { addressLink } from "@/lib/chain";

export const metadata: Metadata = { title: "Status" };
export const dynamic = "force-dynamic";

const NAMES: Record<string, { title: string; text: string }> = {
  chain: { title: "Chain reader", text: "Accounts, agents, trades, the queue and freezes, read block by block." },
  prices: { title: "Prices", text: "Chainlink for ETH, USDG and every stock token; pools for the rest." },
  keeper: { title: "Burn keeper", text: "Sweeps the token's fees and burns $HELM when due." },
};

export default async function StatusPage() {
  const s = (await getStatus()).body;
  const hours = Array.from({ length: 24 }, (_x, i) => Math.floor(Date.now() / 3_600_000) - 23 + i);
  return (
    <>
      <PageHero eyebrow="Status" title="Under way," em="and checked." lead="What the engine is reading, how fresh it is, and how the keeper sends. Every number here is live." small />
      <div className="wrap page">
        {!s ? (
          <div className="card empty-state">
            <b>The engine is not answering</b>
            The site could not reach it just now. The contracts work without it: accounts, rules and withdrawals live on chain.
          </div>
        ) : (
          <>
            <div className="stats rv">
              <div>
                <span className="label">Latest block</span>
                <div className="big">{s.head.toLocaleString("en-US")}</div>
                <small>{s.headAgeSeconds !== null ? "read " + duration(s.headAgeSeconds) + " ago" : "starting"}</small>
              </div>
              <div>
                <span className="label">Accounts</span>
                <div className="big">{s.counts.accounts}</div>
                <small>{s.counts.agents} active agents</small>
              </div>
              <div>
                <span className="label">Trades, 24 h</span>
                <div className="big">{s.counts.trades24h}</div>
                <small>{usd(s.counts.volume24hUsd)} traded</small>
              </div>
              <div>
                <span className="label">Prices</span>
                <div className="big">{s.prices.count}</div>
                <small>{s.prices.ageSeconds !== null ? "read " + duration(s.prices.ageSeconds) + " ago" : "starting"}</small>
              </div>
            </div>

            {s.alerts.map((a) => (
              <div className={"notice " + (a.level === "info" ? "info" : "warn")} key={a.key} style={{ marginTop: 14 }}>
                <span className="flag"></span>
                <div>{a.message}</div>
              </div>
            ))}

            <div className="section-title">
              <h2>The parts</h2>
              <p>Each bar is one hour of the last day: on time, slow or failing.</p>
            </div>
            <div className="parts">
              {s.parts.map((p) => {
                const n = NAMES[p.part] ?? { title: p.part, text: "" };
                return (
                  <div className="card part rv" key={p.part}>
                    <span className="label">{n.title}</span>
                    <div className={"state " + p.state}>
                      <i></i>
                      {p.state === "ok" ? "Running" : p.state === "off" ? "Waiting for the token" : p.state === "starting" ? "Starting" : p.state === "slow" ? "Slow" : "Failing"}
                    </div>
                    <p className="cs" style={{ marginTop: 6 }}>
                      {p.error ?? n.text}
                    </p>
                    <div className="track">
                      {hours.map((h) => {
                        const t = s.track.find((x) => x.hour === h && x.part === p.part);
                        const cls = !t ? "" : t.err > 0 ? "err" : t.slow > 0 ? "slow" : "ok";
                        return <i key={h} className={cls} title={new Date(h * 3_600_000).toISOString().slice(11, 16) + " UTC"}></i>;
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid2" style={{ marginTop: 22 }}>
              <div className="card pad rv">
                <span className="label">Contracts</span>
                <h3 className="ct">{s.deployed ? "On Robinhood Chain" : "Not deployed yet"}</h3>
                <div className="kvs2">
                  {Object.entries(s.contracts).map(([k, v]) => (
                    <div className="kv" key={k}>
                      <span>{k[0]!.toUpperCase() + k.slice(1).replace(/([A-Z])/g, " $1").toLowerCase()}</span>
                      <span>{v ? <a href={addressLink(v)} target="_blank" rel="noopener noreferrer">{shortAddr(v)} ↗</a> : "not yet"}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="card pad rv" style={{ ["--d" as string]: ".1s" }}>
                <span className="label">Keeper and approvals</span>
                <h3 className="ct">{s.keeper.mode === "live" ? "Sending from the keeper wallet" : s.keeper.mode === "fork" ? "Sending to a local copy of the chain" : "Simulating only"}</h3>
                <p className="cs">{s.keeper.why}</p>
                <div className="kvs2" style={{ marginTop: 10 }}>
                  <div className="kv">
                    <span>Keeper wallet</span>
                    <span>{s.keeper.address ? shortAddr(s.keeper.address) : "none on this server"}</span>
                  </div>
                  <div className="kv">
                    <span>Its gas</span>
                    <span>{s.keeper.balanceWei ? amount(s.keeper.balanceWei, 18, 4) + " ETH" : "none"}</span>
                  </div>
                  <div className="kv">
                    <span>Approval pushes, 24 h</span>
                    <span>{s.push.sent24h + " sent to " + s.push.devices + " devices"}</span>
                  </div>
                  <div className="kv">
                    <span>Reasons on record</span>
                    <span>{s.counts.reasons}</span>
                  </div>
                  <div className="kv">
                    <span>Engine up</span>
                    <span>{duration(s.uptimeSeconds) + ", version " + s.version}</span>
                  </div>
                </div>
                {s.keeper.recent.slice(0, 4).map((k, i) => (
                  <div className="kv" key={i}>
                    <span>{k.job + ", " + when(k.at)}</span>
                    <span>{k.outcome}</span>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}
