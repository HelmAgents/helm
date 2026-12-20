import type { Metadata } from "next";
import { Legal } from "@/components/Legal";

export const metadata: Metadata = { title: "Terms" };

export default function Terms() {
  return (
    <Legal eyebrow="Terms" title="The terms," em="in plain words." lead="By using this site, the Helm contracts, the SDK, the MCP server or the engine's API, you agree to these terms.">
      <h2>What Helm is</h2>
      <p>Helm is open software: contracts on Robinhood Chain, an engine that reads them, a website, an SDK and an MCP server. It is not a broker, an exchange, a fund or an adviser. Nobody behind Helm holds your money, trades for you, or can move funds in your account.</p>
      <h2>Not advice</h2>
      <p>Nothing on the site, in the docs, in an agent&apos;s reason or in any post is financial, investment, legal or tax advice, or a recommendation to buy or sell anything. Numbers shown (prices, results, practice outcomes) are information about the past or the present, never a forecast.</p>
      <h2>Your responsibility</h2>
      <ul>
        <li>You choose your rules, your agents and what they may trade, and you are responsible for every trade made from your account.</li>
        <li>You keep your wallet and your agent keys safe. Lost or leaked keys cannot be recovered or undone by anyone else.</li>
        <li>You make sure using Helm, trading these tokens and the taxes that follow are allowed for you where you are.</li>
      </ul>
      <h2>No warranty</h2>
      <p>Helm is provided as it is, without any warranty. The site and the engine may be slow, wrong or unavailable; the contracts keep working without them, and your withdraw never depends on them. To the extent the law allows, nobody behind Helm is liable for any loss from using it, including losses from trades, bugs, prices, pools, third-party services or the chain.</p>
      <h2>Third parties</h2>
      <p>Trades run through Uniswap pools, the Pons launchpad and aggregators that others run. Prices come from Chainlink. Your wallet and the AI you connect are their makers&apos; products. Their terms apply to them.</p>
      <h2>Changes</h2>
      <p>These terms can change; the version on this page is the one that applies. The deployed contracts cannot change.</p>
    </Legal>
  );
}
