// Phase 61: how it works, from the contract's side. Where money can go, the ten checks every trade passes in order,
// what happens over a limit, and the ways to stop everything.
import type { Metadata } from "next";
import Link from "next/link";
import { PageHero } from "@/components/PageHero";

export const metadata: Metadata = { title: "How it works" };

const CHECKS = [
  ["Not frozen", "A frozen account refuses every trade.", "IsFrozen"],
  ["An active agent key", "Added by the owner, not revoked, not expired.", "NotAgent"],
  ["On time", "The trade reaches the chain before its own deadline.", "Expired"],
  ["Tokens on the list", "The account's list, and the agent's own when it has one. ETH and USDG always.", "TokenNotAllowed"],
  ["Real tokens only", "No token that copies a stock token's symbol from another address.", "FakeToken"],
  ["Active hours", "Inside the window, on an allowed weekday, in UTC.", "OutsideHours"],
  ["Time between trades", "This agent's last trade was long enough ago.", "TooSoon"],
  ["A dollar price", "Chainlink prices at least one side, so the limits can be counted.", "Unpriced"],
  ["Slippage cap", "The minimum output sits within the cap of the fair price.", "SlippageTooWide"],
  ["Limits", "Per trade, per day and per week, for the agent and the account. Over: it asks you.", "Queued"],
];

export default function HowItWorks() {
  return (
    <>
      <PageHero eyebrow="How it works" title="A wheel to steer with." em="Never a key to the money." lead="Your account is a contract on Robinhood Chain that holds your money and checks every trade an agent asks for. This is exactly what it does." photo="hero" />

      <section className="chapter" style={{ paddingTop: 70 }}>
        <div className="wrap">
          <div className="ch-head rv">
            <div>
              <div className="ch-no">
                <span className="flag"></span>01 · Where money can go
              </div>
              <h2>
                Three ways out. <em>Two lead back to you.</em>
              </h2>
            </div>
            <p>There is no function that sends the account&apos;s money to an address of anyone&apos;s choosing. Not the agent&apos;s, not ours.</p>
          </div>
          <div className="card pad rv">
            <svg className="flowfig wide" viewBox="0 0 1000 300" role="img" aria-label="Money paths: the owner deposits and withdraws; a swap goes from the account through the router to a verified pool and back to the account">
              <g className="nodes">
                <rect x="20" y="110" width="190" height="80" rx="6" />
                <rect x="400" y="110" width="200" height="80" rx="6" className="main" />
                <rect x="770" y="30" width="210" height="80" rx="6" />
                <rect x="770" y="190" width="210" height="80" rx="6" />
              </g>
              <g className="labels">
                <text x="115" y="146">Your wallet</text>
                <text x="115" y="168" className="s">owner</text>
                <text x="500" y="146" className="w">Your account</text>
                <text x="500" y="168" className="s w">the contract</text>
                <text x="875" y="66">Helm router</text>
                <text x="875" y="88" className="s">exact amount only</text>
                <text x="875" y="226">A real pool</text>
                <text x="875" y="248" className="s">proved by its factory</text>
              </g>
              <g className="paths">
                <path d="M210 135 H400" />
                <path d="M400 165 H210" className="red" />
                <path d="M600 130 C680 120 700 70 770 70" />
                <path d="M875 110 V190" />
                <path d="M770 230 C700 230 680 180 600 172" className="red" />
              </g>
              <g className="tags">
                <text x="305" y="125">deposit</text>
                <text x="305" y="190">withdraw, only here</text>
                <text x="660" y="90">swap in</text>
                <text x="905" y="155">swap</text>
                <text x="660" y="232">output back</text>
              </g>
            </svg>
            <svg className="flowfig tall" viewBox="0 0 360 440" role="img" aria-label="Money paths: the owner deposits and withdraws; a swap goes from the account through the router to a verified pool and back to the account">
              <g className="nodes">
                <rect x="20" y="10" width="210" height="62" rx="6" />
                <rect x="20" y="130" width="210" height="62" rx="6" className="main" />
                <rect x="20" y="250" width="210" height="62" rx="6" />
                <rect x="20" y="370" width="210" height="62" rx="6" />
              </g>
              <g className="labels">
                <text x="125" y="40">Your wallet</text>
                <text x="125" y="60" className="s">owner</text>
                <text x="125" y="160" className="w">Your account</text>
                <text x="125" y="180" className="s w">the contract</text>
                <text x="125" y="280">Helm router</text>
                <text x="125" y="300" className="s">exact amount only</text>
                <text x="125" y="400">A real pool</text>
                <text x="125" y="420" className="s">proved by its factory</text>
              </g>
              <g className="paths">
                <path d="M95 72 V130" />
                <path d="M155 130 V72" className="red" />
                <path d="M125 192 V250" />
                <path d="M125 312 V370" />
                <path d="M230 401 C320 401 320 161 230 161" className="red" />
              </g>
              <g className="tags">
                <text x="87" y="105" style={{ textAnchor: "end" }}>deposit</text>
                <text x="163" y="98" style={{ textAnchor: "start" }}>withdraw,</text>
                <text x="163" y="114" style={{ textAnchor: "start" }}>only here</text>
                <text x="133" y="225" style={{ textAnchor: "start" }}>swap in</text>
                <text x="133" y="345" style={{ textAnchor: "start" }}>swap</text>
                <text x="0" y="0" transform="translate(312 281) rotate(90)">output back</text>
              </g>
            </svg>
            <div className="grid3" style={{ marginTop: 10 }}>
              <div>
                <span className="label">Withdraw</span>
                <p className="cs">To the owner. The function has no destination to fill in. It works while frozen, and the emergency withdraw reads no price and calls no pool.</p>
              </div>
              <div>
                <span className="label">Swap</span>
                <p className="cs">The account approves the router for the exact amount, the router pays the output back to the account, and the approval returns to zero.</p>
              </div>
              <div>
                <span className="label">Gas for an agent</span>
                <p className="cs">ETH you send with the call that adds an agent goes on to its key, for gas. The account&apos;s own balance is never touched by it.</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="sandband">
        <div className="wrap">
          <div className="ch-head rv">
            <div>
              <div className="ch-no">
                <span className="flag"></span>02 · The rule check
              </div>
              <h2>
                Ten checks in order, <em>every trade.</em>
              </h2>
            </div>
            <p>The first that fails decides the answer. A refused trade reverts with the check&apos;s name, so nothing moves and the agent is told why.</p>
          </div>
          <ol className="safe-list checks-list">
            {CHECKS.map(([h, p, e], i) => (
              <li className="rv" key={h}>
                <span className="n">{String(i + 1).padStart(2, "0")}</span>
                <h3>{h}</h3>
                <p>
                  {p} <span className="mono faint">{e}</span>
                </p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="chapter">
        <div className="wrap">
          <div className="ch-head rv">
            <div>
              <div className="ch-no">
                <span className="flag"></span>03 · After the swap
              </div>
              <h2>
                Checked again <em>once it has run.</em>
              </h2>
            </div>
            <p>The swap is only half of it. The account looks at what really happened before it lets the trade stand.</p>
          </div>
          <div className="grid3">
            {[
              ["The output arrived", "The account's own balance went up by at least the minimum, and no more than the input left. Otherwise the whole trade reverts."],
              ["It can be sold again", "A buy of a token that is not a known stock or quote is sold back inside a test that always reverts. If it cannot be sold, or only at a loss over your limit, the buy is refused."],
              ["The auto freeze", "If the account is now worth more than your loss limit below the start of the day, or trades came too fast, the account freezes itself."],
            ].map(([h, p], i) => (
              <div className="card pad rv" key={h} style={{ ["--d" as string]: i * 0.1 + "s" }}>
                <span className="label">{"0" + (i + 1)}</span>
                <h3 className="ct">{h}</h3>
                <p className="cs">{p}</p>
              </div>
            ))}
          </div>

          <div className="ch-head rv" style={{ marginTop: 110 }}>
            <div>
              <div className="ch-no">
                <span className="flag"></span>04 · When you step in
              </div>
              <h2>
                Over a limit, <em>it waits for you.</em>
              </h2>
            </div>
            <p>A trade over a limit does not fail. It is written to the account&apos;s queue on chain, and your phone gets a push.</p>
          </div>
          <div className="grid2">
            <div className="card pad rv">
              <span className="label">Approve</span>
              <h3 className="ct">It runs now, priced again</h3>
              <p className="cs">The limits do not apply to a trade you approved; everything else does: the token list, the fake token check, the slippage cap against the price now, the sell check and the auto freeze.</p>
            </div>
            <div className="card pad rv" style={{ ["--d" as string]: ".1s" }}>
              <span className="label">Decline, or let it expire</span>
              <h3 className="ct">Nothing moves</h3>
              <p className="cs">Each account sets how long a trade may wait. At most 32 wait at once, so no agent can flood you.</p>
            </div>
          </div>
          <div className="ch-head rv" style={{ marginTop: 110 }}>
            <div>
              <div className="ch-no">
                <span className="flag"></span>05 · Autopilot
              </div>
              <h2>
                No AI of your own? <em>Set the course.</em>
              </h2>
            </div>
            <p>Autopilot is one more agent on your account, with built-in strategies in place of an AI. It adds no contract and gets no special way in.</p>
          </div>
          <div className="grid2">
            <div className="card pad rv">
              <span className="label">Four strategies</span>
              <h3 className="ct">Schedule, mix, dip, exit</h3>
              <p className="cs">Buy the same amount every day or week. Keep up to three tokens at their share. Buy a drop from the recent high. Sell a position at a gain or a loss against its average cost.</p>
            </div>
            <div className="card pad rv" style={{ ["--d" as string]: ".1s" }}>
              <span className="label">The same rules</span>
              <h3 className="ct">One key, your budgets</h3>
              <p className="cs">
                Its key can only ask the account for a swap, inside your rules and its own budgets. Over a limit it waits for you, a frozen account refuses it, and you revoke it in one transaction. <Link href="/docs/autopilot" className="sea">How Autopilot works</Link>
              </p>
            </div>
          </div>
          <div className="cta rv" style={{ marginTop: 40 }}>
            <Link className="btn btn-ink" href="/app/create">
              Create your account
            </Link>
            <Link className="btn btn-line" href="/docs">
              Read the docs
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
