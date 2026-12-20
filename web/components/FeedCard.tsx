// The trade feed as a card: the column heads, the live rows (or an empty state that says why) and a footer line.
import { LiveFeed } from "./FeedRows";
import type { TradeRow } from "@/lib/types";

export function FeedCard({ title, trades, account, empty }: { title: string; trades: TradeRow[]; account?: string; empty: { title: string; text: string } }) {
  return (
    <div className="card feed rv">
      <div className="feed-top">
        <h3>{title}</h3>
        <div className="meta">
          <span className="live">
            <i></i>Live
          </span>
          <span>Newest first</span>
        </div>
      </div>
      <div className="frow headrow">
        <span>When</span>
        <span>Agent</span>
        <span>Trade</span>
        <span>Reason given</span>
        <span>Result</span>
        <span style={{ textAlign: "right" }}>Explorer</span>
      </div>
      {trades.length ? (
        <LiveFeed initial={trades} account={account} max={50} showDay fixed={false} />
      ) : (
        <div className="empty-state">
          <b>{empty.title}</b>
          {empty.text}
        </div>
      )}
      <div className="feed-foot">
        <span>Each reason is checked against the hash its trade carries on chain before it is shown.</span>
        <span className="mono">Robinhood Chain</span>
      </div>
    </div>
  );
}
