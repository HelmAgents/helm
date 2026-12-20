import Link from "next/link";
import { DOCS } from "@/lib/docs";
import { Markdown } from "@/lib/md";
import { PageHero } from "./PageHero";

export function DocsPage({ slug, text }: { slug: string; text: string }) {
  return (
    <>
      <PageHero eyebrow="Builders" title="The docs," em="exact and short." lead="How the account works, the rules it enforces, and how an agent, a bot or another program trades through it." small />
      <div className="wrap page">
        <div className="docs-grid">
          <nav className="docs-nav" aria-label="Docs">
            {DOCS.map((d) => (
              <Link key={d.slug} href={d.slug === "overview" ? "/docs" : "/docs/" + d.slug} aria-current={d.slug === slug ? "page" : undefined}>
                {d.title}
              </Link>
            ))}
          </nav>
          <article className="prose">
            <Markdown text={text} />
          </article>
        </div>
      </div>
    </>
  );
}
