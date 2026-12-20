import type { Metadata } from "next";
import { Legal } from "@/components/Legal";

export const metadata: Metadata = { title: "Own risk" };

export default function OwnRisk() {
  return (
    <Legal eyebrow="Own risk" title="You hold the helm," em="and the risk." lead="Helm is software. It does what its contracts say, and nothing on this site is advice or a promise.">
      <h2>Trading can lose money</h2>
      <p>Stock tokens, ETH, launchpad tokens and every other token can fall in value, quickly and to zero. An AI agent can make bad trades inside every rule you set. The rules limit how much it can trade and how; they do not make its trades good.</p>
      <h2>What the rules do and do not do</h2>
      <ul>
        <li>They cap the size and pace of trades, keep to your token list and hours, refuse fake stock tokens, and refuse a minimum output far from the fair price.</li>
        <li>They cannot stop a price from moving after a trade, a token from losing its value later, or a pool from paying less than its quote (a trade that would pay less than its minimum reverts).</li>
        <li>A token that can be sold today can stop being sellable tomorrow. The sell check only tests the moment of the buy.</li>
        <li>Prices come from Chainlink. A feed that is late or wrong affects the dollar limits and the slippage cap.</li>
      </ul>
      <h2>Your keys, your agents</h2>
      <p>Your wallet owns the account. Anyone with its key controls the account. An agent key can only ask for swaps inside your rules, but anyone holding it can make those swaps; revoke a key the moment you think it has leaked.</p>
      <h2>Smart contracts</h2>
      <p>The contracts have no admin and cannot be upgraded or paused by anyone but you. That also means a bug in them cannot be patched. They were tested at length, including on a copy of Robinhood Chain, but tested code can still be wrong. Pools, aggregators, the launchpad and Robinhood Chain itself are run by others.</p>
      <h2>$HELM</h2>
      <p>$HELM is a token on a launchpad. Its fees buy it back and burn it; that is a mechanism, not a promise of any price or return. It can lose all its value.</p>
      <p>By using Helm you accept these risks as your own.</p>
    </Legal>
  );
}
