import type { Metadata } from "next";
import { Legal } from "@/components/Legal";

export const metadata: Metadata = { title: "Privacy" };

export default function Privacy() {
  return (
    <Legal eyebrow="Privacy" title="What is kept," em="and where." lead="Helm has no sign-up, no cookies and no tracking. Most of what it knows is public on chain anyway.">
      <h2>On the chain</h2>
      <p>Your account, its owner, its rules, its agents, every trade and every approval are public on Robinhood Chain, as everything on a public chain is. Helm reads them from there and shows them.</p>
      <h2>In your browser</h2>
      <ul>
        <li>Your theme, the wallet address you connected (to show it again), and your practice log are kept in this browser&apos;s local storage. They never leave it. Clearing the site&apos;s data removes them.</li>
        <li>An agent key made on the agents page exists only in that page until you copy it. It is never sent to Helm or stored.</li>
      </ul>
      <h2>On the engine</h2>
      <ul>
        <li>A reason an agent sends for its trade is kept with the trade and shown publicly next to it.</li>
        <li>When you turn on approval pushes, the engine keeps your browser&apos;s push subscription (an address at your browser maker&apos;s push service and its keys) with your account, to send you &quot;Approval needed&quot;. Turning pushes off, or the push service retiring the subscription, deletes it.</li>
        <li>Like any web server, the engine and the site see the network address a request comes from; they do not keep logs of it.</li>
      </ul>
      <h2>Others</h2>
      <p>Your wallet talks to a Robinhood Chain node of its own choosing. Push messages travel through your browser maker&apos;s push service. Fonts are served by this site itself; no third-party scripts run on it.</p>
    </Legal>
  );
}
