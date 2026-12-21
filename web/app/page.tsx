// Phase 60: the homepage, design A ("Open water") with the real product behind it: the presets are the ones the
// factory deploys, the feed is the engine's, the yardstick is Chainlink's own last 30 days, practice runs the real rule
// check on real prices right now, and $HELM shows what is on chain.
import Link from "next/link";
import { KNOWN_TOKENS } from "@helmprotocol/sdk";
import { getCompare, getFeed, getHolds, getStats, getToken, engineTry } from "@/lib/data";
import { LiveStats } from "@/components/home/LiveStats";
import type { PracticeResult } from "@/lib/types";
import { RulesPresets } from "@/components/home/RulesPresets";
import { HoldChart, returns } from "@/components/home/HoldChart";
import { Countdown, CopyButton } from "@/components/home/Countdown";
import { LiveFeed } from "@/components/FeedRows";
import { MAKERS, Mark } from "@/components/Icons";
import { amount, bps, usd } from "@/lib/format";
import { TokenPanel } from "@/components/TokenPanel";

export const dynamic = "force-dynamic";

// the live stats strip stays hidden until this many accounts are open on chain
const SHOW_STATS_FROM = 10;

const ARROW = (
  <svg viewBox="0 0 16 16">
    <path d="M2 8h11M9 4l4 4-4 4" />
  </svg>
);

// the deepest real pools, so the check answers in a moment
const SAMPLES = [
  { tokenIn: "USDG", tokenOut: "NVDA", amount: "200" },
  { tokenIn: "USDG", tokenOut: "NVDA", amount: "2400" },
  { tokenIn: "USDG", tokenOut: "NVDAX", amount: "150" },
  { tokenIn: "ETH", tokenOut: "USDG", amount: "0.1" },
];

async function practiceLive(): Promise<PracticeResult[]> {
  const r = await Promise.all(
    SAMPLES.map((s) => engineTry<PracticeResult>("/api/practice/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ preset: "normal", ...s }) })),
  );
  return r.map((x) => x.body).filter((x): x is PracticeResult => !!x);
}

// The four live checks quote real pools and take a few seconds, so the homepage keeps the last answer and refreshes it
// in the background once it is a minute old. Only the very first visit after a start waits for them.
const PRACTICE_TTL = 60_000;
let practiceKept: { at: number; rows: PracticeResult[] } | null = null;
let practiceRunning: Promise<PracticeResult[]> | null = null;
function practiceRefresh(): Promise<PracticeResult[]> {
  practiceRunning ??= practiceLive()
    .then((rows) => {
      if (rows.length) practiceKept = { at: Date.now(), rows };
      return rows;
    })
    .finally(() => {
      practiceRunning = null;
    });
  return practiceRunning;
}
async function practiceNow(): Promise<PracticeResult[]> {
  if (!practiceKept) return practiceRefresh();
  if (Date.now() - practiceKept.at > PRACTICE_TTL) void practiceRefresh();
  return practiceKept.rows;
}

const VERDICT: Record<number, { text: string; cls: string }> = {
  0: { text: "Runs inside the rules", cls: "" },
  1: { text: "Over the limit: asks you", cls: "p" },
  6: { text: "Token not on the list", cls: "b" },
  7: { text: "Fake stock token, refused", cls: "b" },
  8: { text: "Outside active hours", cls: "b" },
  9: { text: "Too soon after the last trade", cls: "b" },
  10: { text: "No price on either side", cls: "b" },
  11: { text: "Slippage above the cap", cls: "b" },
  12: { text: "Over a limit", cls: "b" },
};

export default async function Home() {
  const [feed, holds, compare, token, practice, stats] = await Promise.all([getFeed(6), getHolds(30), getCompare(), getToken(), practiceNow(), getStats()]);
  const real = ["NVDA", "TSLA"].map((s) => KNOWN_TOKENS.find((k) => k.symbol === s)!).map((k) => ({ symbol: k.symbol, address: k.token }));
  const holdRows = holds.holds.filter((h) => h.points.length > 1).map((h) => ({ symbol: h.symbol, r: returns(h).at(-1)! }));
  const runs = practice.filter((p) => p.code === 0).length;
  const asks = practice.filter((p) => p.code === 1).length;
  const stops = practice.length - runs - asks;
  return (
    <>
      {/* ================= HERO ================= */}
      <section className="hero grain">
        <div className="hero-photo">
          <img className="day" src="/img/hero-day.jpg" alt="A sailing yacht heeling under sail off a rocky coast in bright daylight" />
          <img className="night" src="/img/hero-night.jpg" alt="A sailing boat on a night sea" />
        </div>
        <div className="wrap">
          <div className="eyebrow">
            <span className="flag"></span>A trading account for AI agents, on Robinhood Chain
          </div>
          <h1>
            Put your AI at the wheel. <em>Keep the helm.</em>
          </h1>
          <p className="lead">
            Open an account from your own wallet in under a minute, set the rules, and connect your agent. It trades. The contract checks every trade
            against your rules, and the money can only ever come back to you.
          </p>
          <div className="cta">
            <Link className="btn btn-ink" href="/app/create">
              Create your account {ARROW}
            </Link>
            <Link className="btn btn-line" href="/docs">
              Read the docs
            </Link>
          </div>
        </div>
      </section>

      {/* ================= LIVE STATS ================= */}
      {stats.accounts >= SHOW_STATS_FROM && (
      <section className="livestats" aria-label="Helm, live">
        <div className="wrap">
          <div className="ls-head">
            <span className="live">
              <i></i>Live from Robinhood Chain
            </span>
            <Link className="ls-link" href="/feed">
              See every trade {ARROW}
            </Link>
          </div>
          <LiveStats initial={stats} />
        </div>
      </section>
      )}

      {/* ================= HOW IT WORKS ================= */}
      <section className="chapter" id="how">
        <div className="wrap">
          <div className="ch-head rv">
            <div>
              <div className="ch-no">
                <span className="flag"></span>Chapter 01 · The voyage
              </div>
              <h2>
                Six legs from an empty wallet to an agent that trades <em>inside your rules.</em>
              </h2>
            </div>
            <p>You stay the owner the whole way. The agent gets a wheel to steer with, never a key to the money.</p>
          </div>

          <div className="voyage rv">
            <div className="route">
              <i></i>
            </div>
            <ol className="legs">
              {[
                ["Create the account", "One transaction from your own wallet. The account is a contract that belongs to you and nobody else.", "One transaction", ""],
                ["Set the rules", "Pick Careful, Normal or Degen, or write your own limits, token list, slippage cap and hours.", "Preset · Normal", ""],
                ["Connect your AI", "Claude, ChatGPT, Cursor, Codex, Grok or your own bot. Each agent gets its own budget and expiry.", "npx -y @helmprotocol/mcp", ""],
                ["It trades inside the rules", "Every swap is checked by the contract first and logged with the reason the agent gave.", "Checked on chain", ""],
                ["Approve on your phone", "Anything above a limit waits for you. One tap to approve, one to decline.", "Over a limit · waiting", ""],
                ["Freeze any time", "Stop every agent at once. Your emergency withdraw works even while frozen.", "Frozen · one tap", "r"],
              ].map(([h, p, chip, r], i) => (
                <li className="leg" key={h} style={{ ["--i" as string]: i }}>
                  <span className="n">{"0" + (i + 1)}</span>
                  <h3>{h}</h3>
                  <p>{p}</p>
                  <span className={"chip" + (r ? " r" : "")}>
                    <i></i>
                    {chip}
                  </span>
                </li>
              ))}
            </ol>
          </div>

          <div className="screens-head rv">
            <h3>
              Three screens. <em>The whole voyage.</em>
            </h3>
            <p>Everything above happens in three places on your phone. One to set the course, one for the crew, one for the day you want to step in.</p>
          </div>
          <div className="screens rv">
            <div className="spanel">
              <div className="ph">
                <div className="scr">
                  <div className="scr-t">
                    <b>New account</b>
                    <small>one transaction</small>
                  </div>
                  <div className="seg">
                    <span>Careful</span>
                    <span className="on">Normal</span>
                    <span>Degen</span>
                    <span>Custom</span>
                  </div>
                  <div className="pcard">
                    <div>
                      <span>Per trade</span>
                      <b>250 USDG</b>
                    </div>
                    <div>
                      <span>Per day</span>
                      <b>1,000 USDG</b>
                    </div>
                    <div>
                      <span>Per week</span>
                      <b>4,000 USDG</b>
                    </div>
                    <div>
                      <span>Tokens</span>
                      <b>NVDA TSLA SPY ETH</b>
                    </div>
                    <div>
                      <span>Slippage cap</span>
                      <b>1.0%</b>
                    </div>
                    <div>
                      <span>Active hours</span>
                      <b>08:00 to 22:00</b>
                    </div>
                    <div>
                      <span>Auto freeze</span>
                      <b>loss over 8%</b>
                    </div>
                    <div>
                      <span>Ask me above</span>
                      <b>250 USDG</b>
                    </div>
                  </div>
                  <div className="pbtn">Create account</div>
                </div>
              </div>
              <div className="scap">
                <span className="n">
                  <span className="flag"></span>Legs 01 and 02
                </span>
                <h4>Set the course</h4>
                <p>Open the account from your own wallet, pick a preset or tune every limit, and you are done in under a minute.</p>
              </div>
            </div>
            <div className="spanel mid">
              <div className="ph">
                <div className="scr">
                  <div className="scr-t">
                    <b>Agents</b>
                    <small>2 connected</small>
                  </div>
                  <div className="agrow">
                    <i>
                      <Mark id="claude" />
                    </i>
                    <b>Claude</b>
                    <em>Trading</em>
                    <small>250 USDG a trade, expires in 30 days</small>
                  </div>
                  <div className="agrow">
                    <i>
                      <Mark id="chatgpt" />
                    </i>
                    <b>ChatGPT</b>
                    <em>Trading</em>
                    <small>100 USDG a trade, expires in 14 days</small>
                  </div>
                  <div className="tl">
                    <b>
                      Claude bought NVDA <span>14:02</span>
                    </b>
                    <q>Pullback to the 20 day average. Small size.</q>
                    <div className="chips">
                      <span>Token</span>
                      <span>Limit</span>
                      <span>Slippage</span>
                      <span>Hours</span>
                    </div>
                  </div>
                  <div className="tl">
                    <b>
                      ChatGPT bought SPY <span>12:18</span>
                    </b>
                    <q>Weekly rebalance toward the index.</q>
                    <div className="chips">
                      <span>Token</span>
                      <span>Limit</span>
                      <span>Slippage</span>
                      <span>Hours</span>
                    </div>
                  </div>
                  <div className="pbtn line">+ Connect another agent</div>
                </div>
              </div>
              <div className="scap">
                <span className="n">
                  <span className="flag"></span>Legs 03 and 04
                </span>
                <h4>Sign on the crew</h4>
                <p>Each agent gets its own budget and expiry. Every trade shows the reason it gave and the rules it passed.</p>
              </div>
            </div>
            <div className="spanel">
              <div className="ph">
                <div className="scr">
                  <div className="scr-t">
                    <b>Today</b>
                    <small>approvals</small>
                  </div>
                  <div className="ask">
                    <small>
                      Approval needed
                      <span>
                        <Countdown from={272} />
                      </span>
                    </small>
                    <p>ChatGPT wants to buy TSLA with 1,900 USDG, above your 250 limit.</p>
                    <div className="two">
                      <span>Decline</span>
                      <span>Approve</span>
                    </div>
                  </div>
                  <div className="pcard">
                    <div>
                      <span>Spent today</span>
                      <b>640 of 1,000</b>
                    </div>
                    <div>
                      <span>Waiting for you</span>
                      <b>1 trade</b>
                    </div>
                    <div>
                      <span>Guardian</span>
                      <b>your second wallet</b>
                    </div>
                  </div>
                  <div className="ew">
                    Emergency withdraw<b>to you</b>
                  </div>
                  <div className="frz">
                    <div>
                      <b>Freeze account</b>
                      <small>Stops every agent</small>
                    </div>
                    <span className="sw"></span>
                  </div>
                </div>
              </div>
              <div className="scap">
                <span className="n">
                  <span className="flag"></span>Legs 05 and 06
                </span>
                <h4>Take the helm back</h4>
                <p>Anything above a limit waits for your tap. One switch stops everything, and your withdraw still works.</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================= RULES ================= */}
      <section id="rules">
        <div className="wrap">
          <div className="ch-head rv" style={{ marginBottom: 56 }}>
            <div>
              <div className="ch-no">
                <span className="flag"></span>Chapter 02 · The rules
              </div>
              <h2>
                You draw the chart. <em>The contract holds the course.</em>
              </h2>
            </div>
            <p>Rules live in the account contract, not in a prompt. An agent cannot talk its way past them, and neither can anyone who talks to your agent.</p>
          </div>
        </div>
        <div className="band grain">
          <div className="band-photo">
            <img className="day" src="/img/plate-day.jpg" alt="Sunlit open water with one small red-sailed boat" loading="lazy" />
            <img className="night" src="/img/plate-night.jpg" alt="A boat drawing a long wake on a night sea" loading="lazy" />
          </div>
          <div className="wrap band-in">
            <RulesPresets real={real} />
          </div>
        </div>
      </section>

      {/* ================= SAFETY ================= */}
      <section className="chapter" id="safety">
        <div className="wrap safety-grid">
          <div className="safety-left rv">
            <div className="ch-no">
              <span className="flag"></span>Chapter 03 · Safety
            </div>
            <h2>
              The money has one way out. <em>Back to you.</em>
            </h2>
            <p>The AI never holds your funds. It can ask the account to swap, and that is all it can ask.</p>
            <div className="sheet-stage">
              <img className="day" src="/img/plate-day.jpg" alt="" loading="lazy" />
              <img className="night" src="/img/plate-night.jpg" alt="" loading="lazy" />
              <div className="sheet">
                <div className="grab"></div>
                <div className="from">
                  <span>Helm · approval</span>
                  <Countdown from={272} />
                </div>
                <h3>Buy TSLA with 1,900.00 USDG?</h3>
                <div className="who">
                  <Mark id="chatgpt" />
                  ChatGPT, earnings desk
                </div>
                <div className="kvs">
                  <div className="kv">
                    <span>Your per trade limit</span>
                    <span>250.00 USDG</span>
                  </div>
                  <div className="kv">
                    <span>This trade</span>
                    <span className="over">1,900.00 USDG</span>
                  </div>
                  <q>Delivery numbers beat the estimate. Adding before the call tonight.</q>
                </div>
                <div className="acts">
                  <span>Decline</span>
                  <span>Approve</span>
                </div>
              </div>
            </div>
          </div>
          <ol className="safe-list">
            {[
              ["Money only goes back to you", "Withdrawals have a single destination: the owner wallet that created the account."],
              ["Swap only", "The account can swap one listed token for another, through pools it proves are real. It cannot send anything to a stranger."],
              ["Fake stock tokens blocked", "Only the real stock token contracts are accepted. A token copying their symbol from another address is refused."],
              ["Sell check before every buy", "Each buy of a new token is sold back inside a test that is always undone. If it cannot be sold again, it is never bought."],
              ["Freeze, by hand or by itself", "Instant from your phone. Automatic after a loss you set, or when trades come too fast."],
              ["A guardian wallet", "A second wallet you trust can freeze the account. It can never move a single token."],
              ["Emergency withdraw", "Always works, frozen or not, with or without the agent, and sends everything to you."],
            ].map(([h, p], i) => (
              <li className="rv" key={h}>
                <span className="n">{"0" + (i + 1)}</span>
                <h3>{h}</h3>
                <p>{p}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ================= FEED ================= */}
      <section id="feed">
        <div className="wrap">
          <div className="ch-head rv" style={{ marginBottom: 56 }}>
            <div>
              <div className="ch-no">
                <span className="flag"></span>Chapter 04 · The log
              </div>
              <h2>
                Every trade, written down <em>with the agent&apos;s own reason.</em>
              </h2>
            </div>
            <p>A live feed of what the agents did and why, checked against the hash each trade carries on chain. Each line links to the explorer.</p>
          </div>
        </div>
        <div className="band grain">
          <div className="band-photo">
            <img className="day" src="/img/band-day.jpg" alt="" loading="lazy" />
            <img className="night" src="/img/band-night.jpg" alt="" loading="lazy" />
          </div>
          <div className="wrap band-in">
            <div className="card feed rv">
              <div className="feed-top">
                <h3>{feed.trades.length ? "Every Helm account" : "How a line of the log reads"}</h3>
                <div className="meta">
                  {feed.trades.length ? (
                    <>
                      <span className="live">
                        <i></i>Live
                      </span>
                      <span>Newest first</span>
                    </>
                  ) : (
                    <span>Time · agent · trade · reason · result</span>
                  )}
                </div>
              </div>
              <div className="frow headrow">
                <span>Time</span>
                <span>Agent</span>
                <span>Trade</span>
                <span>Reason given</span>
                <span>Result</span>
                <span style={{ textAlign: "right" }}>Explorer</span>
              </div>
              {feed.trades.length ? <LiveFeed initial={feed.trades} max={6} /> : <LogFigure />}
              <div className="feed-foot">
                <span>A refused trade never reaches the chain, costs the account nothing and never touches its funds.</span>
                <Link className="mono" href="/feed">
                  Open the live feed ↗
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================= WORKS WITH ================= */}
      <section className="works" id="agents">
        <div className="wrap">
          <div className="works-row rv">
            <div>
              <span className="label">Works with your AI</span>
              <h3>Bring the agent you already use, or your own bot.</h3>
            </div>
            {MAKERS.map((m) => (
              <div key={m.id}>
                <Mark id={m.id} />
                <b>
                  {m.name}
                  <small>{m.via}</small>
                </b>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ================= COMPARE ================= */}
      <section className="chapter" id="compare">
        <div className="wrap">
          <div className="ch-head rv">
            <div>
              <div className="ch-no">
                <span className="flag"></span>Chapter 05 · The crew
              </div>
              <h2>
                Several agents, one account. <em>See who earns the watch.</em>
              </h2>
            </div>
            <p>Give each agent its own budget and expiry, then compare them against each other and against simply holding.</p>
          </div>
          <div className="compare-grid">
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
              <h3>The crew list</h3>
              <table>
                <thead>
                  <tr>
                    <th>{compare.makers.length ? "Agents by maker" : "Holding"}</th>
                    <th>Trades</th>
                    <th>Traded</th>
                    <th>Return</th>
                  </tr>
                </thead>
                <tbody>
                  {compare.makers.slice(0, 4).map((m) => (
                    <tr key={m.maker}>
                      <td>
                        <span>
                          <i style={{ background: "var(--sea)" }}></i>
                          {m.maker}
                        </span>
                        <small>{m.agents} agent{m.agents === 1 ? "" : "s"}, every account</small>
                      </td>
                      <td>{m.trades}</td>
                      <td>{usd(m.volumeUsd)}</td>
                      <td className={m.resultBps >= 0 ? "up" : "down"}>{bps(m.resultBps)}</td>
                    </tr>
                  ))}
                  {holdRows.slice(0, compare.makers.length ? 1 : 4).map((h) => (
                    <tr key={h.symbol}>
                      <td>
                        <span>
                          <i style={{ background: h.symbol === "ETH" ? "repeating-linear-gradient(90deg,var(--faint) 0 4px,transparent 4px 7px)" : h.symbol === "NVDA" ? "var(--sea)" : h.symbol === "SPY" ? "var(--ink)" : "var(--red)" }}></i>
                          Hold {h.symbol}
                        </span>
                        <small>no agent, no trades</small>
                      </td>
                      <td>0</td>
                      <td>none</td>
                      <td className={h.r >= 0 ? "up" : "down"}>{(h.r >= 0 ? "+" : "") + h.r.toFixed(1) + "%"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Link className="table-more" href="/compare">
                Every agent, compared ↗
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* ================= PRACTICE ================= */}
      <section className="sandband" id="practice">
        <div className="wrap practice-grid">
          <div className="rv">
            <div className="ch-no">
              <span className="flag"></span>Chapter 06 · Sea trials
            </div>
            <h2>
              Practice on real prices <em>with play money.</em>
            </h2>
            <p className="lead2">
              Run an agent on play money before it touches a single USDG. Practice mode prices every trade on the real pools and shows exactly which ones
              your rules would stop. These four were just checked against the Normal preset.
            </p>
            <div className="cta" style={{ marginTop: 30 }}>
              <Link className="btn btn-ink" href="/practice">
                Open practice mode {ARROW}
              </Link>
            </div>
          </div>
          <div className="card rv" style={{ ["--d" as string]: ".12s", overflow: "hidden" }}>
            <div className="ptop">
              <div>
                <span className="label">Trades checked</span>
                <div className="big">{practice.length}</div>
              </div>
              <div>
                <span className="label">Would run</span>
                <div className="big">{runs}</div>
              </div>
              <div>
                <span className="label">Would stop or ask</span>
                <div className="big" style={{ color: "var(--red)" }}>
                  {stops + asks}
                </div>
              </div>
            </div>
            <div className="phead">
              <span className="label">Normal preset, real prices, just now</span>
              <span className="label">Rule check</span>
            </div>
            {practice.map((p) => {
              const v = VERDICT[p.code] ?? { text: "Stopped", cls: "b" };
              const got = p.out ? " for " + amount(p.out, p.tokenOut.decimals, 3) + " " + p.tokenOut.symbol : "";
              return (
                <div className="prow" key={p.tokenOut.symbol + p.amountIn}>
                  <span className="mono">{usd(p.usd)}</span>
                  <span>
                    <b>
                      {amount(p.amountIn, p.tokenIn.decimals, 3)} {p.tokenIn.symbol}
                      {got || " into " + p.tokenOut.symbol}
                    </b>
                  </span>
                  <span className={"st " + v.cls}>
                    <i></i>
                    {v.text}
                  </span>
                </div>
              );
            })}
            {!practice.length && <div className="prow empty">Prices are being read. Practice mode opens with them.</div>}
          </div>
        </div>
      </section>

      {/* ================= BUILDERS ================= */}
      <section className="deck" id="builders">
        <div className="wrap">
          <div className="ch-head rv">
            <div>
              <div className="ch-no">
                <span className="flag"></span>Chapter 07 · Builders
              </div>
              <h2>
                One line for an agent. <em>One package for a bot.</em>
              </h2>
            </div>
            <p>The MCP server gives any MCP client a set of trading tools that already respect the account rules. The SDK does the same for your own code.</p>
          </div>
          <div className="code-grid">
            <div className="code rv">
              <div className="code-top">
                <b>MCP server</b>
                <span>Claude · ChatGPT · Cursor · Codex</span>
              </div>
              <div className="install">
                <i>$</i>
                <span>npx -y @helmprotocol/mcp</span>
                <CopyButton text="npx -y @helmprotocol/mcp" />
              </div>
              <pre>
                <span className="c"># tools your agent receives</span>
                {"\n"}
                <span className="k">helm_quote</span>
                {"     price and route for a swap\n"}
                <span className="k">helm_swap</span>
                {"      swap inside the rules, with a reason\n"}
                <span className="k">helm_rules</span>
                {"     the limits it must stay within\n"}
                <span className="k">helm_budget</span>
                {"    what is left today and this week\n"}
                <span className="k">helm_status</span>
                {"    active or frozen, value, holdings\n"}
                <span className="k">helm_history</span>
                {"   its trades and their reasons\n"}
                <span className="k">helm_practice</span>
                {"  the same swap on play money"}
              </pre>
            </div>
            <div className="code rv" style={{ ["--d" as string]: ".12s" }}>
              <div className="code-top">
                <b>SDK</b>
                <span>TypeScript · Python</span>
              </div>
              <div className="install">
                <i>$</i>
                <span>npm i @helmprotocol/sdk</span>
                <CopyButton text="npm i @helmprotocol/sdk" />
              </div>
              <pre>
                <span className="k">import</span>
                {" { HelmClient } "}
                <span className="k">from</span> <span className="s">&quot;@helmprotocol/sdk&quot;</span>
                {";\n\n"}
                <span className="k">const</span>
                {" helm = "}
                <span className="k">new</span>
                {" HelmClient({ account, agentKey });\n\n"}
                <span className="k">const</span>
                {" trade = "}
                <span className="k">await</span>
                {" helm.trade({\n  tokenIn: "}
                <span className="s">&quot;USDG&quot;</span>
                {", tokenOut: "}
                <span className="s">&quot;NVDA&quot;</span>
                {", amount: "}
                <span className="s">&quot;180&quot;</span>
                {",\n  reason: "}
                <span className="s">&quot;Pullback to the 20 day average&quot;</span>
                {",\n});\n\n"}
                <span className="c">{"// status: \"done\", \"queued\" or"}</span> <span className="r">&quot;refused&quot;</span>
              </pre>
            </div>
          </div>
        </div>
      </section>

      {/* ================= TOKEN ================= */}
      <section className="chapter" id="token">
        <div className="wrap token-grid">
          <div className="rv">
            <div className="ch-no">
              <span className="flag"></span>Chapter 08 · $HELM
            </div>
            <h2>
              Fees buy back $HELM <em>and burn it.</em>
            </h2>
            <p className="lead2">$HELM&apos;s trading fees buy $HELM on the open market and the tokens are burned with the token&apos;s own burn, so the supply only goes one way.</p>
            <div className="loop">
              <span>$HELM trades</span>
              <svg viewBox="0 0 18 10">
                <path d="M0 5h16M12 1l4 4-4 4" />
              </svg>
              <span>Fees buy $HELM</span>
              <svg viewBox="0 0 18 10">
                <path d="M0 5h16M12 1l4 4-4 4" />
              </svg>
              <span>$HELM is burned</span>
            </div>
            <div className="cta" style={{ marginTop: 34 }}>
              <Link className="btn" style={{ background: "var(--red)", color: "#fff" }} href="/token">
                Buy $HELM
              </Link>
              <Link className="btn btn-line" href="/token">
                See every burn
              </Link>
            </div>
          </div>
          <TokenPanel token={token} />
        </div>
      </section>

      {/* ================= CLOSING ================= */}
      <section className="closing grain">
        <div className="closing-photo">
          <img className="day" src="/img/plate-day.jpg" alt="" loading="lazy" />
          <img className="night" src="/img/plate-night.jpg" alt="" loading="lazy" />
        </div>
        <div className="wrap rv">
          <div className="eyebrow">
            <span className="flag"></span>Cast off
          </div>
          <h2>
            Let it steer. <em>Stay the captain.</em>
          </h2>
          <p>Open an account, pick a preset, and hand your agent the wheel. You can take it back with one tap.</p>
          <div className="cta">
            <Link className="btn btn-ink" href="/app/create">
              Create your account {ARROW}
            </Link>
            <Link className="btn btn-line" href="/practice">
              Try practice mode
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}

/** What a line of the log holds, drawn before any account has traded: the columns as they will read. */
function LogFigure() {
  const rows = [
    ["claude", "Claude", "Bought NVDA", "with USDG", "Pullback to the 20 day average, earnings nine days out. Small size.", "", "Filled inside the rules", "14:02"],
    ["chatgpt", "ChatGPT", "Bought TSLA", "above the limit", "Delivery numbers beat the estimate. Adding before the call tonight.", "p", "Approved on your phone", "13:46"],
    ["grok", "Grok", "Buy NVDAX", "copied symbol", "Ticker is trending and volume just tripled.", "b", "Refused · fake stock token", "12:31"],
    ["cursor", "Cursor", "Sold ETH", "for USDG", "Target reached. Moving the gain into USDG until the next setup.", "", "Filled inside the rules", "11:08"],
  ];
  return (
    <div>
      {rows.map((r) => (
        <div className="frow" key={r[1]}>
          <span className="t">{r[7]}</span>
          <span className="a">
            <Mark id={r[0]!} />
            {r[1]}
          </span>
          <span className="x">
            {r[2]}
            <br />
            {r[3]}
          </span>
          <q>{r[4]}</q>
          <span className={"st " + r[5]}>
            <i></i>
            {r[6]}
          </span>
          <span className="tx none">{r[5] === "b" ? "never sent" : "explorer link"}</span>
        </div>
      ))}
    </div>
  );
}
