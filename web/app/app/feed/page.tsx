import type { Metadata } from "next";
import { accountParam, getAccount, getAccountTrades, getQueue } from "@/lib/data";
import { AppFrame } from "@/components/app/AppFrame";
import { FeedCard } from "@/components/FeedCard";
import { amount, clock, day, usd } from "@/lib/format";
import { txLink } from "@/lib/chain";

export const metadata: Metadata = { title: "Trades" };
export const dynamic = "force-dynamic";

export default async function AccountFeed({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = accountParam(await searchParams);
  const [a, trades, queue] = account ? await Promise.all([getAccount(account), getAccountTrades(account, 100), getQueue(account)]) : [null, null, null];
  return (
    <AppFrame eyebrow="The log" title="Every trade on this account," em="and why." lead="Live. Trades an agent made, trades you approved, and trades that waited for you." account={account} missing={!!account && !a?.body} target="/app/feed">
      {a?.body && (
        <>
          <FeedCard title="This account" trades={trades!.trades} account={account!} empty={{ title: "No trades yet", text: "The first trade an agent makes on this account shows here with its reason." }} />
          {queue!.queue.length > 0 && (
            <>
              <div className="section-title">
                <h2>Trades that asked you first</h2>
              </div>
              <div className="card rv" style={{ overflow: "hidden" }}>
                <div className="brow h q">
                  <span>When</span>
                  <span>Trade</span>
                  <span>Value</span>
                  <span>Outcome</span>
                </div>
                {queue!.queue.map((q) => (
                  <div className="brow q" key={q.id}>
                    <span>{day(q.createdAt) + " " + clock(q.createdAt)}</span>
                    <span>
                      {(q.agentLabel || "Agent") + ": " + amount(q.amountIn, q.decimalsIn, 4) + " " + q.symbolIn + " into " + q.symbolOut}
                    </span>
                    <span>{usd(q.usd)}</span>
                    <a href={txLink(q.doneTx || q.tx)} target="_blank" rel="noopener noreferrer">
                      {q.status === "waiting" ? "waiting" : q.status}
                    </a>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </AppFrame>
  );
}
