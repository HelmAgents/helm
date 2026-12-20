// The legal pages share one plain layout: the photo head, then the text.
import type { ReactNode } from "react";
import { PageHero } from "./PageHero";

export function Legal({ eyebrow, title, em, lead, children }: { eyebrow: string; title: string; em: string; lead: string; children: ReactNode }) {
  return (
    <>
      <PageHero eyebrow={eyebrow} title={title} em={em} lead={lead} small />
      <div className="wrap page">
        <div className="legal">{children}</div>
      </div>
    </>
  );
}
