// Phase 53: the portfolio across agents. What the account holds, and for each agent what its own trades added up to:
// the tokens it bought and sold on balance, what that is worth now, and how its result compares with holding ETH.
import type { Metadata } from "next";
import { accountParam, getAccount, getAccountTrades, getPrices, getSeries } from "@/lib/data";
import { AppFrame } from "@/components/app/AppFrame";
import { AgentChart } from "@/components/AgentChart";
import { Mark, makerIcon } from "@/components/Icons";
import { amount, bps, usd } from "@/lib/format";
import type { TradeRow } from "@/lib/types";

export const metadata: Metadata = { title: "Portfolio" };
export const dynamic = "force-dynamic";

function positions(trades: TradeRow[], price: (t: string) => { p: bigint; d: number } | null) {
  const by = new Map<string, Map<string, { token: string; symbol: string; decimals: number; net: bigint }>>();
  for (const t of trades) {
    const m = by.get(t.agent) ?? new Map();
    const add = (token: string, symbol: string, decimals: number, v: bigint) => {
      const cur = m.get(token) ?? { token, symbol, decimals, net: 0n };
      cur.net += v;
      m.set(token, cur);
    };
    add(t.tokenOut, t.symbolOut, t.decimalsOut, BigInt(t.amountOut));
    add(t.tokenIn, t.symbolIn, t.decimalsIn, -BigInt(t.amountIn));
    by.set(t.agent, m);
  }
  const WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";
  return new Map(
    [...by].map(([agent, m]) => [
      agent,
      [...m.values()]
        .filter((x) => x.net !== 0n)
        .map((x) => {
          const pr = price(x.token === "0x0000000000000000000000000000000000000000" ? WETH : x.token);
          return { ...x, usd: pr ? (x.net * pr.p) / 10n ** BigInt(pr.d + 2) : null };
        }),
    ]),
  );
}

export default async function Portfolio({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = accountParam(await searchParams);
  const [a, trades, series, prices] = account ? await Promise.all([getAccount(account), getAccountTrades(account, 500), getSeries(account), getPrices()]) : [null, null, null, null];
  const v = a?.body ?? null;
  const pmap = new Map((prices?.prices ?? []).map((p) => [p.token, { p: BigInt(p.price), d: p.decimals }]));
  const pos = trades ? positions(trades.trades, (t) => pmap.get(t) ?? null) : new Map();
  return (
    <AppFrame eyebrow="Portfolio" title="One account," em="every agent's share." lead="What the account holds, and what each agent's own trades added up to." account={account} missing={!!account && !v} target="/app/portfolio">
      {v && (
        <>
          <div className="grid-5-7">
            <div className="card pad rv">
              <span className="label">The account</span>
              <div className="big" style={{ margin: "8px 0 14px" }}>
                {usd(v.valueUsd)}
              </div>
              {v.balances.map((b) => (
                <div className="hold" key={b.token}>
                  <b>{b.symbol}</b>
                  <span className="mono">{amount(b.balance, b.decimals, 4)}</span>
                  <span className="mono usdv">{b.usd ? usd(b.usd) : "no price"}</span>
                </div>
              ))}
            </div>
            <div className="card chart rv" style={{ ["--d" as string]: ".1s" }}>
              <div className="chart-top">
                <h3>{series?.step === 3600 ? "Each agent, hour by hour" : "Each agent, last 30 days"}</h3>
                <span className="label">Against holding ETH</span>
              </div>
              {series && series.agents.length ? (
                <>
                  <AgentChart series={series} className="chart-wide" />
                  <AgentChart series={series} width={420} height={300} className="chart-narrow" />
                </>
              ) : (
                <div className="empty-state">
                  <b>No trades to draw yet</b>
                  Each agent gets a line from its first trade.
                </div>
              )}
            </div>
          </div>
          <div className="section-title">
            <h2>By agent</h2>
            <p>Net of each agent&apos;s own trades: what it bought, less what it sold, valued now.</p>
          </div>
          <div className="grid2">
            {v.agents.map((g) => {
              const ps = pos.get(g.key) ?? [];
              const perf = g.performance;
              return (
                <div className="card pad rv" key={g.key}>
                  <div style={{ display: "flex", alignItems: "center", gap: 12, justifyContent: "space-between" }}>
                    <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <Mark id={makerIcon(g.label)} className="ico-m" />
                      <h3 className="ct" style={{ margin: 0 }}>
                        {g.label}
                      </h3>
                    </span>
                    {perf && <span className={"mono " + (perf.resultBps < 0 ? "red" : "sea")}>{bps(perf.resultBps)}</span>}
                  </div>
                  <div className="kvs2" style={{ marginTop: 12 }}>
                    <div className="kv">
                      <span>Trades</span>
                      <span>{perf?.trades ?? 0}</span>
                    </div>
                    <div className="kv">
                      <span>Traded</span>
                      <span>{usd(perf?.volumeUsd ?? "0")}</span>
                    </div>
                    <div className="kv">
                      <span>Result of its trades</span>
                      <span className={perf && BigInt(perf.resultUsd) < 0n ? "red" : "sea"}>{usd(perf?.resultUsd ?? "0")}</span>
                    </div>
                    <div className="kv">
                      <span>Against holding ETH</span>
                      <span className={perf && perf.vsEthBps < 0 ? "red" : "sea"}>{perf ? bps(perf.vsEthBps) : "none yet"}</span>
                    </div>
                  </div>
                  <span className="label" style={{ display: "block", margin: "16px 0 4px" }}>
                    Its positions, on balance
                  </span>
                  {ps.map((x: { symbol: string; decimals: number; net: bigint; usd: bigint | null }) => (
                    <div className="hold" key={x.symbol}>
                      <b>{x.symbol}</b>
                      <span className="mono">{(x.net > 0n ? "+" : "") + amount(x.net, x.decimals, 4)}</span>
                      <span className="mono usdv">{x.usd !== null ? usd(x.usd) : "no price"}</span>
                    </div>
                  ))}
                  {!ps.length && <p className="cs">No trades yet.</p>}
                </div>
              );
            })}
          </div>
        </>
      )}
    </AppFrame>
  );
}
