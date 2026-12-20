// The top of every page, as design A draws it: the mark and the name left, the sections, then GitHub, X, Buy $HELM and
// the theme switch right. It scrolls away with the page (never sticky).
import Link from "next/link";
import { NAV, SITE } from "@/lib/site";
import { ThemeToggle } from "./ThemeToggle";

export function Header() {
  return (
    <header className="top">
      <div className="wrap">
        <Link className="brand" href="/" aria-label="Helm">
          <img className="logo day" src="/logo.png" alt="" width={42} height={36} />
          <img className="logo night" src="/logo-light.png" alt="" width={42} height={36} />
        </Link>
        <nav className="nav" aria-label="Sections">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="top-right">
          <a className="ico" href={SITE.github || "#"} aria-label="GitHub" target={SITE.github ? "_blank" : undefined} rel="noopener noreferrer">
            <svg viewBox="0 0 24 24">
              <use href="#i-github" />
            </svg>
          </a>
          <a className="ico" href={SITE.x || "#"} aria-label="X" target={SITE.x ? "_blank" : undefined} rel="noopener noreferrer">
            <svg viewBox="0 0 24 24">
              <use href="#i-x" />
            </svg>
          </a>
          <Link className="buy" href={SITE.buy}>
            Buy $HELM
          </Link>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
