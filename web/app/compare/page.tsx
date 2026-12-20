// Phase 51: agents compared. By maker across every Helm account, each agent on its own, and the yardstick of simply
// holding ETH or a stock token over the same 30 days.
import type { Metadata } from "next";
import { getCompare, getHolds } from "@/lib/data";
import { PageHero } from "@/components/PageHero";
import { HoldChart, returns } from "@/components/home/HoldChart";
import { Mark, MAKERS } from "@/components/Icons";
import { bps, usd, shortAddr, when } from "@/lib/format";

export const metadata: Metadata = { title: "Compare agents" };
export const dynamic = "force-dynamic";

export default async function Compare() {
  const [c, holds] = await Promise.all([getCompare(), getHolds(30)]);
  const byMaker = new Map(c.makers.map((m) => [m.maker, m]));
  const holdRows = holds.holds.filter((h) => h.points.length > 1).map((h) => ({ symbol: h.symbol, r: returns(h).at(-1)! }));
  return (
    <>
      <PageHero eyebrow="The crew" title="Who earns the watch?" em="Every agent." lead="Each trade is scored two ways: what its output is worth now against what went in, and against putting the same dollars into ETH at that moment." />
      <div className="wrap page">
        <div className="makers">
          {[...MAKERS.map((m) => m.name), "Own bot"].map((name) => {
            const m = byMaker.get(name);
            const id = MAKERS.find((x) => x.name === name)?.id ?? "bot";
            return (
              <div className="card maker rv" key={name}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <Mark id={id} />
                  <span className="label">{m ? m.agents + " agent" + (m.agents === 1 ? "" : "s") : "no agents yet"}</span>
                </div>
                <h3 className="ct">{name}</h3>
                <div className="kvs2">
                  <div className="kv">
                    <span>Trades</span>
                    <span>{m?.trades ?? 0}</span>
                  </div>
                  <div className="kv">
                    <span>Traded</span>
                    <span>{usd(m?.volumeUsd ?? "0")}</span>
                  </div>
                  <div className="kv">
                    <span>Result</span>
                    <span className={m && m.resultBps < 0 ? "red" : "sea"}>{m ? bps(m.resultBps) : "none yet"}</span>
                  </div>
                  <div className="kv">
                    <span>Against ETH</span>
                    <span className={m && m.vsEthBps < 0 ? "red" : "sea"}>{m ? bps(m.vsEthBps) : "none yet"}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="compare-grid" style={{ marginTop: 22 }}>
          <div className="card chart rv">
            <div className="chart-top">
              <h3>The bar to clear, last 30 days</h3>
              <span className="label">Holding, from Chainlink</span>
            </div>
            <div className="only-wide">
              <HoldChart holds={holds.holds} />
            </div>
            <div className="only-narrow">
              <HoldChart holds={holds.holds} small />
            </div>
          </div>
          <div className="card table rv" style={{ ["--d" as string]: ".12s" }}>
            <h3>Holding instead</h3>
            <table>
              <thead>
                <tr>
                  <th>Hold</th>
                  <th>30 days</th>
                </tr>
              </thead>
              <tbody>
                {holdRows.map((h) => (
                  <tr key={h.symbol}>
                    <td>
                      <span>{h.symbol}</span>
                      <small>no agent, no trades</small>
                    </td>
                    <td className={h.r >= 0 ? "up" : "down"}>{(h.r >= 0 ? "+" : "") + h.r.toFixed(1) + "%"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="section-title">
          <h2>Every agent</h2>
          <p>Best result first. An agent is one key on one account; its label is the owner&apos;s.</p>
        </div>
        <div className="card table rv">
          {c.agents.length ? (
            <table>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Trades</th>
                  <th>Traded</th>
                  <th>Result</th>
                  <th>Against ETH</th>
                  <th>Last trade</th>
                </tr>
              </thead>
              <tbody>
                {c.agents.map((a) => (
                  <tr key={a.account + a.agent}>
                    <td>
                      <span>{a.label}</span>
                      <small>{a.maker + " · account " + shortAddr(a.account)}</small>
                    </td>
                    <td>{a.trades}</td>
                    <td>{usd(a.volumeUsd)}</td>
                    <td className={a.resultBps >= 0 ? "up" : "down"}>{bps(a.resultBps)}</td>
                    <td className={a.vsEthBps >= 0 ? "up" : "down"}>{bps(a.vsEthBps)}</td>
                    <td>{when(a.lastTradeAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="empty-state">
              <b>No agent has traded yet</b>
              Every agent shows here from its first trade, scored against holding ETH.
            </div>
          )}
        </div>
      </div>
    </>
  );
}
