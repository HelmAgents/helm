import Link from "next/link";
import { FOOTER, SITE } from "@/lib/site";

export function Footer() {
  return (
    <footer>
      <div className="wrap">
        <div className="foot">
          <div>
            <Link className="brand" href="/">
              <img className="logo" src="/logo-light.png" alt="" width={28} height={24} />Helm
            </Link>
            <p>
              A trading account for AI agents, built on Robinhood Chain. Helm is software, not advice. Trading tokens can lose money, and you use Helm at
              your own risk.
            </p>
          </div>
          <nav className="foot-links" aria-label="Footer">
            {FOOTER.map((f) => (
              <Link key={f.href} href={f.href}>
                {f.label}
              </Link>
            ))}
            <a href={SITE.github || "#"}>GitHub</a>
            <a href={SITE.x || "#"}>X</a>
          </nav>
        </div>
        <div className="foot-base">
          <span>{SITE.domain}</span>
          <span className="mono">Put your AI at the wheel. Keep the helm.</span>
        </div>
      </div>
    </footer>
  );
}
