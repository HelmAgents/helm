// The head of every inner page: design A's photo under the header, the title on the left, washed so it always reads.
import type { ReactNode } from "react";

export function PageHero({ eyebrow, title, em, lead, children, photo = "plate", small = false }: { eyebrow: string; title: string; em?: string; lead?: ReactNode; children?: ReactNode; photo?: "plate" | "band" | "hero"; small?: boolean }) {
  return (
    <section className={"phero grain" + (small ? " small" : "")}>
      <div className="phero-photo">
        <img className="day" src={"/img/" + photo + "-day.jpg"} alt="" />
        <img className="night" src={"/img/" + photo + "-night.jpg"} alt="" />
      </div>
      <div className="wrap">
        <div className="eyebrow">
          <span className="flag"></span>
          {eyebrow}
        </div>
        <h1>
          {title} {em && <em>{em}</em>}
        </h1>
        {lead && <p>{lead}</p>}
        {children}
      </div>
    </section>
  );
}
