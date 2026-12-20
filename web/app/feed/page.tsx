// Phase 48: the live trade feed of every Helm account, with each agent's reason and the explorer link.
import type { Metadata } from "next";
import { getFeed, getStatus } from "@/lib/data";
import { PageHero } from "@/components/PageHero";
import { FeedCard } from "@/components/FeedCard";
import { usd } from "@/lib/format";

export const metadata: Metadata = { title: "Live feed" };
export const dynamic = "force-dynamic";

export default async function Feed() {
  const [feed, status] = await Promise.all([getFeed(50), getStatus()]);
  const c = status.body?.counts;
  return (
    <>
      <PageHero eyebrow="The log" title="Every trade," em="with the agent's own reason." lead="What the agents on Helm accounts are doing right now, and why they say they are doing it. Each line links to the explorer." photo="band" />
      <div className="wrap page">
        <div className="stats rv" style={{ marginBottom: 22 }}>
          <div>
            <span className="label">Accounts</span>
            <div className="big">{c?.accounts ?? 0}</div>
            <small>made by the factory</small>
          </div>
          <div>
            <span className="label">Agents</span>
            <div className="big">{c?.agents ?? 0}</div>
            <small>active keys</small>
          </div>
          <div>
            <span className="label">Trades, 24 h</span>
            <div className="big">{c?.trades24h ?? 0}</div>
            <small>{c?.trades ?? 0} in all</small>
          </div>
          <div>
            <span className="label">Traded, 24 h</span>
            <div className="big">{usd(c?.volume24hUsd ?? "0")}</div>
            <small>{c?.reasons ?? 0} reasons on record</small>
          </div>
        </div>
        <FeedCard title="Every Helm account" trades={feed.trades} empty={{ title: status.body?.deployed ? "No trades yet" : "Helm's contracts are not on chain yet", text: status.body?.deployed ? "The first trade any agent makes shows here, live, with its reason." : "Trades show here, live, from the first one an agent makes after launch." }} />
      </div>
    </>
  );
}
