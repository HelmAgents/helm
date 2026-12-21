// $HELM on chain: what has been burned, the supply now, the pot, and every burn the keeper sent. Before the launch it
// says plainly that nothing is live yet and how the burn will run.
import type { TokenState } from "@/lib/types";
import { amount, day, clock, shortAddr } from "@/lib/format";
import { txLink } from "@/lib/chain";
import { BurnCountdown } from "./BurnCountdown";

/** The 10,000,000 $HELM dev burn at launch, sent to the dead address: out of circulation for good. */
const DEV_BURN = 10_000_000n * 10n ** 18n;

interface Props {
  token: { deployed: boolean; splitter: string | null; burnPot: string | null; token: TokenState | null; keeper: { at: number; job: string; outcome: string; detail: string; tx: string | null }[] };
}

export function TokenPanel({ token }: Props) {
  const t = token.token;
  const burns = token.keeper.filter((k) => k.job === "burn" && k.outcome === "sent" && k.tx);
  if (!t || !t.token) {
    return (
      <div className="card rv token-wait" style={{ ["--d" as string]: ".12s", overflow: "hidden" }}>
        <div className="burn-head">
          <div>
            <span className="label">Burned so far</span>
            <div className="big">
              0<small>HELM</small>
            </div>
          </div>
          <div>
            <span className="label">The token</span>
            <div className="big">
              Soon<small>on Pons</small>
            </div>
          </div>
        </div>
        <div className="brow h tl">
          <span>Step</span>
          <span>Contract</span>
          <span>Who calls it</span>
          <span>When</span>
        </div>
        <div className="brow tl">
          <span>1</span>
          <span>Splitter</span>
          <span>anyone</span>
          <span>sweep()</span>
        </div>
        <div className="brow tl">
          <span>2</span>
          <span>Burn pot</span>
          <span>anyone</span>
          <span>every 30 min</span>
        </div>
        <div className="brow tl">
          <span>3</span>
          <span>$HELM burn()</span>
          <span>the pot</span>
          <span>supply falls</span>
        </div>
        <p className="token-note">
          The splitter and the burn pot are deployed before $HELM launches. From the first trade, its fees are claimed, bought back on the launch curve
          or in its pool, and burned. Every burn will be listed here with its transaction.
        </p>
      </div>
    );
  }
  return (
    <div className="card rv" style={{ ["--d" as string]: ".12s", overflow: "hidden" }}>
      <div className="burn-head">
        <div>
          <span className="label">Burned so far</span>
          <div className="big">
            {amount((BigInt(t.burned || "0") + DEV_BURN).toString(), 18, 0)}
            <small>HELM</small>
          </div>
        </div>
        <div>
          <span className="label">Circulating supply</span>
          <div className="big">
            {t.totalSupply ? amount((BigInt(t.totalSupply) - DEV_BURN).toString(), 18, 0) : "none"}
            <small>HELM</small>
          </div>
        </div>
        <div>
          <span className="label">Next burn in</span>
          <div className="big">
            <BurnCountdown at={t.nextBurnAt} />
            <small>{amount(t.potEth, 18, 4)} ETH in the pot</small>
          </div>
        </div>
      </div>
      <div className="brow h">
        <span>When</span>
        <span>Burns</span>
        <span>ETH spent</span>
        <span>Explorer</span>
      </div>
      {burns.slice(0, 5).map((b) => (
        <div className="brow" key={b.tx!}>
          <span>{day(b.at) + " " + clock(b.at)}</span>
          <span>buy back and burn</span>
          <span>{amount(t.ethSpent, 18, 4)} total</span>
          <a href={txLink(b.tx!)} target="_blank" rel="noopener noreferrer">
            {shortAddr(b.tx)}
          </a>
        </div>
      ))}
      {!burns.length && (
        <div className="brow">
          <span>{t.burns} burns</span>
          <span>{amount(t.ethSpent, 18, 4)} ETH spent</span>
          <span>{amount(t.potEth, 18, 4)} ETH waiting</span>
          <span>{t.nextBurnAt ? "next " + clock(t.nextBurnAt) : ""}</span>
        </div>
      )}
    </div>
  );
}
