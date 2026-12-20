import type { Metadata } from "next";
import Link from "next/link";
import { getToken } from "@/lib/data";
import { PageHero } from "@/components/PageHero";
import { TokenPanel } from "@/components/TokenPanel";
import { addressLink } from "@/lib/chain";
import { shortAddr } from "@/lib/format";
import { SITE } from "@/lib/site";

export const metadata: Metadata = { title: "$HELM" };
export const dynamic = "force-dynamic";

export default async function TokenPage() {
  const t = await getToken();
  return (
    <>
      <PageHero eyebrow="$HELM" title="Fees buy back $HELM" em="and burn it." lead="$HELM launches on Pons on Robinhood Chain, paired with ETH. Its trading fees are claimed by a splitter contract, and the burn pot buys $HELM with its part and burns it with the token's own burn, so the total supply falls." photo="hero" />
      <div className="wrap page">
        <div className="token-grid">
          <div className="rv">
            <div className="loop" style={{ marginTop: 0 }}>
              <span>Trading fees</span>
              <svg viewBox="0 0 18 10">
                <path d="M0 5h16M12 1l4 4-4 4" />
              </svg>
              <span>Splitter claims</span>
              <svg viewBox="0 0 18 10">
                <path d="M0 5h16M12 1l4 4-4 4" />
              </svg>
              <span>Pot buys and burns</span>
            </div>
            <div className="kvs2" style={{ marginTop: 26 }}>
              <div className="kv">
                <span>Splitter</span>
                <span>{t.splitter ? <a href={addressLink(t.splitter)}>{shortAddr(t.splitter)} ↗</a> : "deployed before launch"}</span>
              </div>
              <div className="kv">
                <span>Burn pot</span>
                <span>{t.burnPot ? <a href={addressLink(t.burnPot)}>{shortAddr(t.burnPot)} ↗</a> : "deployed before launch"}</span>
              </div>
              <div className="kv">
                <span>A burn</span>
                <span>at most every 30 min, at most 1% of the market&apos;s depth</span>
              </div>
              <div className="kv">
                <span>Who can burn</span>
                <span>anyone; the keeper does it when due</span>
              </div>
              <div className="kv">
                <span>Owner of the pot</span>
                <span>none, no withdrawal</span>
              </div>
            </div>
            <div className="cta" style={{ marginTop: 30 }}>
              {SITE.buy.startsWith("http") ? (
                <a className="btn red" href={SITE.buy} target="_blank" rel="noopener noreferrer">
                  Buy $HELM on Pons
                </a>
              ) : (
                <span className="btn btn-line" aria-disabled="true">
                  Buy link opens at launch
                </span>
              )}
              <Link className="btn btn-line" href="/own-risk">
                Own risk
              </Link>
            </div>
          </div>
          <TokenPanel token={t} />
        </div>
      </div>
    </>
  );
}
